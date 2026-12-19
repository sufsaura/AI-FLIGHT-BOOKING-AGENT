import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { decimalToMinor, formatMoney, type Offer } from '@afb/shared';
import { DB, Database } from '../database/db';
import { CLOCK, type Clock } from '../common/clock';
import { DomainError, forbidden } from '../common/errors';
import { redactPersonalData } from '../common/redact';
import { FlightsService } from '../flights/flights.service';
import { BookingsService } from '../bookings/bookings.service';
import { AuditService } from '../audit/audit.service';
import { type AiProviderInfo, type ChatMessage, type ContentBlock, LLM_CLIENT, type LlmClient } from './llm-client';
import { ASSISTANT_POLICY, dynamicContext } from './system-prompt';
import { BookingRefInput, CompareToolInput, detailOffer, OfferIdInput, SearchToolInput, summariseOffer, TOOL_DEFINITIONS } from './tools';

export interface AssistantReply {
  conversationId: string;
  reply: string;
  /** Offers to render as cards, taken from tool results (never parsed from model text). */
  offers: Array<{ offer: Offer; tags: string[] }>;
  searchId: string | null;
  bookingId: string | null;
  redacted: string[];
  aiAvailable: boolean;
  /** Which provider answered. In offline mode live=false, and the UI says so. */
  ai: AiProviderInfo;
}

interface TurnState {
  offers: Array<{ offer: Offer; tags: string[] }>;
  searchId: string | null;
  bookingId: string | null;
}

const MAX_TOOL_ROUNDS = 8;
const MAX_USER_CHARS = 2000;

@Injectable()
export class AssistantService {
  private readonly log = new Logger(AssistantService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly flights: FlightsService,
    private readonly bookings: BookingsService,
    private readonly audit: AuditService,
  ) {}

  providerInfo(): AiProviderInfo & { toolCount: number; tools: string[] } {
    return { ...this.llm.info, toolCount: TOOL_DEFINITIONS.length, tools: TOOL_DEFINITIONS.map((t) => t.name) };
  }

  async conversationHistory(customerId: string, conversationId: string) {
    await this.assertOwner(customerId, conversationId);
    const r = await this.db.query<{ role: string; content: ContentBlock[] | string; created_at: Date }>(
      'SELECT role, content, created_at FROM conversation_messages WHERE conversation_id = $1 ORDER BY id',
      [conversationId],
    );
    // Only human-readable text goes back to the browser (no tool payloads or thinking blocks).
    return r.rows
      .map((m) => ({ role: m.role, text: typeof m.content === 'string' ? m.content : m.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('\n') }))
      .filter((m) => m.text.trim().length > 0);
  }

  async handle(customerId: string, conversationId: string | null, rawText: string): Promise<AssistantReply> {
    const text = String(rawText ?? '').slice(0, MAX_USER_CHARS).trim();
    if (!text) throw new DomainError('EMPTY_MESSAGE', 'Please type a message.');
    const convId = conversationId ?? (await this.newConversation(customerId));
    if (conversationId) await this.assertOwner(customerId, conversationId);

    const { text: safeText, redacted } = redactPersonalData(text);
    if (redacted.length) {
      await this.audit.record({ actor: `customer:${customerId}`, action: 'chat.pii_redacted', subject: `conversation:${convId}`, detail: { kinds: redacted } });
    }
    const state: TurnState = { offers: [], searchId: null, bookingId: null };

    if (!this.llm.configured) {
      return {
        conversationId: convId,
        reply: 'The AI assistant is not switched on in this environment yet. You can still search and book with the flight search form.',
        offers: [],
        searchId: null,
        bookingId: null,
        redacted,
        aiAvailable: false,
        ai: this.llm.info,
      };
    }

    await this.append(convId, 'user', safeText);
    const messages = await this.loadMessages(convId);
    let finalText = '';

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let res;
      try {
        res = await this.llm.create({ system: { stable: ASSISTANT_POLICY, dynamic: dynamicContext(this.clock.now()) }, tools: TOOL_DEFINITIONS, messages });
      } catch (err) {
        this.log.error(`model call failed: ${(err as Error).message}`);
        finalText = 'Sorry, the assistant is having trouble right now. Please try again in a moment, or use the search form.';
        break;
      }
      if (res.stopReason === 'refusal') {
        finalText = 'Sorry, I can\'t help with that request. I can help you search and book flights.';
        break;
      }
      messages.push({ role: 'assistant', content: res.content });
      await this.append(convId, 'assistant', res.content);
      const toolUses = res.content.filter((b): b is Extract<ContentBlock, { type: 'tool_use' }> => b.type === 'tool_use');
      const texts = res.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text);
      if (res.stopReason !== 'tool_use' || toolUses.length === 0) {
        finalText = texts.join('\n').trim();
        if (res.stopReason === 'pause_turn') continue;
        break;
      }
      // Run every tool call from this turn, return all results in one user message.
      const results: ContentBlock[] = [];
      for (const call of toolUses) {
        const out = await this.runTool(customerId, convId, call.name, call.input, state);
        results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(out.result), ...(out.isError ? { is_error: true } : {}) });
      }
      messages.push({ role: 'user', content: results });
      await this.append(convId, 'user', results);
      if (round === MAX_TOOL_ROUNDS - 1) finalText = 'I need a little more information to continue. Could you clarify what you would like?';
    }

    await this.db.query('UPDATE conversations SET updated_at = now() WHERE id = $1', [convId]);
    return { conversationId: convId, reply: finalText || 'Here is what I found.', offers: state.offers, searchId: state.searchId, bookingId: state.bookingId, redacted, aiAvailable: true, ai: this.llm.info };
  }

  /** Executes one tool call. Inputs are validated here; the model's arguments are never trusted. */
  private async runTool(customerId: string, convId: string, name: string, input: unknown, state: TurnState): Promise<{ result: unknown; isError?: boolean }> {
    try {
      switch (name) {
        case 'search_flights': {
          const a = SearchToolInput.parse(input);
          const res = await this.flights.search(
            {
              origin: a.origin,
              destination: a.destination,
              departureDate: a.departure_date,
              returnDate: a.return_date,
              passengers: { adults: a.adults, children: a.children ?? 0, infants: a.infants ?? 0 },
              cabinClass: a.cabin_class,
              maxConnections: a.max_connections,
            },
            { customerId, conversationId: convId },
          );
          const ranked = this.flights.rank(res.offers, { sortBy: 'best' });
          state.searchId = res.searchId;
          state.offers = ranked.slice(0, 6).map((r) => ({ offer: r.offer, tags: r.tags }));
          return {
            result: {
              search_id: res.searchId,
              test_inventory: res.testMode,
              offer_count: res.offers.length,
              top_offers: ranked.slice(0, 6).map((r) => summariseOffer(r.offer, { rank: r.rank, tags: r.tags })),
              note: res.offers.length ? undefined : 'No flights found for this search.',
            },
          };
        }
        case 'compare_offers': {
          const a = CompareToolInput.parse(input);
          const offers = await this.flights.getSearchOffers(a.search_id);
          if (!offers.length) return { result: { error: 'Unknown or expired search_id. Search again.' }, isError: true };
          const currency = offers[0]!.totalAmount.currency;
          const ranked = this.flights.rank(offers, {
            sortBy: a.sort_by ?? 'best',
            directOnly: a.direct_only ?? false,
            requireCheckedBag: a.require_checked_bag ?? false,
            maxPriceMinor: a.max_total_price !== undefined ? decimalToMinor(a.max_total_price.toFixed(2), currency) : undefined,
            preferredAirlines: a.preferred_airlines?.map((x) => x.toUpperCase()),
          });
          state.searchId = a.search_id;
          state.offers = ranked.slice(0, 6).map((r) => ({ offer: r.offer, tags: r.tags }));
          return {
            result: {
              matching_offers: ranked.length,
              top_offers: ranked.slice(0, 6).map((r) => summariseOffer(r.offer, { rank: r.rank, tags: r.tags })),
              note: ranked.length ? undefined : 'No offers match these preferences. Suggest relaxing a filter.',
            },
          };
        }
        case 'get_offer_details': {
          const { offer_id } = OfferIdInput.parse(input);
          return { result: detailOffer(await this.flights.getStoredOffer(offer_id)) };
        }
        case 'revalidate_offer': {
          const { offer_id } = OfferIdInput.parse(input);
          const before = await this.flights.getStoredOffer(offer_id);
          const fresh = await this.flights.revalidate(offer_id);
          if (!fresh) return { result: { offer_id, available: false } };
          return { result: { offer_id, available: true, previous_total: summariseOffer(before).total_price, current_total: summariseOffer(fresh).total_price } };
        }
        case 'start_booking': {
          const { offer_id } = OfferIdInput.parse(input);
          const b = await this.bookings.createDraft(customerId, offer_id);
          state.bookingId = b.id;
          return { result: { booking_reference: b.reference, status: b.status, next_step: 'The secure passenger form is now open on the customer\'s screen. Ask them to fill it in there.' } };
        }
        case 'get_booking_status': {
          const { booking_reference } = BookingRefInput.parse(input);
          const row = await this.db.one<{ id: string }>('SELECT id FROM bookings WHERE reference = $1 AND customer_id = $2', [booking_reference, customerId]);
          if (!row) return { result: { error: 'No booking with that reference on this account.' }, isError: true };
          const b = await this.bookings.getForCustomer(customerId, row.id);
          return { result: { booking_reference: b.reference, status: b.status, status_text: b.statusLabel, airline_reference: b.airlineReference, ticket_count: b.tickets.length, total: b.price ? formatMoney(b.price.total) : null } };
        }
        case 'list_my_bookings': {
          const list = await this.bookings.listForCustomer(customerId);
          return { result: { bookings: list.slice(0, 10).map((b) => ({ booking_reference: b.reference, status: b.status, status_text: b.statusLabel, route: b.offer.slices.map((s) => `${s.origin}-${s.destination}`).join(', '), departs: b.offer.slices[0]!.segments[0]!.departingAt })) } };
        }
        default:
          return { result: { error: `Unknown tool ${name}` }, isError: true };
      }
    } catch (err) {
      const message = err instanceof DomainError ? (err.getResponse() as { message: string }).message : err instanceof Error && err.name === 'ZodError' ? `Invalid arguments: ${err.message}` : 'The tool failed. Try again or ask the customer to use the search form.';
      if (!(err instanceof DomainError)) this.log.warn(`tool ${name} failed: ${(err as Error).message}`);
      return { result: { error: message }, isError: true };
    }
  }

  private async newConversation(customerId: string): Promise<string> {
    const id = randomUUID();
    await this.db.query('INSERT INTO conversations (id, customer_id) VALUES ($1, $2)', [id, customerId]);
    return id;
  }

  private async assertOwner(customerId: string, conversationId: string) {
    const c = await this.db.one<{ customer_id: string }>('SELECT customer_id FROM conversations WHERE id = $1', [conversationId]);
    if (!c) throw new DomainError('NOT_FOUND', 'Conversation not found', 404);
    if (c.customer_id !== customerId) throw forbidden();
  }

  private async append(convId: string, role: 'user' | 'assistant', content: string | ContentBlock[]) {
    await this.db.query('INSERT INTO conversation_messages (conversation_id, role, content) VALUES ($1,$2,$3)', [convId, role, JSON.stringify(content)]);
  }

  private async loadMessages(convId: string): Promise<ChatMessage[]> {
    const r = await this.db.query<{ role: 'user' | 'assistant'; content: string | ContentBlock[] }>(
      'SELECT role, content FROM conversation_messages WHERE conversation_id = $1 ORDER BY id',
      [convId],
    );
    return r.rows.map((m) => ({ role: m.role, content: m.content }));
  }
}
