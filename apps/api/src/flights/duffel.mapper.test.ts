import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/duffel-offer.json';
import { OfferSchema } from '@afb/shared';
import { duffelPassengerType, isoDurationToMinutes, mapDuffelOffer } from './duffel.provider';

describe('Duffel offer mapping', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const offer = mapDuffelOffer(fixture as any, 'economy');

  it('produces a valid provider-independent Offer', () => {
    expect(() => OfferSchema.parse(offer)).not.toThrow();
    expect(offer.id).toBe('duffel:off_0000AbCdEfTestFixture');
  });

  it('converts money to exact minor units', () => {
    expect(offer.totalAmount).toEqual({ amountMinor: 183450, currency: 'AED' });
    expect(offer.taxAmount.amountMinor).toBe(33450);
    expect(offer.conditions.changePenalty).toEqual({ amountMinor: 20000, currency: 'AED' });
  });

  it('maps segments, durations and the guaranteed baggage allowance', () => {
    expect(offer.slices[0]!.durationMinutes).toBe(445);
    expect(offer.slices[0]!.segments.map((s) => s.flightNumber)).toEqual(['ZZ101', 'ZZ202']);
    expect(offer.slices[0]!.segments[1]!.durationMinutes).toBe(115); // computed when Duffel omits it
    expect(offer.baggage).toEqual({ checkedBags: 0, carryOnBags: 1 }); // minimum across segments
    expect(offer.conditions.refundable).toBe(false);
    expect(offer.conditions.summary).toContain('Refund: not allowed');
  });

  it('maps passenger types from type or age', () => {
    expect(offer.passengerTypes).toEqual(['adult', 'child', 'infant_without_seat']);
    expect(duffelPassengerType({ type: 'child' })).toBe('child');
    expect(duffelPassengerType({ age: 12 })).toBe('adult');
  });

  it('parses ISO 8601 durations', () => {
    expect(isoDurationToMinutes('P1DT2H5M', 0)).toBe(1565);
    expect(isoDurationToMinutes('garbage', 7)).toBe(7);
  });
});
