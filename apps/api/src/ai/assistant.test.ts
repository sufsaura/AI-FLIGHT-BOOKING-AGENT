import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness, signIn } from '../test/harness';
import { type LlmRequest, type LlmResponse, ScriptedLlmClient } from './llm-client';
import { TOOL_DEFINITIONS } from './tools';

const script: Array<(req: LlmRequest) => LlmResponse> = [];
const llm = new ScriptedLlmClient(script);
let h: Harness;
beforeAll(async () => {
  h = await createHarness({ llm });
});
afterAll(async () => h.close());
beforeEach(() => {
  script.length = 0;
  llm.requests.length = 0;
});

const lastToolResult = (req: LlmRequest) => {
  const m = req.messages[req.messages.length - 1]!;
  const block = (m.content as Array<{ type: string; content: string }>).find((b) => b.type === 'tool_result')!;
  return JSON.parse(block.content);
};

describe('AI assistant', () => {
  it('exposes no tool that can approve, pay, or cancel', () => {
    const names = TOOL_DEFINITIONS.map((t) => t.name);
    expect(names).toEqual(['search_flights', 'compare_offers', 'get_offer_details', 'revalidate_offer', 'start_booking', 'get_booking_status', 'list_my_bookings']);
    for (const n of names) expect(n).not.toMatch(/approve|pay|charge|cancel|ticket/);
  });

  it('redacts passport, card and contact details before the model sees them', async () => {
    script.push(() => ({ stopReason: 'end_turn', content: [{ type: 'text', text: 'Thanks. Please enter those on the secure form instead.' }] }));
    const c = await signIn(h.app);
    const r = await c.call('post', '/assistant/messages', { text: 'Book DXB to MAA. My passport is K7654321, card 4242 4242 4242 4242, email me at x.y@example.com' });
    expect(r.status).toBe(201);
    expect(new Set(r.body.redacted)).toEqual(new Set(['passport', 'card', 'email']));
    const sent = JSON.stringify(llm.requests[0]!.messages);
    expect(sent).not.toMatch(/K7654321|4242 4242|x\.y@example/);
    const stored = await h.pool.query('SELECT content::text AS c FROM conversation_messages');
    for (const row of stored.rows) expect(row.c).not.toMatch(/K7654321|4242 4242|x\.y@example/);
  });

  it('searches through the tool, and offer cards come from the tool result, not model text', async () => {
    script.push(() => ({
      stopReason: 'tool_use',
      content: [{ type: 'tool_use', id: 'tu_1', name: 'search_flights', input: { origin: 'DXB', destination: 'MAA', departure_date: '2027-01-20', adults: 1, cabin_class: 'economy' } }],
    }));
    script.push((req) => {
      const result = lastToolResult(req);
      expect(result.test_inventory).toBe(true);
      expect(result.top_offers.length).toBeGreaterThan(0);
      // The model claims a fake price; the UI must not use it.
      return { stopReason: 'end_turn', content: [{ type: 'text', text: 'Cheapest is AED 1.00 on Fake Air.' }] };
    });
    const c = await signIn(h.app);
    const r = await c.call('post', '/assistant/messages', { text: 'Find me a flight from Dubai to Chennai on 20 January 2027, economy' });
    expect(r.body.offers.length).toBeGreaterThan(0);
    expect(r.body.searchId).toBeTruthy();
    for (const o of r.body.offers) expect(o.offer.totalAmount.amountMinor).toBeGreaterThan(100);
  });

  it('start_booking only creates a draft; it cannot pay', async () => {
    const c = await signIn(h.app);
    const s = await c.call('post', '/flights/search', { origin: 'DXB', destination: 'MAA', departureDate: '2027-01-20', passengers: { adults: 1, children: 0, infants: 0 }, cabinClass: 'economy' });
    const offerId = s.body.results[0].offer.id;
    script.push(() => ({ stopReason: 'tool_use', content: [{ type: 'tool_use', id: 'tu_2', name: 'start_booking', input: { offer_id: offerId } }] }));
    script.push(() => ({ stopReason: 'end_turn', content: [{ type: 'text', text: 'Please fill in the passenger form.' }] }));
    const r = await c.call('post', '/assistant/messages', { text: 'Book the first one' });
    const b = await c.call('get', `/bookings/${r.body.bookingId}`);
    expect(b.body.status).toBe('DRAFT');
    expect(b.body.payment).toBeNull();
  });

  it('rejects invalid tool input instead of trusting the model', async () => {
    script.push(() => ({ stopReason: 'tool_use', content: [{ type: 'tool_use', id: 'tu_3', name: 'search_flights', input: { origin: 'Dubai!!', destination: 'MAA' } }] }));
    script.push((req) => {
      const block = (req.messages[req.messages.length - 1]!.content as Array<{ type: string; is_error?: boolean }>)[0]!;
      expect(block.is_error).toBe(true);
      return { stopReason: 'end_turn', content: [{ type: 'text', text: 'Which airport code?' }] };
    });
    const c = await signIn(h.app);
    const r = await c.call('post', '/assistant/messages', { text: 'flights please' });
    expect(r.body.offers).toEqual([]);
  });

  it('does not let one customer read another customer\'s conversation', async () => {
    script.push(() => ({ stopReason: 'end_turn', content: [{ type: 'text', text: 'Hello' }] }));
    const a = await signIn(h.app);
    const b = await signIn(h.app);
    const r = await a.call('post', '/assistant/messages', { text: 'hi' });
    expect((await b.call('get', `/assistant/conversations/${r.body.conversationId}`)).status).toBe(403);
  });

  it('says it is unavailable when no AI key is configured', async () => {
    const h2 = await createHarness();
    try {
      const c = await signIn(h2.app);
      const r = await c.call('post', '/assistant/messages', { text: 'hello' });
      expect(r.body.aiAvailable).toBe(false);
    } finally {
      await h2.close();
    }
  });
});

describe('offline assistant (Phase 1 flow)', () => {
  it('drives the same tools: search, narrow to direct, then open a booking', async () => {
    const { OfflineLlmClient } = await import('./offline-llm-client');
    const h3 = await createHarness({ llm: new OfflineLlmClient(() => new Date('2026-12-16T00:00:00Z')) });
    try {
      const c = await signIn(h3.app);
      const a = await c.call('post', '/assistant/messages', { text: 'Dubai to Chennai on 20 January, 1 adult' });
      expect(a.body.reply).toMatch(/^\[Offline AI/);
      expect(a.body.ai).toMatchObject({ id: 'offline', live: false });
      expect(a.body.offers.length).toBeGreaterThan(0);
      expect(a.body.offers[0].offer.slices[0].segments[0].departingAt.startsWith('2027-01-20')).toBe(true);
      const d = await c.call('post', '/assistant/messages', { conversationId: a.body.conversationId, text: 'only direct flights please' });
      for (const o of d.body.offers) expect(o.offer.slices[0].segments).toHaveLength(1);
      const b = await c.call('post', '/assistant/messages', { conversationId: a.body.conversationId, text: 'book option 1' });
      expect(b.body.bookingId).toBeTruthy();
      expect((await c.call('get', `/bookings/${b.body.bookingId}`)).body.status).toBe('DRAFT');
    } finally {
      await h3.close();
    }
  });
});
