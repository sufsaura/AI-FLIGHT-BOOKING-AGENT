import type { ChatMessage, ContentBlock, LlmClient, LlmRequest, LlmResponse } from './llm-client';

/**
 * Offline stand-in for the model, used only when no Anthropic API key is configured and
 * AI_DEMO_MODE=true. It understands simple trip requests with keyword rules and drives the SAME
 * tools as the real assistant, so the whole chat → search → book flow can be demonstrated without
 * paid API usage. Every reply is labelled as the demo assistant. Never enabled in production.
 */
const CITY: Record<string, string> = {
  dubai: 'DXB', 'abu dhabi': 'AUH', sharjah: 'SHJ', chennai: 'MAA', mumbai: 'BOM', delhi: 'DEL', 'new delhi': 'DEL', bangalore: 'BLR', bengaluru: 'BLR',
  hyderabad: 'HYD', kochi: 'COK', cochin: 'COK', london: 'LHR', paris: 'CDG', karachi: 'KHI', lahore: 'LHE', manila: 'MNL', cairo: 'CAI',
  riyadh: 'RUH', jeddah: 'JED', doha: 'DOH', muscat: 'MCT', istanbul: 'IST', singapore: 'SIN', bangkok: 'BKK', colombo: 'CMB', dhaka: 'DAC', kathmandu: 'KTM',
};
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const ORDINAL: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6 };
const LABEL = '[Demo assistant, no AI model connected] ';

let seq = 0;
const toolUse = (name: string, input: unknown): LlmResponse => ({ stopReason: 'tool_use', content: [{ type: 'tool_use', id: `demo_tu_${++seq}`, name, input }] });
const say = (text: string): LlmResponse => ({ stopReason: 'end_turn', content: [{ type: 'text', text: LABEL + text }] });

function lastToolResults(messages: ChatMessage[], name: string): unknown[] {
  // Pair each tool_use id with its name, then return results for that tool, newest first.
  const names = new Map<string, string>();
  const out: unknown[] = [];
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content as ContentBlock[]) {
      if (b.type === 'tool_use') names.set(String(b.id), String(b.name));
      if (b.type === 'tool_result' && names.get(String(b.tool_use_id)) === name) {
        try { out.unshift(JSON.parse(String(b.content))); } catch { /* ignore */ }
      }
    }
  }
  return out;
}

function parseDates(t: string, today: Date): string[] {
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

function parseAirports(t: string): string[] {
  const found: Array<{ i: number; code: string }> = [];
  for (const [city, code] of Object.entries(CITY)) {
    const i = t.indexOf(city);
    if (i >= 0 && !found.some((f) => f.code === code)) found.push({ i, code });
  }
  for (const m of t.toUpperCase().matchAll(/\b([A-Z]{3})\b/g)) {
    if (Object.values(CITY).includes(m[1]!) && !found.some((f) => f.code === m[1])) found.push({ i: m.index!, code: m[1]! });
  }
  return found.sort((a, b) => a.i - b.i).map((f) => f.code);
}

const count = (t: string, word: string) => Number(new RegExp(`(\\d+)\\s+${word}`).exec(t)?.[1] ?? 0);

export class DemoLlmClient implements LlmClient {
  readonly configured = true;
  constructor(private readonly now: () => Date = () => new Date()) {}

  async create(req: LlmRequest): Promise<LlmResponse> {
    const last = req.messages[req.messages.length - 1]!;
    if (Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_result')) return this.afterTool(req);
    const text = (typeof last.content === 'string' ? last.content : (last.content as ContentBlock[]).filter((b) => b.type === 'text').map((b) => String((b as { text?: string }).text)).join(' ')).toLowerCase();

    const searches = lastToolResults(req.messages, 'search_flights') as Array<{ search_id: string; top_offers: Array<{ offer_id: string }> }>;
    const compares = lastToolResults(req.messages, 'compare_offers') as Array<{ top_offers: Array<{ offer_id: string }> }>;
    const shown = compares[0]?.top_offers ?? searches[0]?.top_offers;

    const pick = /\b(?:book|select|choose|take)\b.*?(?:option|number|#)?\s*(\d|first|second|third|fourth|fifth|sixth)\b/.exec(text);
    if (pick && shown?.length) {
      const n = ORDINAL[pick[1]!] ?? Number(pick[1]);
      const o = shown[n - 1];
      if (o) return toolUse('start_booking', { offer_id: o.offer_id });
      return say(`I only showed ${shown.length} options. Which one would you like?`);
    }
    if (/\bmy bookings?\b|\bbooking status\b/.test(text)) return toolUse('list_my_bookings', {});

    const airports = parseAirports(text);
    const dates = parseDates(text, this.now());
    if (airports.length < 2 && searches[0] && /direct|cheap|fast|bag|budget|under|less than/.test(text)) {
      const max = /(?:under|below|less than|budget(?: of)?)\s*(?:aed\s*)?([\d,]+)/.exec(text)?.[1];
      return toolUse('compare_offers', {
        search_id: searches[0].search_id,
        sort_by: /cheap/.test(text) ? 'price' : /fast|short/.test(text) ? 'duration' : 'best',
        direct_only: /direct|non-?stop/.test(text) || undefined,
        require_checked_bag: /bag/.test(text) || undefined,
        max_total_price: max ? Number(max.replace(/,/g, '')) : undefined,
      });
    }
    if (airports.length < 2) return say('Where are you flying from and to? For example: "Dubai to Chennai on 20 January, 1 adult".');
    if (!dates.length) return say(`When would you like to fly from ${airports[0]} to ${airports[1]}? Please give a date.`);
    return toolUse('search_flights', {
      origin: airports[0], destination: airports[1], departure_date: dates[0], return_date: dates[1],
      adults: Math.max(1, count(text, 'adults?')), children: count(text, '(?:child|children|kids?)'), infants: count(text, 'infants?|bab(?:y|ies)'),
      cabin_class: /first class/.test(text) ? 'first' : /business/.test(text) ? 'business' : /premium/.test(text) ? 'premium_economy' : 'economy',
      max_connections: /direct|non-?stop/.test(text) ? 0 : undefined,
    });
  }

  private afterTool(req: LlmRequest): LlmResponse {
    const prev = req.messages[req.messages.length - 2]!;
    const call = (prev.content as ContentBlock[]).find((b) => b.type === 'tool_use') as { name: string };
    const block = (req.messages[req.messages.length - 1]!.content as ContentBlock[])[0]!;
    const r = JSON.parse(String(block.content)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (block.is_error || r.error) return say(`I could not do that: ${r.error ?? 'please check the airports and date'}. Could you rephrase?`);
    switch (call.name) {
      case 'search_flights':
      case 'compare_offers': {
        const offers = r.top_offers as Array<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
        if (!offers?.length) return say(r.note ?? 'No flights matched. Try another date or fewer filters.');
        const lines = offers.slice(0, 3).map((o, i) => {
          const s = o.slices[0];
          return `${i + 1}. ${o.airlines.join(', ')} · ${s.departs}→${s.arrives} · ${s.stops === 0 ? 'direct' : `${s.stops} stop`} · ${o.checked_bags_per_passenger ? 'bag included' : 'no checked bag'} · ${o.total_price}`;
        });
        return say(`Here are the best sandbox options${r.offer_count ? ` (out of ${r.offer_count})` : ''}:\n${lines.join('\n')}\n\nSay "book option 1" (or 2, 3), or ask me for direct, cheapest or with a checked bag.`);
      }
      case 'start_booking':
        return say(`I have started booking ${r.booking_reference}. Please enter passenger details in the secure form; you will review the final price and approve payment yourself.`);
      case 'list_my_bookings': {
        const list = (r.bookings ?? []) as Array<Record<string, string>>;
        return say(list.length ? list.map((b) => `${b.booking_reference}: ${b.status_text ?? b.status}`).join('\n') : 'You have no bookings yet.');
      }
      default:
        return say('Done.');
    }
  }
}
