import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Offer } from '@afb/shared';
import type { Queryable } from '../database/db';

/**
 * Customer approval tokens.
 *
 * - Minted when the customer is shown the final summary; the plaintext secret goes only to the
 *   customer's browser and is submitted by the "Approve and pay" button.
 * - Stored as a SHA-256 hash; single use (atomic consume); short expiry.
 * - Bound to a hash of everything the customer approved. If the offer, price, fee, fare
 *   conditions or any passenger detail changes, the binding no longer matches and the token is
 *   useless.
 * - The AI has no tool that can read or submit a token.
 */
export function bindingHash(input: {
  bookingId: string;
  offer: Offer;
  serviceFeeMinor: number;
  totalMinor: number;
  currency: string;
  passengerFingerprint: string;
}): string {
  const canonical = canonicalJson({
    b: input.bookingId,
    o: input.offer.id,
    t: input.totalMinor,
    c: input.currency,
    f: input.serviceFeeMinor,
    ot: input.offer.totalAmount,
    fc: input.offer.conditions,
    s: input.offer.slices.map((s) => s.segments.map((g) => [g.flightNumber, g.departingAt])),
    p: createHash('sha256').update(input.passengerFingerprint).digest('hex'),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

/** JSON with sorted keys, so the hash is identical after a round trip through PostgreSQL jsonb. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export async function mintApprovalToken(client: Queryable, bookingId: string, binding: string, expiresAt: Date): Promise<string> {
  // A new summary supersedes any earlier, unused token for this booking.
  await client.query('UPDATE approval_tokens SET consumed_at = now() WHERE booking_id = $1 AND consumed_at IS NULL', [bookingId]);
  const secret = `apv_${randomBytes(24).toString('base64url')}`;
  await client.query('INSERT INTO approval_tokens (id, booking_id, token_hash, binding_hash, expires_at) VALUES ($1,$2,$3,$4,$5)', [
    randomUUID(),
    bookingId,
    sha256(secret),
    binding,
    expiresAt,
  ]);
  return secret;
}

export type ConsumeResult = 'ok' | 'invalid' | 'expired' | 'used' | 'binding_mismatch';

/** Consume atomically. Must be called inside the transaction that also moves the booking to APPROVED. */
export async function consumeApprovalToken(client: Queryable, bookingId: string, secret: string, currentBinding: string, now: Date): Promise<ConsumeResult> {
  if (typeof secret !== 'string' || !secret.startsWith('apv_')) return 'invalid';
  const r = await client.query<{ id: string; binding_hash: string; expires_at: Date; consumed_at: Date | null }>(
    'SELECT id, binding_hash, expires_at, consumed_at FROM approval_tokens WHERE token_hash = $1 AND booking_id = $2 FOR UPDATE',
    [sha256(secret), bookingId],
  );
  const row = r.rows[0];
  if (!row) return 'invalid';
  if (row.consumed_at) return 'used';
  if (row.expires_at.getTime() <= now.getTime()) return 'expired';
  const a = Buffer.from(row.binding_hash, 'hex');
  const b = Buffer.from(currentBinding, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return 'binding_mismatch';
  const upd = await client.query('UPDATE approval_tokens SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL', [row.id]);
  return upd.rowCount === 1 ? 'ok' : 'used';
}

export async function revokeApprovalTokens(client: Queryable, bookingId: string): Promise<void> {
  await client.query('UPDATE approval_tokens SET consumed_at = now() WHERE booking_id = $1 AND consumed_at IS NULL', [bookingId]);
}
