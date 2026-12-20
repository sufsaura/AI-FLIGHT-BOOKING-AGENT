import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness, idemKey, readyToPay, signIn, TEST_PASSENGER, SEARCH } from '../test/harness';
import { BookingsService } from './bookings.service';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => h.close());
beforeEach(() => h.provider.clearScenarios());

const approve = (c: Awaited<ReturnType<typeof signIn>>, bookingId: string, token: string, card = 'sim_card_ok', key = idemKey()) =>
  c.call('post', `/bookings/${bookingId}/approve`, { approvalToken: token, paymentMethodToken: card }, { 'idempotency-key': key });

describe('happy path', () => {
  it('books, captures, tickets and emails only after provider confirmation', async () => {
    const c = await signIn(h.app);
    const { bookingId, token, quote } = await readyToPay(c);
    expect(quote.booking.status).toBe('PRICED');
    expect(quote.booking.price.total.amountMinor).toBe(quote.booking.offer.totalAmount.amountMinor);
    const r = await approve(c, bookingId, token);
    expect(r.status).toBe(200);
    expect(r.body.outcome).toBe('confirmed');
    expect(r.body.booking.status).toBe('CONFIRMED');
    expect(r.body.booking.tickets).toHaveLength(1);
    expect(r.body.booking.airlineReference).toBeTruthy();
    expect(r.body.booking.payment.status).toBe('CAPTURED');
    expect(r.body.booking.timeline.map((e: { status: string }) => e.status)).toEqual(['DRAFT', 'DRAFT', 'PRICED', 'APPROVED', 'PAYMENT_AUTHORIZED', 'ORDERING', 'CONFIRMED']);
    const outbox = await h.pool.query(`SELECT kind FROM outbox WHERE booking_id = $1`, [bookingId]);
    expect(outbox.rows.map((x) => x.kind)).toEqual(['booking_confirmed']);
  });
});

describe('approval token rules', () => {
  it('refuses to pay without a valid token', async () => {
    const c = await signIn(h.app);
    const { bookingId } = await readyToPay(c);
    const r = await approve(c, bookingId, 'apv_forged_token_value_1234567890');
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('APPROVAL_INVALID');
    const pay = await h.pool.query('SELECT count(*)::int AS n FROM payments WHERE booking_id = $1', [bookingId]);
    expect(pay.rows[0].n).toBe(0);
  });

  it('replays the same response for a double click with the same idempotency key', async () => {
    const c = await signIn(h.app);
    const { bookingId, token } = await readyToPay(c);
    const key = idemKey();
    const [a, b] = await Promise.all([approve(c, bookingId, token, 'sim_card_ok', key), approve(c, bookingId, token, 'sim_card_ok', key)]);
    const statuses = [a.status, b.status].sort();
    // One request processes; the concurrent duplicate is told it is in progress (or gets the replay).
    expect(statuses[0]).toBe(200);
    expect([200, 409]).toContain(statuses[1]);
    const again = await approve(c, bookingId, token, 'sim_card_ok', key);
    expect(again.status).toBe(200);
    expect(again.body.booking.status).toBe('CONFIRMED');
    const pay = await h.pool.query('SELECT count(*)::int AS n FROM payments WHERE booking_id = $1', [bookingId]);
    expect(pay.rows[0].n).toBe(1);
  });

  it('a token cannot be used twice, even with a new request key', async () => {
    const c = await signIn(h.app);
    const { bookingId, token } = await readyToPay(c);
    expect((await approve(c, bookingId, token)).status).toBe(200);
    const second = await approve(c, bookingId, token);
    expect(second.status).toBe(409);
  });

  it('editing passengers after the summary invalidates the approval', async () => {
    const c = await signIn(h.app);
    const { bookingId, token } = await readyToPay(c);
    await c.call('put', `/bookings/${bookingId}/passengers`, { passengers: [{ ...TEST_PASSENGER, givenName: 'Other' }] });
    const r = await approve(c, bookingId, token);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('NOT_READY_FOR_APPROVAL');
  });

  it('an expired token is refused', async () => {
    const c = await signIn(h.app);
    const { bookingId, token } = await readyToPay(c);
    h.clock.advance(11 * 60);
    try {
      const r = await approve(c, bookingId, token);
      expect(r.status).toBe(409);
      expect(['APPROVAL_EXPIRED', 'QUOTE_EXPIRED']).toContain(r.body.code);
    } finally {
      h.clock.advance(-11 * 60);
    }
  });

  it('another customer cannot see or approve the booking', async () => {
    const owner = await signIn(h.app);
    const other = await signIn(h.app);
    const { bookingId, token } = await readyToPay(owner);
    expect((await other.call('get', `/bookings/${bookingId}`)).status).toBe(403);
    expect((await approve(other, bookingId, token)).status).toBe(403);
  });
});

describe('failure matrix', () => {
  it('price change before payment: nothing charged, customer must re-approve', async () => {
    const c = await signIn(h.app);
    const { bookingId, token, providerOfferId } = await readyToPay(c);
    h.provider.setScenario(providerOfferId, 'price_increase_on_reprice');
    const r = await approve(c, bookingId, token);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('PRICE_CHANGED');
    expect(r.body.details.to.amountMinor - r.body.details.from.amountMinor).toBe(12300);
    const q = await c.call('post', `/bookings/${bookingId}/quote`);
    expect(q.body.booking.price.total.amountMinor).toBe(r.body.details.to.amountMinor);
    const ok = await approve(c, bookingId, q.body.approvalToken);
    expect(ok.body.booking.status).toBe('CONFIRMED');
    expect(ok.body.booking.payment.amount.amountMinor).toBe(r.body.details.to.amountMinor);
  });

  it('price change is shown at the summary step', async () => {
    const c = await signIn(h.app);
    const s = await c.call('post', '/flights/search', SEARCH);
    const offer = s.body.results[1].offer;
    const b = await c.call('post', '/bookings', { offerId: offer.id });
    await c.call('put', `/bookings/${b.body.id}/passengers`, { passengers: [TEST_PASSENGER] });
    h.provider.setScenario(offer.providerOfferId, 'price_increase_on_reprice');
    const q = await c.call('post', `/bookings/${b.body.id}/quote`);
    expect(q.body.priceChanged.to.amountMinor - q.body.priceChanged.from.amountMinor).toBe(12300);
  });

  it('offer gone at approval: expired, nothing charged', async () => {
    const c = await signIn(h.app);
    const { bookingId, token, providerOfferId } = await readyToPay(c);
    h.provider.setScenario(providerOfferId, 'unavailable_on_reprice');
    const r = await approve(c, bookingId, token);
    expect(r.status).toBe(410);
    expect((await c.call('get', `/bookings/${bookingId}`)).body.status).toBe('EXPIRED');
    const pay = await h.pool.query('SELECT count(*)::int AS n FROM payments WHERE booking_id = $1', [bookingId]);
    expect(pay.rows[0].n).toBe(0);
  });

  it('card declined: back to summary, no order, can retry with another card', async () => {
    const c = await signIn(h.app);
    const { bookingId, token } = await readyToPay(c);
    const r = await approve(c, bookingId, token, 'sim_card_declined');
    expect(r.body.outcome).toBe('payment_declined');
    expect(r.body.booking.status).toBe('PRICED');
    expect(r.body.booking.airlineReference).toBeNull();
    const q = await c.call('post', `/bookings/${bookingId}/quote`);
    const ok = await approve(c, bookingId, q.body.approvalToken, 'sim_card_ok');
    expect(ok.body.booking.status).toBe('CONFIRMED');
  });

  it('gateway timeout on authorise is resolved by lookup, never a blind retry', async () => {
    const c = await signIn(h.app);
    const { bookingId, token } = await readyToPay(c);
    const r = await approve(c, bookingId, token, 'sim_card_auth_timeout');
    expect(r.body.booking.status).toBe('CONFIRMED');
    const pay = await h.pool.query('SELECT count(*)::int AS n FROM payments WHERE booking_id = $1', [bookingId]);
    expect(pay.rows[0].n).toBe(1);
  });

  it('airline rejects the order: authorisation voided, FAILED, failure email', async () => {
    const c = await signIn(h.app);
    const { bookingId, token, providerOfferId } = await readyToPay(c);
    h.provider.setScenario(providerOfferId, 'order_rejected');
    const r = await approve(c, bookingId, token);
    expect(r.body.outcome).toBe('failed');
    expect(r.body.booking.status).toBe('FAILED');
    expect(r.body.booking.payment.status).toBe('VOIDED');
    const outbox = await h.pool.query(`SELECT kind FROM outbox WHERE booking_id = $1`, [bookingId]);
    expect(outbox.rows.map((x) => x.kind)).toEqual(['booking_failed']);
  });

  it('capture fails after the airline order exists: held, customer told not to rebook, support alerted, never shown as booked', async () => {
    const c = await signIn(h.app);
    const { bookingId, token } = await readyToPay(c);
    const r = await approve(c, bookingId, token, 'sim_card_capture_fails');
    expect(r.status).toBe(200);
    expect(r.body.outcome).toBe('payment_pending');
    expect(r.body.message).toMatch(/Do not book again/);
    expect(r.body.booking.status).toBe('PAYMENT_CAPTURE_PENDING');
    expect(r.body.booking.statusLabel).not.toMatch(/booking completed|confirmed|payment successful/i);
    expect(r.body.booking.tickets).toEqual([]);
    expect(r.body.booking.payment.status).toBe('AUTHORIZED');
    const kinds = async () => (await h.pool.query('SELECT kind FROM outbox WHERE booking_id = $1 ORDER BY created_at', [bookingId])).rows.map((x) => x.kind);
    expect(await kinds()).toEqual(['booking_on_hold', 'support_alert']);

    // Automatic retries on the schedule (120s, 10m, 30m, 2h, 6h), then a human takes over.
    const svc = h.app.get(BookingsService);
    expect(await svc.reconcile(bookingId)).toBe('PAYMENT_CAPTURE_PENDING'); // not due yet
    let advanced = 0;
    try {
      for (const d of [121, 600, 1800, 7200, 21600]) {
        h.clock.advance(d);
        advanced += d;
        await svc.reconcile(bookingId);
      }
    } finally {
      h.clock.advance(-advanced);
    }
    const b = await c.call('get', `/bookings/${bookingId}`);
    expect(b.body.status).toBe('MANUAL_REVIEW');
    expect(b.body.tickets).toEqual([]);
    expect(await kinds()).toEqual(['booking_on_hold', 'support_alert', 'booking_payment_not_completed', 'support_alert']);
    // Decision A: the airline order is kept (not cancelled) and the customer is told payment has not completed.
    expect(b.body.airlineReference).toBeNull(); // not shown to the customer while unpaid
    expect(b.body.failureReason).toMatch(/Payment has not completed/);
    const order = await h.provider.getOrder((await h.pool.query('SELECT provider_order_id FROM bookings WHERE id = $1', [bookingId])).rows[0].provider_order_id);
    expect(order).not.toBeNull();
    const alert = await h.pool.query(`SELECT body FROM outbox WHERE booking_id = $1 AND kind = 'support_alert' ORDER BY created_at DESC LIMIT 1`, [bookingId]);
    expect(alert.rows[0].body).toMatch(/has NOT been cancelled/);
    const pay = await h.pool.query('SELECT status, capture_attempts FROM payments WHERE booking_id = $1', [bookingId]);
    expect(pay.rows).toEqual([{ status: 'AUTHORIZED', capture_attempts: 6 }]); // one payment, never voided automatically
    const orders = await h.pool.query(`SELECT count(*)::int AS n FROM booking_events WHERE booking_id = $1 AND reason = 'order_requested'`, [bookingId]);
    expect(orders.rows[0].n).toBe(1); // no duplicate airline booking

    // Phase 2A.1 correction: a sandbox booking is never described as a real airline reservation or ticket.
    expect(b.body.testMode).toBe(true);
    const REAL_CLAIM = /held with the airline|reservation is still held|your reservation|ticketed|e-ticket/i;
    const texts = [r.body.message, r.body.booking.statusLabel, b.body.statusLabel, b.body.failureReason];
    const mail = await h.pool.query('SELECT subject, body FROM outbox WHERE booking_id = $1', [bookingId]);
    for (const row of mail.rows) texts.push(row.subject, row.body);
    for (const t of texts) expect(t).not.toMatch(REAL_CLAIM);
    expect(b.body.failureReason).toMatch(/held only in the sandbox\. No real airline reservation has been made, no real ticket has been issued and no money has been charged/);
    const customerMail = mail.rows.filter((x) => !String(x.subject).startsWith('[Support]'));
    for (const row of customerMail) expect(row.body).toMatch(/No real airline reservation has been made/);
    for (const row of mail.rows.filter((x) => String(x.subject).startsWith('[Support]'))) expect(row.body).toMatch(/^SANDBOX TEST BOOKING .*No real airline reservation exists/);
  });

  it('capture recovers on an automatic retry: completed, confirmation sent once', async () => {
    const c = await signIn(h.app);
    const { bookingId, token } = await readyToPay(c);
    const r = await approve(c, bookingId, token, 'sim_card_capture_recovers');
    expect(r.body.booking.status).toBe('PAYMENT_CAPTURE_PENDING');
    const svc = h.app.get(BookingsService);
    h.clock.advance(121);
    try {
      expect(await svc.reconcile(bookingId)).toBe('CONFIRMED');
    } finally {
      h.clock.advance(-121);
    }
    const b = await c.call('get', `/bookings/${bookingId}`);
    expect(b.body.payment.status).toBe('CAPTURED');
    expect(b.body.tickets).toHaveLength(1);
    const kinds = (await h.pool.query('SELECT kind FROM outbox WHERE booking_id = $1 ORDER BY created_at', [bookingId])).rows.map((x) => x.kind);
    expect(kinds).toEqual(['booking_on_hold', 'support_alert', 'booking_confirmed']);
  });

  it('a declined card is a processed request: HTTP 200 with outcome payment_declined', async () => {
    const c = await signIn(h.app);
    const { bookingId, token } = await readyToPay(c);
    const r = await approve(c, bookingId, token, 'sim_card_declined');
    expect(r.status).toBe(200);
    expect(r.body.outcome).toBe('payment_declined');
  });
});

describe('reconciliation', () => {
  const svc = () => h.app.get(BookingsService);

  it('order created but response lost → found by reconciliation → CONFIRMED', async () => {
    const c = await signIn(h.app);
    const { bookingId, token, providerOfferId } = await readyToPay(c);
    h.provider.setScenario(providerOfferId, 'order_timeout_created');
    const r = await approve(c, bookingId, token);
    expect(r.body.outcome).toBe('checking');
    expect(r.body.booking.status).toBe('ORDER_UNKNOWN');
    expect(r.body.booking.statusLabel).toMatch(/do not book again/);
    expect(await svc().reconcile(bookingId)).toBe('CONFIRMED');
  });

  it('no order after the window → authorisation released → FAILED', async () => {
    const c = await signIn(h.app);
    const { bookingId, token, providerOfferId } = await readyToPay(c);
    h.provider.setScenario(providerOfferId, 'order_timeout_not_created');
    await approve(c, bookingId, token);
    expect(await svc().reconcile(bookingId)).toBe('ORDER_UNKNOWN'); // too early to decide
    h.clock.advance(11 * 60);
    try {
      expect(await svc().reconcile(bookingId)).toBe('FAILED');
    } finally {
      h.clock.advance(-11 * 60);
    }
    const b = await c.call('get', `/bookings/${bookingId}`);
    expect(b.body.payment.status).toBe('VOIDED');
  });

  it('a stale ORDERING booking (crash mid-order) is never released before the full 10-minute window', async () => {
    const c = await signIn(h.app);
    const { bookingId, token, providerOfferId } = await readyToPay(c);
    h.provider.setScenario(providerOfferId, 'order_timeout_not_created');
    await approve(c, bookingId, token);
    await h.pool.query(`UPDATE bookings SET status = 'ORDERING' WHERE id = $1`, [bookingId]); // simulate a crash mid-request
    h.clock.advance(3 * 60);
    try {
      expect(await svc().reconcile(bookingId)).toBe('ORDER_UNKNOWN');
      h.clock.advance(11 * 60);
      expect(await svc().reconcile(bookingId)).toBe('FAILED');
    } finally {
      h.clock.advance(-14 * 60);
    }
  });

  it('ticketing delayed → TICKETING_PENDING → CONFIRMED once tickets appear', async () => {
    const c = await signIn(h.app);
    const { bookingId, token, providerOfferId } = await readyToPay(c);
    h.provider.setScenario(providerOfferId, 'ticketing_delayed');
    const r = await approve(c, bookingId, token);
    expect(r.body.booking.status).toBe('TICKETING_PENDING');
    expect(r.body.booking.tickets).toEqual([]);
    expect(await svc().reconcile(bookingId)).toBe('TICKETING_PENDING');
    expect(await svc().reconcile(bookingId)).toBe('CONFIRMED');
  });

  it('reconciliation is idempotent on terminal bookings', async () => {
    const c = await signIn(h.app);
    const { bookingId, token } = await readyToPay(c);
    await approve(c, bookingId, token);
    expect(await svc().reconcile(bookingId)).toBe('CONFIRMED');
    expect(await svc().reconcile(bookingId)).toBe('CONFIRMED');
  });
});

describe('request safety', () => {
  it('requires the CSRF header on writes and a session everywhere', async () => {
    const res = await (await import('supertest')).default(h.app.getHttpServer()).post('/api/flights/search').send(SEARCH);
    expect(res.status).toBe(403);
    const res2 = await (await import('supertest')).default(h.app.getHttpServer()).get('/api/bookings');
    expect(res2.status).toBe(401);
  });

  it('validates passengers against the trip', async () => {
    const c = await signIn(h.app);
    const s = await c.call('post', '/flights/search', SEARCH);
    const b = await c.call('post', '/bookings', { offerId: s.body.results[0].offer.id });
    const r = await c.call('put', `/bookings/${b.body.id}/passengers`, { passengers: [{ ...TEST_PASSENGER, passport: { ...TEST_PASSENGER.passport, expiresOn: '2027-01-01' } }] });
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body.details)).toMatch(/Passport expires/);
  });
});
