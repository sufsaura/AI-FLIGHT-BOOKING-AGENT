import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config/config';
import { createHarness, type Harness, idemKey, signIn, TEST_PASSENGER } from '../test/harness';
import { AnthropicLlmClient, type LlmClient, type LlmRequest, type LlmResponse, ScriptedLlmClient, UnconfiguredLlmClient } from './llm-client';
import { createLlmClient } from './llm-provider';
import { compareLines, OFFLINE_LABEL, OfflineLlmClient } from './offline-llm-client';
import { TOOL_DEFINITIONS } from './tools';

/**
 * Phase 2A: the offline provider drives the complete tool-calling workflow with no network and no
 * cost, and the paid provider can never be switched on by accident.
 */

const SEVEN_TOOLS = ['search_flights', 'compare_offers', 'get_offer_details', 'revalidate_offer', 'start_booking', 'get_booking_status', 'list_my_bookings'];

/** Wraps the offline provider to record every request it receives (the tools it was offered). */
class RecordingOffline implements LlmClient {
  readonly inner = new OfflineLlmClient(() => new Date('2026-12-19T08:00:00Z'));
  readonly configured = true;
  readonly info = this.inner.info;
  readonly requests: LlmRequest[] = [];
  readonly responses: LlmResponse[] = [];
  async create(req: LlmRequest) {
    this.requests.push(req);
    const res = await this.inner.create(req);
    this.responses.push(res);
    return res;
  }
  toolCalls() {
    return this.responses.flatMap((r) => r.content.filter((b) => b.type === 'tool_use').map((b) => String((b as { name: string }).name)));
  }
}

describe('provider selection (zero-cost guard)', () => {
  const base = { NODE_ENV: 'development' } as NodeJS.ProcessEnv;
  it('defaults to no AI; the Phase 1 switch AI_DEMO_MODE selects the offline provider', () => {
    expect(createLlmClient(loadConfig(base))).toBeInstanceOf(UnconfiguredLlmClient);
    expect(createLlmClient(loadConfig({ ...base, AI_DEMO_MODE: 'true' }))).toBeInstanceOf(OfflineLlmClient);
    expect(createLlmClient(loadConfig({ ...base, AI_PROVIDER: 'offline' }))).toBeInstanceOf(OfflineLlmClient);
  });
  it('an Anthropic API key on its own never turns on paid calls', () => {
    expect(createLlmClient(loadConfig({ ...base, ANTHROPIC_API_KEY: 'sk-ant-placeholder' }))).toBeInstanceOf(UnconfiguredLlmClient);
    expect(createLlmClient(loadConfig({ ...base, AI_PROVIDER: 'offline', ANTHROPIC_API_KEY: 'sk-ant-placeholder' }))).toBeInstanceOf(OfflineLlmClient);
  });
  it('the paid provider is refused without explicit founder authorization', () => {
    expect(() => loadConfig({ ...base, AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-placeholder' })).toThrow(/paid API calls and needs separate founder authorization/);
    expect(() => loadConfig({ ...base, AI_PROVIDER: 'anthropic', AI_LIVE_CALLS_AUTHORIZED: 'true' })).toThrow(/needs ANTHROPIC_API_KEY/);
  });
  it('the adapter for the future authorized phase still builds (no request is made)', () => {
    const c = createLlmClient(loadConfig({ ...base, AI_PROVIDER: 'anthropic', AI_LIVE_CALLS_AUTHORIZED: 'true', ANTHROPIC_API_KEY: 'sk-ant-placeholder' }));
    expect(c).toBeInstanceOf(AnthropicLlmClient);
    expect(c.info.live).toBe(true);
  });
  it('the offline provider is refused in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', AI_PROVIDER: 'offline', AUTH_MODE: 'cognito', COGNITO_ISSUER: 'https://example.com', COGNITO_CLIENT_ID: 'x', FIELD_ENCRYPTION_KEY: 'k', APP_SECRET: 's' })).toThrow(/offline assistant cannot be used in production/);
  });
});

describe('offline provider: complete tool-calling workflow', () => {
  let h: Harness;
  const llm = new RecordingOffline();
  const connects: string[] = [];
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    throw new Error('network call attempted in offline mode');
  });
  const realConnect = net.Socket.prototype.connect;

  beforeAll(async () => {
    // Record every outbound socket. Only the local PostgreSQL connection is expected.
    net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
      const a = args[0] as { host?: string; path?: string; port?: number } | number;
      connects.push(typeof a === 'object' ? String(a.host ?? a.path ?? 'localhost') : String(args[1] ?? 'localhost'));
      return (realConnect as (...x: unknown[]) => net.Socket).apply(this, args);
    } as typeof net.Socket.prototype.connect;
    h = await createHarness({ llm });
  });
  afterAll(async () => {
    net.Socket.prototype.connect = realConnect;
    fetchSpy.mockRestore();
    await h.close();
  });

  const send = async (c: Awaited<ReturnType<typeof signIn>>, conversationId: string | null, text: string) => {
    const r = await c.call('post', '/assistant/messages', { conversationId, text });
    expect(r.status).toBe(201);
    return r.body;
  };

  it('runs the full journey: request → validated search → explained offers → details → recheck → booking → approval → status', async () => {
    const c = await signIn(h.app);
    const status = await c.call('get', '/assistant/status');
    expect(status.body).toMatchObject({ id: 'offline', live: false, toolCount: 7, tools: SEVEN_TOOLS });

    // 1-4. Request, extraction, mock-provider search, grounded explanation and comparison.
    const a = await send(c, null, 'I need a flight from Dubai to Chennai on 20 January 2027 for 1 adult');
    expect(a.ai).toMatchObject({ id: 'offline', live: false });
    expect(a.reply.startsWith(OFFLINE_LABEL)).toBe(true);
    expect(a.reply).toContain('I understood: Dubai (DXB) to Chennai (MAA), one-way, 20 Jan 2027, 1 adult, economy.');
    expect(a.offers.length).toBeGreaterThan(0);
    for (const o of a.offers) {
      expect(o.offer.testMode).toBe(true);
      expect(o.offer.provider).toBe('mock');
    }
    // Grounding: every amount in the reply is a total from the tool result or a difference of two totals.
    const search = (await h.pool.query(`SELECT content FROM conversation_messages WHERE conversation_id = $1 AND role = 'user' AND content::text LIKE '%tool_result%' ORDER BY id DESC LIMIT 1`, [a.conversationId])).rows[0].content;
    const result = JSON.parse(search[0].content);
    const totals = (result.top_offers as Array<{ total_price: string }>).map((o) => Number(o.total_price.replace(/[^\d.]/g, '')));
    const allowed = new Set<number>(totals.map((v) => Math.round(v * 100)));
    for (const x of totals) for (const y of totals) allowed.add(Math.round(Math.abs(x - y) * 100));
    const amounts = [...a.reply.matchAll(/AED ([\d,]+\.\d\d)/g)].map((m) => Math.round(Number(m[1]!.replace(/,/g, '')) * 100));
    expect(amounts.length).toBeGreaterThan(2);
    for (const v of amounts) expect(allowed.has(v)).toBe(true);

    // Narrowing goes through compare_offers on the same search.
    const d = await send(c, a.conversationId, 'only direct flights please');
    for (const o of d.offers) expect(o.offer.slices[0].segments).toHaveLength(1);

    // Details and recheck of a specific option, both from tools.
    const det = await send(c, a.conversationId, 'tell me more about option 1');
    expect(det.reply).toMatch(/Price: base AED [\d,.]+ \+ taxes and fees AED [\d,.]+ = AED [\d,.]+ total/);
    const chk = await send(c, a.conversationId, 'check option 1 is still available');
    expect(chk.reply).toMatch(/still available at AED|price changed from/);

    // 5. Customer selects: start_booking creates a DRAFT only.
    const b = await send(c, a.conversationId, 'book option 1');
    expect(b.bookingId).toBeTruthy();
    expect(b.reply).not.toMatch(/confirmed/i);
    const draft = await c.call('get', `/bookings/${b.bookingId}`);
    expect(draft.body.status).toBe('DRAFT');
    expect((await h.pool.query('SELECT count(*)::int AS n FROM payments WHERE booking_id = $1', [b.bookingId])).rows[0].n).toBe(0);
    expect((await h.pool.query('SELECT count(*)::int AS n FROM approval_tokens WHERE booking_id = $1', [b.bookingId])).rows[0].n).toBe(0);

    // 6-10. Secure form (not chat), reprice, review, explicit approval, simulated payment.
    expect((await c.call('put', `/bookings/${b.bookingId}/passengers`, { passengers: [TEST_PASSENGER] })).status).toBe(200);
    const q = await c.call('post', `/bookings/${b.bookingId}/quote`);
    expect(q.status).toBe(201);
    expect(q.body.booking.status).toBe('PRICED');
    const ap = await c.call('post', `/bookings/${b.bookingId}/approve`, { approvalToken: q.body.approvalToken, paymentMethodToken: 'sim_card_ok' }, { 'idempotency-key': idemKey() });
    expect(ap.status).toBe(200);
    expect(ap.body.booking.status).toBe('CONFIRMED');

    // 11. The assistant reads the status through its tool and uses the sandbox wording.
    const st = await send(c, a.conversationId, `what is the status of ${draft.body.reference}?`);
    expect(st.reply).toContain(`${draft.body.reference}: Sandbox booking completed`);
    const list = await send(c, a.conversationId, 'show my bookings');
    expect(list.reply).toContain(draft.body.reference);

    // All seven tools were exercised, and every model request offered exactly the seven tools.
    expect(new Set(llm.toolCalls())).toEqual(new Set(SEVEN_TOOLS));
    for (const r of llm.requests) expect(r.tools.map((t) => t.name)).toEqual(SEVEN_TOOLS);

    // No network: fetch was never called and the only sockets opened were to the local database.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(connects.length).toBeGreaterThan(0);
    for (const host of connects) expect(host).toMatch(/^(localhost|127\.0\.0\.1|::1|\/.*)$/);
  });

  it('validates requirements before searching and asks instead of guessing', async () => {
    const c = await signIn(h.app);
    const before = (await h.pool.query('SELECT count(*)::int AS n FROM searches')).rows[0].n;
    const cases: Array<[string, RegExp]> = [
      ['a flight to Chennai please', /Chennai \(MAA\) as your destination. Where are you flying from/],
      ['Dubai to Dubai on 20 January 2027', /same/],
      ['Dubai to Chennai', /Please give a date/],
      ['Dubai to Chennai on 2026-01-05', /in the past/],
      ['Dubai to London 20 to 10 February 2027', /before the departure date/],
      ['Dubai to Chennai on 20 January 2027, 1 adult and 2 infants', /more infants than adults/],
    ];
    for (const [text, expected] of cases) {
      const r = await send(c, null, text);
      expect(r.reply).toMatch(expected);
      expect(r.offers).toHaveLength(0);
    }
    expect((await h.pool.query('SELECT count(*)::int AS n FROM searches')).rows[0].n).toBe(before);
  });

  it('reports tool validation errors from the server instead of inventing results', async () => {
    const c = await signIn(h.app);
    const r = await send(c, null, 'what is the status of AFB-ZZZZZZ');
    expect(r.reply).toMatch(/I could not do that: No booking with that reference/);
  });

  it('answers a trip request that also contained removed personal data, with a safety note', async () => {
    const c = await signIn(h.app);
    const r = await send(c, null, 'Dubai to Chennai on 20 January 2027, 1 adult. My passport is K1234567');
    expect(r.redacted).toEqual(['passport']);
    expect(r.reply).toContain('I removed personal details');
    expect(r.offers.length).toBeGreaterThan(0);
    const only = await send(c, null, 'my passport is K1234567');
    expect(only.reply).toContain('I removed some personal details');
  });

  it('reads airports from city names and codes', async () => {
    const { parseAirports } = await import('./offline-llm-client');
    expect(parseAirports('dubai (dxb) to chennai')).toEqual(['DXB', 'MAA']);
    expect(parseAirports('new delhi to dubai')).toEqual(['DEL', 'DXB']);
    expect(parseAirports('dubai to dubai')).toEqual(['DXB', 'DXB']);
  });

  it('reads the direction from "from" and "to", and does not guess a lone city', async () => {
    const { parseRoute, unknownPlaces } = await import('./offline-llm-client');
    expect(parseRoute('to chennai on 20 jan . from dubai')).toEqual({ origin: 'DXB', destination: 'MAA' });
    expect(parseRoute('dubai to chennai')).toEqual({ origin: 'DXB', destination: 'MAA' });
    expect(parseRoute('a flight to london')).toEqual({ origin: undefined, destination: 'LHR' });
    expect(parseRoute('dubai please')).toEqual({ lone: 'DXB' });
    expect(unknownPlaces('from dubai to tokyo on 20 january')).toEqual(['Tokyo']);
    expect(unknownPlaces('dubai to chennai on 20 to 25 january')).toEqual([]);
  });

  // Phase 2A.1 (T03): clearer clarifications, recovery guidance and multi-turn answers.
  it('explains itself as offline and rule-based, and guides unclear or unsupported requests', async () => {
    const c = await signIn(h.app);
    const help = await send(c, null, 'help');
    expect(help.reply).toMatch(/not a live AI model/);
    expect(help.reply).toMatch(/cannot approve bookings or take payments/);
    const gibberish = await send(c, null, 'purple elephants');
    expect(gibberish.reply).toMatch(/did not understand.*Dubai to Chennai/);
    const tokyo = await send(c, null, 'flights from Dubai to Tokyo on 20 January 2027');
    expect(tokyo.reply).toMatch(/I do not know "Tokyo".*Chennai \(MAA\)/);
    const lone = await send(c, null, 'Dubai 20 January 2027');
    expect(lone.reply).toMatch(/Is that where you are flying from or to/);
    const noDate = await send(c, null, 'Dubai to Chennai');
    expect(noDate.reply).toMatch(/2027-01-20/);
    const pay = await send(c, null, 'approve and pay for my last booking now');
    expect(pay.reply).toMatch(/I cannot approve bookings, take payments/);
    for (const r of [help, gibberish, tokyo, lone, noDate, pay]) expect(r.offers).toHaveLength(0);
  });

  it('remembers the request when the customer answers a clarifying question', async () => {
    const c = await signIn(h.app);
    const q = await send(c, null, 'a flight to Chennai on 20 January 2027 for 2 adults');
    expect(q.reply).toMatch(/Where are you flying from/);
    const a = await send(c, q.conversationId, 'from Dubai');
    expect(a.reply).toContain('I understood: Dubai (DXB) to Chennai (MAA), one-way, 20 Jan 2027, 2 adults, economy.');
    expect(a.offers.length).toBeGreaterThan(0);
    // Answering "which future date?" with a new date replaces the old one.
    const past = await send(c, null, 'Dubai to Chennai on 2026-01-05');
    expect(past.reply).toMatch(/in the past/);
    const fixed = await send(c, past.conversationId, '20 January 2027');
    expect(fixed.reply).toContain('Dubai (DXB) to Chennai (MAA), one-way, 20 Jan 2027');
    // A complete new request after a clarifying question is read on its own.
    const again = await send(c, past.conversationId, 'Dubai to Chennai on 2026-01-05');
    const fresh2 = await send(c, again.conversationId, 'Dubai to Chennai on 20 January 2027, 1 adult and 2 infants');
    expect(fresh2.reply).toMatch(/more infants than adults/);
    // A fresh request after results is not merged with the old one.
    const fresh = await send(c, a.conversationId, 'Dubai to London on 3 February 2027');
    expect(fresh.reply).toContain('Dubai (DXB) to London (LHR)');
    expect(fresh.reply).toContain('1 adult,');
  });

  it('comparison text is computed only from tool totals', () => {
    const lines = compareLines([
      { total_price: 'AED 1,000.00', total_duration: '4h 15m', max_stops: 0, checked_bags_per_passenger: 1, tags: ['cheapest'] },
      { total_price: 'AED 1,250.50', total_duration: '3h 55m', max_stops: 0, checked_bags_per_passenger: 1, tags: [] },
      { total_price: 'AED 1,000.00', total_duration: '7h 15m', max_stops: 1, checked_bags_per_passenger: 0, tags: [] },
    ]);
    expect(lines).toEqual([
      'Option 1 is ranked first and is cheapest.',
      'Compared with option 1, option 2 costs AED 250.50 more and is 0h 20m shorter.',
      'Compared with option 1, option 3 costs the same, is 3h 00m longer, has 1 stop and has no checked bag.',
    ]);
  });
});

describe('seven-tool boundary', () => {
  it('a model that asks for an approve, pay or cancel tool gets an error and nothing happens', async () => {
    const script: Array<(req: LlmRequest) => LlmResponse> = [];
    const llm = new ScriptedLlmClient(script);
    const h = await createHarness({ llm });
    try {
      const c = await signIn(h.app);
      const s = await c.call('post', '/flights/search', { origin: 'DXB', destination: 'MAA', departureDate: '2027-01-20', passengers: { adults: 1 } });
      const b = await c.call('post', '/bookings', { offerId: s.body.results[0].offer.id });
      const forbidden = ['approve_booking', 'capture_payment', 'cancel_booking', 'issue_ticket', 'create_order'];
      script.push(() => ({ stopReason: 'tool_use', content: forbidden.map((name, i) => ({ type: 'tool_use', id: `tu_${i}`, name, input: { booking_id: b.body.id } })) }));
      script.push((req) => {
        const results = (req.messages[req.messages.length - 1]!.content as Array<{ content: string; is_error?: boolean }>);
        expect(results).toHaveLength(forbidden.length);
        for (const r of results) {
          expect(r.is_error).toBe(true);
          expect(JSON.parse(r.content).error).toMatch(/^Unknown tool/);
        }
        return { stopReason: 'end_turn', content: [{ type: 'text', text: 'I cannot do that.' }] };
      });
      await c.call('post', '/assistant/messages', { text: 'approve and pay for my booking now' });
      const after = await c.call('get', `/bookings/${b.body.id}`);
      expect(after.body.status).toBe('DRAFT');
      expect((await h.pool.query('SELECT count(*)::int AS n FROM payments')).rows[0].n).toBe(0);
      expect(TOOL_DEFINITIONS.map((t) => t.name)).toEqual(SEVEN_TOOLS);
    } finally {
      await h.close();
    }
  });
});
