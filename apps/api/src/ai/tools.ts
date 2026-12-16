import { formatMoney, type Offer, offerAirlines, offerDurationMinutes, offerStops } from '@afb/shared';
import { z } from 'zod';
import type { ToolDefinition } from './llm-client';

/**
 * The assistant's complete tool set. None of these can charge money or create an order:
 * the most a tool can do is create a DRAFT booking and hand the customer to the secure form.
 */
export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'search_flights',
    description: 'Search live sandbox inventory. Returns a searchId and the best-ranked offers with exact prices. Call again if the customer changes dates, airports, passengers or cabin.',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        origin: { type: 'string', description: 'IATA airport code, e.g. DXB' },
        destination: { type: 'string', description: 'IATA airport code, e.g. MAA' },
        departure_date: { type: 'string', description: 'YYYY-MM-DD' },
        return_date: { type: 'string', description: 'YYYY-MM-DD, omit for one-way' },
        adults: { type: 'integer', minimum: 1, maximum: 9 },
        children: { type: 'integer', minimum: 0, maximum: 8, description: 'Aged 2-11' },
        infants: { type: 'integer', minimum: 0, maximum: 4, description: 'Under 2, on lap' },
        cabin_class: { type: 'string', enum: ['economy', 'premium_economy', 'business', 'first'] },
        max_connections: { type: 'integer', minimum: 0, maximum: 2, description: '0 for direct only' },
      },
      required: ['origin', 'destination', 'departure_date', 'adults', 'cabin_class'],
    },
  },
  {
    name: 'compare_offers',
    description: 'Filter and rank the offers from a search by the customer\'s preferences. Use this instead of comparing prices yourself.',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        search_id: { type: 'string' },
        sort_by: { type: 'string', enum: ['best', 'price', 'duration', 'departure_time'] },
        direct_only: { type: 'boolean' },
        require_checked_bag: { type: 'boolean' },
        max_total_price: { type: 'number', description: 'Maximum total for all passengers, in the offer currency (e.g. 2500 for AED 2,500)' },
        preferred_airlines: { type: 'array', items: { type: 'string' }, description: 'Two-character airline codes' },
      },
      required: ['search_id'],
    },
  },
  {
    name: 'get_offer_details',
    description: 'Full details for one offer: every flight segment, baggage, fare brand and fare conditions (refund and change rules).',
    input_schema: { type: 'object', additionalProperties: false, properties: { offer_id: { type: 'string' } }, required: ['offer_id'] },
  },
  {
    name: 'revalidate_offer',
    description: 'Check with the airline whether an offer is still available and its current price.',
    input_schema: { type: 'object', additionalProperties: false, properties: { offer_id: { type: 'string' } }, required: ['offer_id'] },
  },
  {
    name: 'start_booking',
    description: 'The customer has chosen this offer. Creates a draft booking and opens the secure passenger form. Does not charge or book anything.',
    input_schema: { type: 'object', additionalProperties: false, properties: { offer_id: { type: 'string' } }, required: ['offer_id'] },
  },
  {
    name: 'get_booking_status',
    description: 'Current status of one of the customer\'s bookings, by our booking reference (AFB-XXXXXX).',
    input_schema: { type: 'object', additionalProperties: false, properties: { booking_reference: { type: 'string' } }, required: ['booking_reference'] },
  },
  {
    name: 'list_my_bookings',
    description: 'The customer\'s recent bookings with status.',
    input_schema: { type: 'object', additionalProperties: false, properties: {} },
  },
];

export const SearchToolInput = z.object({
  origin: z.string().trim().toUpperCase(),
  destination: z.string().trim().toUpperCase(),
  departure_date: z.string(),
  return_date: z.string().optional(),
  adults: z.number().int(),
  children: z.number().int().optional(),
  infants: z.number().int().optional(),
  cabin_class: z.enum(['economy', 'premium_economy', 'business', 'first']),
  max_connections: z.number().int().optional(),
});

export const CompareToolInput = z.object({
  search_id: z.string().uuid(),
  sort_by: z.enum(['best', 'price', 'duration', 'departure_time']).optional(),
  direct_only: z.boolean().optional(),
  require_checked_bag: z.boolean().optional(),
  max_total_price: z.number().positive().optional(),
  preferred_airlines: z.array(z.string()).optional(),
});

export const OfferIdInput = z.object({ offer_id: z.string().min(3).max(200) });
export const BookingRefInput = z.object({ booking_reference: z.string().trim().toUpperCase() });

function hhmm(iso: string) {
  return iso.slice(11, 16);
}

function duration(min: number) {
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
}

/** Compact, model-friendly summary of an offer. All numbers come straight from the stored offer. */
export function summariseOffer(offer: Offer, extra: Record<string, unknown> = {}) {
  return {
    offer_id: offer.id,
    airlines: offerAirlines(offer),
    total_price: formatMoney(offer.totalAmount),
    slices: offer.slices.map((s) => ({
      route: `${s.origin}-${s.destination}`,
      date: s.segments[0]!.departingAt.slice(0, 10),
      departs: hhmm(s.segments[0]!.departingAt),
      arrives: hhmm(s.segments[s.segments.length - 1]!.arrivingAt),
      arrives_next_day: s.segments[s.segments.length - 1]!.arrivingAt.slice(0, 10) !== s.segments[0]!.departingAt.slice(0, 10),
      stops: s.segments.length - 1,
      via: s.segments.slice(0, -1).map((g) => g.destination),
      duration: duration(s.durationMinutes),
      flights: s.segments.map((g) => g.flightNumber),
    })),
    total_duration: duration(offerDurationMinutes(offer)),
    max_stops: offerStops(offer),
    checked_bags_per_passenger: offer.baggage.checkedBags,
    cabin_bags_per_passenger: offer.baggage.carryOnBags,
    fare_brand: offer.fareBrand,
    refundable: offer.conditions.refundable,
    ...extra,
  };
}

export function detailOffer(offer: Offer) {
  return {
    ...summariseOffer(offer),
    price_breakdown: { base_fare: formatMoney(offer.baseAmount), taxes_and_fees: formatMoney(offer.taxAmount), total: formatMoney(offer.totalAmount) },
    fare_conditions: offer.conditions.summary,
    change_penalty: offer.conditions.changeable ? (offer.conditions.changePenalty ? formatMoney(offer.conditions.changePenalty) : 'none stated') : 'changes not allowed',
    refund_penalty: offer.conditions.refundable ? (offer.conditions.refundPenalty ? formatMoney(offer.conditions.refundPenalty) : 'none stated') : 'not refundable',
    passport_required: offer.passengerIdentityDocumentsRequired,
    price_held_until: offer.expiresAt,
    segments: offer.slices.flatMap((s) => s.segments.map((g) => ({ flight: g.flightNumber, airline: g.marketingCarrierName, from: g.origin, to: g.destination, departs: g.departingAt, arrives: g.arrivingAt, aircraft: g.aircraft ?? null }))),
    test_inventory: offer.testMode,
  };
}
