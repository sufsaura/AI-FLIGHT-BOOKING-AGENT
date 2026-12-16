import { z } from 'zod';
import { IsoDate, PassengerType } from './trip';

const NameField = z
  .string()
  .trim()
  .min(1)
  .max(40)
  // Airline systems accept Latin letters, spaces, hyphens and apostrophes in names.
  .regex(/^[A-Za-z][A-Za-z' -]*$/, 'Use Latin letters as printed in the passport');

export const PassengerInputSchema = z.object({
  type: PassengerType,
  title: z.enum(['mr', 'ms', 'mrs', 'miss', 'dr']),
  givenName: NameField,
  familyName: NameField,
  gender: z.enum(['m', 'f']),
  bornOn: IsoDate,
  email: z.string().trim().email().max(254),
  phoneNumber: z.string().trim().regex(/^\+[1-9]\d{6,14}$/, 'Use international format, e.g. +971501234567'),
  passport: z
    .object({
      number: z.string().trim().regex(/^[A-Z0-9]{5,20}$/i, 'Passport number: 5–20 letters or digits'),
      issuingCountry: z.string().regex(/^[A-Z]{2}$/),
      expiresOn: IsoDate,
    })
    .optional(),
});
export type PassengerInput = z.infer<typeof PassengerInputSchema>;

/** What the API returns about a passenger: never the plaintext sensitive fields. */
export interface MaskedPassenger {
  id: string;
  type: PassengerType;
  title: string;
  givenName: string; // shown in full: the customer must verify spelling
  familyName: string;
  gender: 'm' | 'f';
  bornOn: string; // shown only to the booking owner, who must verify it
  emailMasked: string;
  phoneMasked: string;
  passportMasked: string | null;
  passportExpiresOn: string | null;
}

export function maskTail(value: string, visible = 2): string {
  if (value.length <= visible) return '•'.repeat(value.length);
  return value[0] + '•'.repeat(Math.max(0, value.length - visible - 1)) + value.slice(-visible);
}

export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}${'•'.repeat(Math.max(1, local.length - 1))}@${domain}`;
}

export function ageOnDate(bornOn: string, onDate: string): number {
  const [by, bm, bd] = bornOn.split('-').map(Number) as [number, number, number];
  const [y, m, d] = onDate.split('-').map(Number) as [number, number, number];
  let age = y - by;
  if (m < bm || (m === bm && d < bd)) age -= 1;
  return age;
}

/** Validate a passenger against the trip: age bands and passport validity. Returns problems, empty if valid. */
export function validatePassengerForTrip(
  p: PassengerInput,
  trip: { firstDepartureDate: string; lastTravelDate: string; passportRequired: boolean },
): string[] {
  const problems: string[] = [];
  const age = ageOnDate(p.bornOn, trip.firstDepartureDate);
  if (age < 0) problems.push('Date of birth is after the travel date');
  if (p.type === 'adult' && age < 12) problems.push('Adults must be 12 or older on the travel date');
  if (p.type === 'child' && (age < 2 || age >= 12)) problems.push('Children must be 2–11 on the travel date');
  if (p.type === 'infant_without_seat' && age >= 2) problems.push('Lap infants must be under 2 on the travel date');
  if (trip.passportRequired && !p.passport) problems.push('This airline requires passport details');
  if (p.passport && p.passport.expiresOn <= trip.lastTravelDate) {
    problems.push('Passport expires before the end of the trip');
  }
  return problems;
}
