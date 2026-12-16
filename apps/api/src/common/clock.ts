import { randomBytes } from 'node:crypto';

/** Injectable clock so time-dependent rules (quote expiry, token expiry, retention) are testable. */
export interface Clock {
  now(): Date;
}
export const CLOCK = Symbol('CLOCK');
export const systemClock: Clock = { now: () => new Date() };

const REF_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0/O/1/I confusion

/** Customer-facing booking reference, e.g. AFB-7KQ2M9. */
export function newBookingReference(): string {
  const bytes = randomBytes(6);
  let s = '';
  for (const b of bytes) s += REF_ALPHABET[b % REF_ALPHABET.length];
  return `AFB-${s}`;
}

export function addSeconds(d: Date, seconds: number): Date {
  return new Date(d.getTime() + seconds * 1000);
}
