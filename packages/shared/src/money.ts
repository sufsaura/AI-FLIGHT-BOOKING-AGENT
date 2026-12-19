import { z } from 'zod';

/**
 * Money is always an integer number of minor units (e.g. fils for AED) plus an ISO 4217 code.
 * Never use floating point for prices.
 */
export const MoneySchema = z.object({
  amountMinor: z.number().int().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
});
export type Money = z.infer<typeof MoneySchema>;

const MINOR_DIGITS: Record<string, number> = { AED: 2, USD: 2, EUR: 2, GBP: 2, INR: 2, KWD: 3, BHD: 3, OMR: 3, JPY: 0 };

export function minorDigits(currency: string): number {
  return MINOR_DIGITS[currency] ?? 2;
}

/** Parse a provider decimal string like "1234.50" into minor units without float rounding. */
export function decimalToMinor(value: string, currency: string): number {
  const digits = minorDigits(currency);
  if (!/^\d+(\.\d+)?$/.test(value)) throw new Error(`Invalid decimal amount: ${value}`);
  const [whole, frac = ''] = value.split('.');
  if (frac.length > digits && /[1-9]/.test(frac.slice(digits))) {
    throw new Error(`Amount ${value} has more precision than ${currency} allows`);
  }
  const fracPadded = (frac + '0'.repeat(digits)).slice(0, digits);
  return Number(whole) * 10 ** digits + (digits ? Number(fracPadded) : 0);
}

export function minorToDecimal(amountMinor: number, currency: string): string {
  const digits = minorDigits(currency);
  if (digits === 0) return String(amountMinor);
  const s = String(amountMinor).padStart(digits + 1, '0');
  return `${s.slice(0, -digits)}.${s.slice(-digits)}`;
}

export function formatMoney(m: Money): string {
  const [whole, frac] = minorToDecimal(m.amountMinor, m.currency).split('.');
  const grouped = (whole ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${m.currency} ${frac !== undefined ? `${grouped}.${frac}` : grouped}`;
}

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  return { amountMinor: a.amountMinor + b.amountMinor, currency: a.currency };
}

export function sameMoney(a: Money, b: Money): boolean {
  return a.amountMinor === b.amountMinor && a.currency === b.currency;
}
