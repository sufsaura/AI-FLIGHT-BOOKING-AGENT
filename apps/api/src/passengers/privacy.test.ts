import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness, idemKey, readyToPay, signIn, TEST_PASSENGER } from '../test/harness';
import { LocalAesGcmCipher } from '../crypto/field-cipher';
import { PassengersService } from './passengers.service';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => h.close());

describe('passenger data privacy', () => {
  it('stores no plaintext personal data anywhere in the database', async () => {
    const c = await signIn(h.app, 'privacy.owner@example.com');
    const { bookingId, token } = await readyToPay(c);
    await c.call('post', `/bookings/${bookingId}/approve`, { approvalToken: token, paymentMethodToken: 'sim_card_ok' }, { 'idempotency-key': idemKey() });
    const tables = ['customers', 'passengers', 'bookings', 'booking_events', 'payments', 'audit_log', 'outbox', 'approval_tokens', 'idempotency_keys'];
    const needles = [TEST_PASSENGER.passport.number, TEST_PASSENGER.email, TEST_PASSENGER.phoneNumber, 'privacy.owner@example.com', TEST_PASSENGER.familyName.toUpperCase(), TEST_PASSENGER.bornOn];
    for (const t of tables) {
      const rows = await h.pool.query(`SELECT row_to_json(x)::text AS j FROM ${t} x`);
      for (const r of rows.rows) for (const n of needles) expect(r.j.toUpperCase(), `${t} contains ${n}`).not.toContain(n.toUpperCase());
    }
  });

  it('returns only masked contact and passport data to the owner', async () => {
    const c = await signIn(h.app);
    const { bookingId } = await readyToPay(c);
    const b = await c.call('get', `/bookings/${bookingId}`);
    const p = b.body.passengers[0];
    expect(p.passportMasked).toBe('K•••••21');
    expect(p.emailMasked).toBe('t••••••••••••@example.com');
    expect(JSON.stringify(b.body)).not.toContain(TEST_PASSENGER.passport.number);
    expect(JSON.stringify(b.body)).not.toContain(TEST_PASSENGER.email);
  });

  it('editing after review keeps the stored passport and contact details without sending them to the browser', async () => {
    const c = await signIn(h.app);
    const { bookingId } = await readyToPay(c);
    const before = (await c.call('get', `/bookings/${bookingId}`)).body.passengers[0];
    expect(before.gender).toBe('f');
    const { id, emailMasked, phoneMasked, passportMasked, passportExpiresOn, ...safe } = before;
    const r = await c.call('put', `/bookings/${bookingId}/passengers`, {
      passengers: [{ ...safe, givenName: 'Testina', title: 'ms', existingPassengerId: id, email: '', phoneNumber: '', passport: undefined }],
    });
    expect(r.status).toBe(200);
    const after = r.body.passengers[0];
    expect(after.givenName).toBe('TESTINA');
    expect([after.passportMasked, after.emailMasked, after.phoneMasked]).toEqual([passportMasked, emailMasked, phoneMasked]);
    expect(after.passportExpiresOn).toBe(passportExpiresOn);
    expect(r.body.status).toBe('DRAFT'); // the old approval no longer applies
  });

  it('cannot borrow passport or contact details from another booking', async () => {
    const owner = await signIn(h.app);
    const a = await readyToPay(owner);
    const other = (await owner.call('get', `/bookings/${a.bookingId}`)).body.passengers[0].id;
    const b = await readyToPay(owner);
    const r = await owner.call('put', `/bookings/${b.bookingId}/passengers`, {
      passengers: [{ type: 'adult', title: 'mr', givenName: 'X', familyName: 'Y', gender: 'm', bornOn: '1990-01-01', existingPassengerId: other }],
    });
    expect(r.status).toBe(422);
  });

  it('audits every decryption for order creation', async () => {
    const rows = await h.pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'passenger.decrypt' AND purpose = 'provider_order_creation'`);
    expect(rows.rows[0].n).toBeGreaterThan(0);
  });

  it('purges passenger records after the retention date', async () => {
    const c = await signIn(h.app);
    const { bookingId } = await readyToPay(c);
    const svc = h.app.get(PassengersService);
    const far = new Date(Date.now() + 5 * 365 * 86400 * 1000);
    const removed = await svc.purgeExpired(far);
    expect(removed).toBeGreaterThan(0);
    const left = await h.pool.query('SELECT count(*)::int AS n FROM passengers WHERE booking_id = $1', [bookingId]);
    expect(left.rows[0].n).toBe(0);
  });
});

describe('field cipher', () => {
  const key = Buffer.alloc(32, 1).toString('base64');
  const cipher = new LocalAesGcmCipher(key, 'secret');

  it('round trips and uses a fresh IV each time', () => {
    const a = cipher.encrypt('K7654321', 'row1:passport');
    const b = cipher.encrypt('K7654321', 'row1:passport');
    expect(a).not.toBe(b);
    expect(cipher.decrypt(a, 'row1:passport')).toBe('K7654321');
  });

  it('fails when ciphertext is moved to another row or tampered with', () => {
    const a = cipher.encrypt('K7654321', 'row1:passport');
    expect(() => cipher.decrypt(a, 'row2:passport')).toThrow();
    const parts = a.split('.');
    parts[4] = Buffer.from('tampered').toString('base64url');
    expect(() => cipher.decrypt(parts.join('.'), 'row1:passport')).toThrow();
  });

  it('rejects wrong-size keys', () => {
    expect(() => new LocalAesGcmCipher(Buffer.alloc(16).toString('base64'), 's')).toThrow();
  });
});
