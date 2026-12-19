import type { AiProviderInfo, ChatMessage, ContentBlock, LlmClient, LlmRequest, LlmResponse } from './llm-client';

/**
 * Offline model provider (Phase 2A, zero cost).
 *
 * A local, rule-based stand-in for the model. It makes NO network calls and costs nothing. It
 * speaks the same tool-calling protocol as the real model: it receives the same system prompt,
 * the same seven tool definitions and the full message history, and answers with `tool_use` blocks
 * that the AssistantService validates and executes exactly as it would for Claude.
 *
 * It is not a language model. It understands simple trip requests with keyword rules, and every
 * fact in its replies (prices, times, airlines, baggage, fare rules, statuses) is copied or
 * computed from tool results in the conversation. Every reply carries the OFFLINE label so it is
 * never mistaken for a live Claude integration. Refused in production by config validation.
 */

export const OFFLINE_LABEL = '[Offline AI · rule-based, no live model] ';
export const OFFLINE_INFO: AiProviderInfo = { id: 'offline', live: false, label: 'Offline AI (rule-based, no live model connected)' };

const CITY: Record<string, string> = {
  dubai: 'DXB', 'abu dhabi': 'AUH', sharjah: 'SHJ', chennai: 'MAA', mumbai: 'BOM', delhi: 'DEL', 'new delhi': 'DEL', bangalore: 'BLR', bengaluru: 'BLR',
  hyderabad: 'HYD', kochi: 'COK', cochin: 'COK', london: 'LHR', paris: 'CDG', karachi: 'KHI', lahore: 'LHE', manila: 'MNL', cairo: 'CAI',
  riyadh: 'RUH', jeddah: 'JED', doha: 'DOH', muscat: 'MCT', istanbul: 'IST', singapore: 'SIN', bangkok: 'BKK', colombo: 'CMB', dhaka: 'DAC', kathmandu: 'KTM',
};
const CITY_NAME: Record<string, string> = {};
for (const [city, code] of Object.entries(CITY)) CITY_NAME[code] ??= city.replace(/\b\w/g, (c) => c.toUpperCase());

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const ORDINAL: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6 };
const CABIN_TEXT: Record<string, string> = { economy: 'economy', premium_economy: 'premium economy', business: 'business', first: 'first class' };

let seq = 0;
const toolUse = (name: string, input: unknown): LlmResponse => ({ stopReason: 'tool_use', content: [{ type: 'tool_use', id: `offline_tu_${++seq}`, name, input }] });
const say = (text: string): LlmResponse => ({ stopReason: 'end_turn', content: [{ type: 'text', text: OFFLINE_LABEL + text }] });

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = Record<string, any>;

function lastToolResults(messages: ChatMessage[], name: string): Json[] {
  // Pair each tool_use id with its name, then return successful results for that tool, newest first.
  const names = new Map<string, string>();
  const out: Json[] = [];
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content as ContentBlock[]) {
      if (b.type === 'tool_use') names.set(String(b.id), String(b.name));
      if (b.type === 'tool_result' && !b.is_error && names.get(String(b.tool_use_id)) === name) {
        try { out.unshift(JSON.parse(String(b.content))); } catch { /* ignore */ }
      }
    }
  }
  return out;
}

export function parseDates(t: string, today: Date): string[] {
  const iso = [...t.matchAll(/\b(20\d\d)-(\d\d)-(\d\d)\b/g)].map((m) => m[0]);
  if (iso.length) return iso;
  const out: string[] = [];
  // "10 to 17 March 2027" / "20 January 2027" / "20 Jan"
  const re = /\b(\d{1,2})(?:st|nd|rd|th)?(?:\s*(?:to|-|–|and)\s*(\d{1,2})(?:st|nd|rd|th)?)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(20\d\d))?/g;
  for (const m of t.matchAll(re)) {
    const month = MONTHS.findIndex((x) => x.startsWith(m[3]!));
    let year = m[4] ? Number(m[4]) : today.getUTCFullYear();
    const mk = (d: number) => `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (!m[4] && mk(Number(m[1])) < today.toISOString().slice(0, 10)) year += 1;
    out.push(mk(Number(m[1])));
    if (m[2]) out.push(mk(Number(m[2])));
  }
  return out;
}

export function parseAirports(t: string): string[] {
  // Every mention in order (the same city may appear twice, e.g. "Dubai to Dubai"); a mention
  // inside a longer one ("delhi" in "new delhi") is dropped.
  const found: Array<{ i: number; end: number; code: string }> = [];
  for (const [city, code] of Object.entries(CITY)) {
    for (const m of t.matchAll(new RegExp(`\\b${city}\\b`, 'g'))) found.push({ i: m.index!, end: m.index! + city.length, code });
  }
  for (const m of t.toUpperCase().matchAll(/\b([A-Z]{3})\b/g)) {
    if (Object.values(CITY).includes(m[1]!)) found.push({ i: m.index!, end: m.index! + 3, code: m[1]! });
  }
  found.sort((a, b) => a.i - b.i || b.end - a.end);
  const out: typeof found = [];
  for (const f of found) {
    if (out.some((o) => f.i >= o.i && f.end <= o.end)) continue;
    const prev = out[out.length - 1];
    // "Dubai (DXB)" names one airport twice; "Dubai to Dubai" is two endpoints.
    if (prev && prev.code === f.code && !/\bto\b/.test(t.slice(prev.end, f.i))) continue;
    out.push(f);
  }
  return out.map((f) => f.code);
}

const count = (t: string, word: string) => Number(new RegExp(`(\\d+)\\s+${word}`).exec(t)?.[1] ?? 0);
const place = (code: string) => (CITY_NAME[code] ? `${CITY_NAME[code]} (${code})` : code);
const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** "AED 1,234.50" -> { currency, value } so differences can be computed from tool-provided totals. */
function money(s: string): { currency: string; value: number } | null {
  const m = /^([A-Z]{3})\s([\d,]+(?:\.\d+)?)$/.exec(String(s));
  return m ? { currency: m[1]!, value: Number(m[2]!.replace(/,/g, '')) } : null;
}
const fmtMoney = (currency: string, v: number) => `${currency} ${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const minutes = (d: string) => { const m = /(\d+)h\s*(\d+)m/.exec(d); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };
const fmtDur = (min: number) => `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;

function optionLine(o: Json, i: number): string {
  const s = o.slices[0];
  const stops = s.stops === 0 ? 'direct' : `${s.stops} stop${s.stops > 1 ? 's' : ''} via ${s.via.join(', ')}`;
  const ret = o.slices[1] ? ` · return ${o.slices[1].departs}→${o.slices[1].arrives}${o.slices[1].arrives_next_day ? ' (+1)' : ''}` : '';
  const why = (o.tags as string[] | undefined)?.length ? ` (${o.tags.join(', ')})` : '';
  return `${i + 1}. ${o.airlines.join(', ')} · ${s.departs}→${s.arrives}${s.arrives_next_day ? ' (+1)' : ''} · ${stops} · ${o.total_duration} · ${o.checked_bags_per_passenger ? `${o.checked_bags_per_passenger} checked bag` : 'no checked bag'} · ${o.total_price}${ret}${why}`;
}

/** Compares options 2 and 3 against option 1 using only numbers from the tool result. */
export function compareLines(offers: Json[]): string[] {
  const base = offers[0];
  if (!base) return [];
  const p0 = money(base.total_price);
  const d0 = minutes(base.total_duration);
  if (!p0) return [];
  const lines = [`Option 1 is ranked first${(base.tags as string[]).length ? ` and is ${(base.tags as string[]).join(', ')}` : ''}.`];
  offers.slice(1, 3).forEach((o, k) => {
    const p = money(o.total_price);
    const d = minutes(o.total_duration);
    if (!p || p.currency !== p0.currency) return;
    const parts: string[] = [];
    const dp = Math.round((p.value - p0.value) * 100) / 100;
    parts.push(dp === 0 ? 'costs the same' : `costs ${fmtMoney(p.currency, Math.abs(dp))} ${dp > 0 ? 'more' : 'less'}`);
    if (Number.isFinite(d) && Number.isFinite(d0) && d !== d0) parts.push(`is ${fmtDur(Math.abs(d - d0))} ${d < d0 ? 'shorter' : 'longer'}`);
    if (o.max_stops !== base.max_stops) parts.push(o.max_stops === 0 ? 'is direct' : `has ${o.max_stops} stop${o.max_stops > 1 ? 's' : ''}`);
    if (Boolean(o.checked_bags_per_passenger) !== Boolean(base.checked_bags_per_passenger)) parts.push(o.checked_bags_per_passenger ? 'includes a checked bag' : 'has no checked bag');
    const joined = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
    lines.push(`Compared with option 1, option ${k + 2} ${joined}.`);
  });
  return lines;
}

function optionsReply(intro: string, r: Json): LlmResponse {
  const offers = r.top_offers as Json[];
  if (!offers?.length) return say(`${intro}${r.note ?? 'No flights matched. Try another date or fewer filters.'}`);
  const shown = offers.slice(0, 3);
  return say(
    `${intro}Here are the top ${shown.length}:\n${shown.map(optionLine).join('\n')}\n\n${compareLines(shown).join(' ')}\n\n` +
      'Every price, time and baggage allowance above comes from the search result (sandbox test inventory, not real airlines). ' +
      'Say "details of option 2", "check option 1" to confirm the current price, "book option 1", or ask for direct, cheapest, fastest or with a checked bag.',
  );
}

export class OfflineLlmClient implements LlmClient {
  readonly configured = true;
  readonly info = OFFLINE_INFO;
  constructor(private readonly now: () => Date = () => new Date()) {}

  async create(req: LlmRequest): Promise<LlmResponse> {
    const last = req.messages[req.messages.length - 1]!;
    if (Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_result')) return this.afterTool(req);
    const text = (typeof last.content === 'string' ? last.content : (last.content as ContentBlock[]).filter((b) => b.type === 'text').map((b) => String((b as { text?: string }).text)).join(' ')).toLowerCase();

    if (/removed\]/.test(text) && parseAirports(text.replace(/\[[^\]]*removed\]/g, '')).length < 2) {
      return say('I removed some personal details from your message for your safety. Please never type passport, card or contact details here; you will enter them in the secure booking form.');
    }

    const ref = /\bafb-[a-z0-9]{6}\b/.exec(text);
    if (ref) return toolUse('get_booking_status', { booking_reference: ref[0].toUpperCase() });
    if (/\bmy bookings?\b|\bbooking status\b/.test(text)) return toolUse('list_my_bookings', {});

    const searches = lastToolResults(req.messages, 'search_flights');
    const compares = lastToolResults(req.messages, 'compare_offers');
    const shown = (compares[0]?.top_offers ?? searches[0]?.top_offers) as Array<{ offer_id: string }> | undefined;

    const opt = /\b(?:option|number|no\.?|#)\s*(\d)\b|\b(first|second|third|fourth|fifth|sixth)\b(?:\s+(?:one|option|flight))?/.exec(text);
    const airports = parseAirports(text);
    if (opt && shown?.length && airports.length < 2) {
      const n = opt[1] ? Number(opt[1]) : ORDINAL[opt[2]!]!;
      const o = shown[n - 1];
      if (!o) return say(`I only showed ${Math.min(shown.length, 3)} options. Which one would you like?`);
      if (/\b(details?|more about|tell me about|fare rules?|conditions|refund|baggage)\b/.test(text)) return toolUse('get_offer_details', { offer_id: o.offer_id });
      if (/\b(check|still available|current price|price now|reprice|revalidate|confirm the price)\b/.test(text)) return toolUse('revalidate_offer', { offer_id: o.offer_id });
      if (/\b(book|select|choose|take|go with|want)\b/.test(text)) return toolUse('start_booking', { offer_id: o.offer_id });
    }

    const dates = parseDates(text, this.now());
    if (airports.length < 2 && searches[0] && /direct|non-?stop|cheap|fast|short|bag|budget|under|less than|below/.test(text)) {
      const max = /(?:under|below|less than|budget(?: of)?)\s*(?:aed\s*)?([\d,]+)/.exec(text)?.[1];
      return toolUse('compare_offers', {
        search_id: searches[0].search_id,
        sort_by: /cheap/.test(text) ? 'price' : /fast|short/.test(text) ? 'duration' : 'best',
        direct_only: /direct|non-?stop/.test(text) || undefined,
        require_checked_bag: /bag/.test(text) || undefined,
        max_total_price: max ? Number(max.replace(/,/g, '')) : undefined,
      });
    }

    // Extract and validate the travel requirements before searching (step 2 of the journey).
    if (airports.length < 2) return say('Where are you flying from and to? For example: "Dubai to Chennai on 20 January, 1 adult".');
    if (airports[0] === airports[1]) return say('The departure and arrival airports are the same. Where would you like to fly to?');
    if (!dates.length) return say(`When would you like to fly from ${place(airports[0]!)} to ${place(airports[1]!)}? Please give a date.`);
    const today = this.now().toISOString().slice(0, 10);
    if (dates[0]! < today) return say(`${longDate(dates[0]!)} is in the past. Which future date would you like?`);
    if (dates[1] && dates[1] < dates[0]!) return say(`The return date (${longDate(dates[1])}) is before the departure date (${longDate(dates[0]!)}). Could you check the dates?`);
    const adults = Math.max(1, count(text, 'adults?'));
    const children = count(text, '(?:child|children|kids?)');
    const infants = count(text, 'infants?|bab(?:y|ies)');
    if (infants > adults) return say('Each infant must travel on an adult\'s lap, so there cannot be more infants than adults. How many adults are travelling?');
    if (adults + children + infants > 9) return say('Online bookings are limited to 9 travellers. For larger groups please contact support.');
    return toolUse('search_flights', {
      origin: airports[0], destination: airports[1], departure_date: dates[0], return_date: dates[1],
      adults, children, infants,
      cabin_class: /first class/.test(text) ? 'first' : /business/.test(text) ? 'business' : /premium/.test(text) ? 'premium_economy' : 'economy',
      max_connections: /direct|non-?stop/.test(text) ? 0 : undefined,
    });
  }

  private afterTool(req: LlmRequest): LlmResponse {
    const prev = req.messages[req.messages.length - 2]!;
    const call = (prev.content as ContentBlock[]).find((b) => b.type === 'tool_use') as { name: string; input: Json };
    const block = (req.messages[req.messages.length - 1]!.content as ContentBlock[])[0]!;
    let r: Json;
    try { r = JSON.parse(String(block.content)) as Json; } catch { r = { error: 'unreadable tool result' }; }
    if (block.is_error || r.error) return say(`I could not do that: ${r.error ?? 'please check the airports and date'}. Could you rephrase?`);
    const a = call.input ?? {};
    const lastUser = [...req.messages].reverse().find((m) => m.role === 'user' && typeof m.content === 'string');
    const removedNote = typeof lastUser?.content === 'string' && /removed\]/.test(lastUser.content)
      ? 'Note: I removed personal details from your message for your safety. Please enter them only in the secure booking form.\n' : '';
    switch (call.name) {
      case 'search_flights': {
        const pax = [`${a.adults} adult${a.adults > 1 ? 's' : ''}`, a.children ? `${a.children} child${a.children > 1 ? 'ren' : ''}` : '', a.infants ? `${a.infants} infant${a.infants > 1 ? 's' : ''}` : ''].filter(Boolean).join(', ');
        const trip = a.return_date ? `return, ${longDate(a.departure_date)} to ${longDate(a.return_date)}` : `one-way, ${longDate(a.departure_date)}`;
        const intro = `${removedNote}I understood: ${place(a.origin)} to ${place(a.destination)}, ${trip}, ${pax}, ${CABIN_TEXT[a.cabin_class] ?? a.cabin_class}${a.max_connections === 0 ? ', direct only' : ''}.\n` +
          `I searched the sandbox test inventory and found ${r.offer_count} offer${r.offer_count === 1 ? '' : 's'}. `;
        return optionsReply(intro, r);
      }
      case 'compare_offers': {
        const f = [a.direct_only && 'direct only', a.require_checked_bag && 'with a checked bag', a.max_total_price && `total under ${a.max_total_price}`].filter(Boolean).join(', ');
        const by = { price: 'cheapest first', duration: 'shortest first', departure_time: 'earliest first', best: 'best overall' }[a.sort_by as string] ?? 'best overall';
        return optionsReply(`I filtered the same search${f ? ` (${f})` : ''} and sorted ${by}: ${r.matching_offers} match. `, r);
      }
      case 'get_offer_details': {
        const segs = (r.segments as Json[]).map((g) => `${g.flight} ${g.from}→${g.to}, departs ${String(g.departs).slice(0, 16).replace('T', ' ')}, arrives ${String(g.arrives).slice(0, 16).replace('T', ' ')} (local times)`);
        return say(
          `Details for this ${r.airlines.join(', ')} offer (sandbox test inventory):\n${segs.map((s) => `• ${s}`).join('\n')}\n` +
            `Fare: ${r.fare_brand ?? 'standard'}. Baggage per passenger: ${r.checked_bags_per_passenger} checked, ${r.cabin_bags_per_passenger} cabin.\n` +
            `Price: base ${r.price_breakdown.base_fare} + taxes and fees ${r.price_breakdown.taxes_and_fees} = ${r.price_breakdown.total} total.\n` +
            `Changes: ${r.change_penalty}. Refunds: ${r.refund_penalty}.\n` +
            'Say "check" to confirm the price is still available, or "book" with the option number.',
        );
      }
      case 'revalidate_offer':
        if (!r.available) return say('That offer is no longer available. Would you like me to search again?');
        return say(r.previous_total === r.current_total
          ? `Checked with the (sandbox) airline: still available at ${r.current_total}.`
          : `Checked with the (sandbox) airline: the price changed from ${r.previous_total} to ${r.current_total}. You will see the final price again before you approve anything.`);
      case 'start_booking':
        return say(`I have opened booking ${r.booking_reference}. Please enter passenger details in the secure form (not in this chat). The price will be checked again, and nothing is booked or charged until you review the summary and approve it yourself.`);
      case 'get_booking_status':
        return say(`${r.booking_reference}: ${r.status_text}${r.total ? ` · total ${r.total}` : ''}.`);
      case 'list_my_bookings': {
        const list = (r.bookings ?? []) as Array<Record<string, string>>;
        return say(list.length ? list.map((b) => `${b.booking_reference} (${b.route}): ${b.status_text ?? b.status}`).join('\n') : 'You have no bookings yet.');
      }
      default:
        return say('Done.');
    }
  }
}
