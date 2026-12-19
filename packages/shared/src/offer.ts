import { z } from 'zod';
import { MoneySchema } from './money';
import { CabinClass, PassengerType } from './trip';

export const ProviderName = z.enum(['mock', 'duffel']);
export type ProviderName = z.infer<typeof ProviderName>;

export const SegmentSchema = z.object({
  marketingCarrier: z.string(), // IATA airline code
  marketingCarrierName: z.string(),
  flightNumber: z.string(),
  origin: z.string(),
  destination: z.string(),
  departingAt: z.string(), // local ISO datetime at origin, no offset
  arrivingAt: z.string(),
  durationMinutes: z.number().int().positive(),
  aircraft: z.string().optional(),
});
export type Segment = z.infer<typeof SegmentSchema>;

export const SliceSchema = z.object({
  origin: z.string(),
  destination: z.string(),
  durationMinutes: z.number().int().positive(),
  segments: z.array(SegmentSchema).min(1),
});
export type Slice = z.infer<typeof SliceSchema>;

export const BaggageSchema = z.object({
  checkedBags: z.number().int().nonnegative(),
  carryOnBags: z.number().int().nonnegative(),
});

export const FareConditionsSchema = z.object({
  refundable: z.boolean(),
  refundPenalty: MoneySchema.nullable(),
  changeable: z.boolean(),
  changePenalty: MoneySchema.nullable(),
  /** Human-readable summary built from provider data; shown verbatim to the customer. */
  summary: z.string(),
});
export type FareConditions = z.infer<typeof FareConditionsSchema>;

export const OfferSchema = z.object({
  /** Our namespaced id: `${provider}:${providerOfferId}` */
  id: z.string(),
  provider: ProviderName,
  providerOfferId: z.string(),
  slices: z.array(SliceSchema).min(1),
  cabinClass: CabinClass,
  fareBrand: z.string().nullable(),
  totalAmount: MoneySchema,
  baseAmount: MoneySchema,
  taxAmount: MoneySchema,
  baggage: BaggageSchema,
  conditions: FareConditionsSchema,
  passengerIdentityDocumentsRequired: z.boolean(),
  expiresAt: z.string(), // ISO datetime UTC
  /** Provider passenger ids needed when creating the order, in request order. */
  providerPassengerIds: z.array(z.string()),
  /** Passenger type for each entry of providerPassengerIds. */
  passengerTypes: z.array(PassengerType),
  testMode: z.boolean(),
});
export type Offer = z.infer<typeof OfferSchema>;

export function offerStops(offer: Offer): number {
  return Math.max(...offer.slices.map((s) => s.segments.length - 1));
}

export function offerAirlines(offer: Offer): string[] {
  return [...new Set(offer.slices.flatMap((s) => s.segments.map((g) => g.marketingCarrierName)))];
}

export function offerDurationMinutes(offer: Offer): number {
  return offer.slices.reduce((t, s) => t + s.durationMinutes, 0);
}
