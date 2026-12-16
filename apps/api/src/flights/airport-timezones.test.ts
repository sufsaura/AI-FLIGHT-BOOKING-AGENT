import { describe, expect, it } from 'vitest';
import { arrivalLocal, localToUtc } from './airport-timezones';
import { MockFlightProvider } from './mock.provider';

describe('time zones', () => {
  it('DXB 05:00 + 4h15m arrives 10:45 in Chennai (UTC+5:30), not 09:15', () => {
    expect(arrivalLocal('2027-01-20T05:00:00', 'DXB', 'MAA', 255)).toBe('2027-01-20T10:45:00');
  });
  it('westbound: DXB 08:00 + 7h50m lands 11:50 London in winter, 12:50 in summer (DST)', () => {
    expect(arrivalLocal('2027-01-20T08:00:00', 'DXB', 'LHR', 470)).toBe('2027-01-20T11:50:00');
    expect(arrivalLocal('2027-07-20T08:00:00', 'DXB', 'LHR', 470)).toBe('2027-07-20T12:50:00');
  });
  it('crosses midnight into the next day', () => {
    expect(arrivalLocal('2027-01-20T22:30:00', 'DXB', 'SIN', 445)).toBe('2027-01-21T09:55:00');
  });
  it('converts local to UTC', () => {
    expect(localToUtc('2027-01-20T05:00:00', 'Asia/Dubai').toISOString()).toBe('2027-01-20T01:00:00.000Z');
  });
  it('mock itineraries: every segment duration matches its local times once zones are applied', async () => {
    const p = new MockFlightProvider(0);
    const offers = await p.search({ origin: 'DXB', destination: 'MAA', departureDate: '2027-01-20', passengers: { adults: 1, children: 0, infants: 0 }, cabinClass: 'economy' } as never);
    const zone: Record<string, string> = { DXB: 'Asia/Dubai', MAA: 'Asia/Kolkata', MCT: 'Asia/Muscat', BAH: 'Asia/Bahrain', DOH: 'Asia/Qatar' };
    for (const o of offers) for (const s of o.slices) for (const g of s.segments) {
      const mins = (localToUtc(g.arrivingAt, zone[g.destination]!).getTime() - localToUtc(g.departingAt, zone[g.origin]!).getTime()) / 60000;
      expect(mins).toBe(g.durationMinutes);
    }
  });
});
