import { describe, expect, it } from 'vitest';
import { redactObject, redactPersonalData } from './redact';

describe('redactPersonalData', () => {
  it('keeps normal travel requests intact', () => {
    const t = 'I want to travel from Dubai to Chennai on 20 January. One adult, economy, direct flight EK542 with checked baggage, budget AED 1500.';
    expect(redactPersonalData(t)).toEqual({ text: t, redacted: [] });
  });

  it('removes passport numbers, emails, phones, card numbers and dates of birth', () => {
    const r = redactPersonalData('My passport number is K7654321, email me at sam@example.com or +971 50 123 4567. Card 4242 4242 4242 4242. DOB: 12/04/1990');
    expect(r.text).not.toMatch(/K7654321|sam@example|4242 4242|123 4567|12\/04\/1990/);
    expect(new Set(r.redacted)).toEqual(new Set(['passport', 'email', 'phone', 'card', 'date_of_birth']));
  });

  it('does not treat random long numbers as cards unless they pass Luhn', () => {
    expect(redactPersonalData('Booking 1234567890123').redacted).not.toContain('card');
  });

  it('redacts sensitive keys in log objects', () => {
    expect(redactObject({ a: 1, passport: 'X', nested: { email: 'e', ok: true } })).toEqual({ a: 1, passport: '[redacted]', nested: { email: '[redacted]', ok: true } });
  });
});
