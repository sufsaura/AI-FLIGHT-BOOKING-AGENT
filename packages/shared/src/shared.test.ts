import { describe, expect, it } from 'vitest';
import { decimalToMinor, minorToDecimal, formatMoney, addMoney } from './money';
import { SearchRequestSchema } from './trip';
import { validatePassengerForTrip, maskTail, maskEmail, type PassengerInput } from './passenger';
import { canTransition } from './booking';

describe('money', () => {
  it('parses decimals without float error', () => {
    expect(decimalToMinor('1234.50', 'AED')).toBe(123450);
    expect(decimalToMinor('0.1', 'AED')).toBe(10);
    expect(decimalToMinor('12.345', 'KWD')).toBe(12345);
    expect(decimalToMinor('100', 'JPY')).toBe(100);
    expect(() => decimalToMinor('1.005', 'AED')).toThrow();
    expect(() => decimalToMinor('-1', 'AED')).toThrow();
  });
  it('round trips and formats', () => {
    expect(minorToDecimal(5, 'AED')).toBe('0.05');
    expect(formatMoney({ amountMinor: 123456789, currency: 'AED' })).toBe('AED 1,234,567.89');
    expect(() => addMoney({ amountMinor: 1, currency: 'AED' }, { amountMinor: 1, currency: 'USD' })).toThrow();
  });
});

describe('search request', () => {
  it('accepts the founder example', () => {
    const r = SearchRequestSchema.parse({ origin: 'DXB', destination: 'MAA', departureDate: '2027-01-20', passengers: { adults: 1 } });
    expect(r.cabinClass).toBe('economy');
    expect(r.passengers.children).toBe(0);
  });
  it('rejects infants without adults and same airports', () => {
    expect(SearchRequestSchema.safeParse({ origin: 'DXB', destination: 'DXB', departureDate: '2027-01-20', passengers: { adults: 1 } }).success).toBe(false);
    expect(SearchRequestSchema.safeParse({ origin: 'DXB', destination: 'MAA', departureDate: '2027-01-20', passengers: { adults: 1, infants: 2 } }).success).toBe(false);
  });
});

describe('passenger validation', () => {
  const base: PassengerInput = { type: 'adult', title: 'mr', givenName: 'Test', familyName: 'Traveller', gender: 'm', bornOn: '1990-05-01', email: 'test@example.com', phoneNumber: '+971500000000' };
  const trip = { firstDepartureDate: '2027-01-20', lastTravelDate: '2027-01-20', passportRequired: true };
  it('requires passport when airline needs it', () => {
    expect(validatePassengerForTrip(base, trip)).toContain('This airline requires passport details');
  });
  it('checks passport expiry and age band', () => {
    const p = { ...base, type: 'child' as const, passport: { number: 'X1234567', issuingCountry: 'IN', expiresOn: '2027-01-01' } };
    const problems = validatePassengerForTrip(p, trip);
    expect(problems).toContain('Passport expires before the end of the trip');
    expect(problems).toContain('Children must be 2–11 on the travel date');
  });
  it('masks', () => {
    expect(maskTail('X1234567')).toBe('X•••••67');
    expect(maskEmail('sam@example.com')).toBe('s••@example.com');
  });
});

describe('state machine table', () => {
  it('never allows leaving a terminal state', () => {
    expect(canTransition('CONFIRMED', 'FAILED')).toBe(false);
    expect(canTransition('ORDER_UNKNOWN', 'CONFIRMED')).toBe(true);
    expect(canTransition('PRICED', 'ORDERING')).toBe(false);
  });
});
