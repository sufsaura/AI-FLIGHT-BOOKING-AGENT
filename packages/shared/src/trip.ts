import { z } from 'zod';

export const IataCode = z.string().regex(/^[A-Z]{3}$/, 'Must be a 3-letter IATA code');
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD');

export const CabinClass = z.enum(['economy', 'premium_economy', 'business', 'first']);
export type CabinClass = z.infer<typeof CabinClass>;

export const PassengerType = z.enum(['adult', 'child', 'infant_without_seat']);
export type PassengerType = z.infer<typeof PassengerType>;

export const SearchRequestSchema = z
  .object({
    origin: IataCode,
    destination: IataCode,
    departureDate: IsoDate,
    returnDate: IsoDate.optional(),
    passengers: z
      .object({
        adults: z.number().int().min(1).max(9),
        children: z.number().int().min(0).max(8).default(0),
        infants: z.number().int().min(0).max(4).default(0),
      })
      .refine((p) => p.infants <= p.adults, 'Each lap infant needs an accompanying adult')
      .refine((p) => p.adults + p.children <= 9, 'At most 9 seated passengers per booking'),
    cabinClass: CabinClass.default('economy'),
    maxConnections: z.number().int().min(0).max(2).optional(),
  })
  .refine((r) => r.origin !== r.destination, 'Origin and destination must differ')
  .refine((r) => !r.returnDate || r.returnDate >= r.departureDate, 'Return date must be on or after departure');
export type SearchRequest = z.infer<typeof SearchRequestSchema>;

export const ComparePreferencesSchema = z.object({
  sortBy: z.enum(['price', 'duration', 'departure_time', 'best']).default('best'),
  directOnly: z.boolean().default(false),
  requireCheckedBag: z.boolean().default(false),
  maxPriceMinor: z.number().int().positive().optional(),
  preferredAirlines: z.array(z.string().regex(/^[A-Z0-9]{2}$/)).optional(),
});
export type ComparePreferences = z.infer<typeof ComparePreferencesSchema>;
