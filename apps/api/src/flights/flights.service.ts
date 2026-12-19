import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type ComparePreferences,
  ComparePreferencesSchema,
  type Offer,
  OfferSchema,
  offerDurationMinutes,
  offerStops,
  type SearchRequest,
  SearchRequestSchema,
} from '@afb/shared';
import { DB, Database } from '../database/db';
import { DomainError, notFound, ProviderError } from '../common/errors';
import { FLIGHT_PROVIDER, type FlightProvider } from './provider';

export interface SearchContext {
  customerId: string | null;
  conversationId: string | null;
}

export interface SearchResult {
  searchId: string;
  provider: string;
  testMode: boolean;
  offers: Offer[];
}

export interface RankedOffer {
  offer: Offer;
  rank: number;
  tags: string[]; // e.g. "cheapest", "fastest", "direct"
}

@Injectable()
export class FlightsService {
  private readonly log = new Logger(FlightsService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(FLIGHT_PROVIDER) private readonly provider: FlightProvider,
  ) {}

  get providerName() {
    return this.provider.name;
  }

  async search(raw: unknown, ctx: SearchContext): Promise<SearchResult> {
    const parsed = SearchRequestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new DomainError('INVALID_SEARCH', parsed.error.issues.map((i) => i.message).join('; '));
    }
    const request: SearchRequest = parsed.data;
    const today = new Date().toISOString().slice(0, 10);
    if (request.departureDate < today) throw new DomainError('INVALID_SEARCH', 'Departure date is in the past');

    let offers: Offer[];
    try {
      offers = await this.provider.search(request);
    } catch (err) {
      if (err instanceof ProviderError) {
        this.log.warn(`search failed: ${err.kind} ${err.providerCode ?? ''}`);
        throw new DomainError('PROVIDER_UNAVAILABLE', 'Flight search is temporarily unavailable. Please try again shortly.', 503);
      }
      throw err;
    }
    // Defence in depth: never store or show anything that does not match our schema.
    offers = offers.filter((o) => OfferSchema.safeParse(o).success);

    const searchId = randomUUID();
    await this.db.tx(async (c) => {
      await c.query(
        'INSERT INTO searches (id, customer_id, conversation_id, request, provider, offer_count) VALUES ($1,$2,$3,$4,$5,$6)',
        [searchId, ctx.customerId, ctx.conversationId, request, this.provider.name, offers.length],
      );
      for (const o of offers) {
        await c.query(
          `INSERT INTO offers (id, provider, search_id, conversation_id, customer_id, data, total_minor, currency, expires_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, total_minor = EXCLUDED.total_minor,
             currency = EXCLUDED.currency, expires_at = EXCLUDED.expires_at, search_id = EXCLUDED.search_id,
             conversation_id = COALESCE(EXCLUDED.conversation_id, offers.conversation_id),
             customer_id = COALESCE(EXCLUDED.customer_id, offers.customer_id)`,
          [o.id, o.provider, searchId, ctx.conversationId, ctx.customerId, o, o.totalAmount.amountMinor, o.totalAmount.currency, o.expiresAt],
        );
      }
    });
    return { searchId, provider: this.provider.name, testMode: this.provider.testMode, offers };
  }

  async getStoredOffer(offerId: string): Promise<Offer> {
    const row = await this.db.one<{ data: Offer }>('SELECT data FROM offers WHERE id = $1', [offerId]);
    if (!row) throw notFound('Offer');
    return row.data;
  }

  async getSearchOffers(searchId: string): Promise<Offer[]> {
    const r = await this.db.query<{ data: Offer }>('SELECT data FROM offers WHERE search_id = $1 ORDER BY total_minor', [searchId]);
    return r.rows.map((x) => x.data);
  }

  /** Re-fetch from the provider. Returns null if the offer is gone. Persists the fresh version. */
  async revalidate(offerId: string): Promise<Offer | null> {
    const stored = await this.getStoredOffer(offerId);
    let fresh: Offer | null;
    try {
      fresh = await this.provider.getOffer(stored.providerOfferId);
    } catch (err) {
      if (err instanceof ProviderError) {
        throw new DomainError('PROVIDER_UNAVAILABLE', 'We could not confirm the latest price right now. Please try again.', 503);
      }
      throw err;
    }
    if (!fresh) return null;
    await this.db.query('UPDATE offers SET data = $2, total_minor = $3, currency = $4, expires_at = $5 WHERE id = $1', [
      offerId,
      fresh,
      fresh.totalAmount.amountMinor,
      fresh.totalAmount.currency,
      fresh.expiresAt,
    ]);
    return fresh;
  }

  /** Deterministic filtering and ranking. The AI explains these results; it does not rank by itself. */
  rank(offers: Offer[], rawPrefs: unknown): RankedOffer[] {
    const prefs: ComparePreferences = ComparePreferencesSchema.parse(rawPrefs ?? {});
    let list = offers.filter((o) => new Date(o.expiresAt).getTime() > Date.now());
    if (prefs.directOnly) list = list.filter((o) => offerStops(o) === 0);
    if (prefs.requireCheckedBag) list = list.filter((o) => o.baggage.checkedBags >= 1);
    if (prefs.maxPriceMinor !== undefined) list = list.filter((o) => o.totalAmount.amountMinor <= prefs.maxPriceMinor!);
    if (prefs.preferredAirlines?.length) {
      const preferred = new Set(prefs.preferredAirlines);
      const matches = list.filter((o) => o.slices.every((s) => s.segments.every((g) => preferred.has(g.marketingCarrier))));
      if (matches.length) list = matches;
    }
    if (!list.length) return [];

    const minPrice = Math.min(...list.map((o) => o.totalAmount.amountMinor));
    const minDuration = Math.min(...list.map(offerDurationMinutes));
    const score = (o: Offer) => {
      // "best": price matters most, then time, then stops; bags add value.
      const priceRatio = o.totalAmount.amountMinor / minPrice;
      const durRatio = offerDurationMinutes(o) / minDuration;
      return priceRatio * 0.6 + durRatio * 0.3 + offerStops(o) * 0.08 - Math.min(o.baggage.checkedBags, 1) * 0.05;
    };
    const firstDeparture = (o: Offer) => o.slices[0]!.segments[0]!.departingAt;
    const sorters: Record<ComparePreferences['sortBy'], (a: Offer, b: Offer) => number> = {
      price: (a, b) => a.totalAmount.amountMinor - b.totalAmount.amountMinor,
      duration: (a, b) => offerDurationMinutes(a) - offerDurationMinutes(b),
      departure_time: (a, b) => firstDeparture(a).localeCompare(firstDeparture(b)),
      best: (a, b) => score(a) - score(b),
    };
    list = [...list].sort(sorters[prefs.sortBy]);
    return list.map((offer, i) => {
      const tags: string[] = [];
      if (offer.totalAmount.amountMinor === minPrice) tags.push('cheapest');
      if (offerDurationMinutes(offer) === minDuration) tags.push('fastest');
      if (offerStops(offer) === 0) tags.push('direct');
      if (offer.baggage.checkedBags > 0) tags.push('checked bag included');
      if (offer.conditions.refundable) tags.push('refundable');
      return { offer, rank: i + 1, tags };
    });
  }
}
