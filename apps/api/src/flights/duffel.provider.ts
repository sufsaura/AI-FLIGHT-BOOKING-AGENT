import { Duffel, DuffelError } from '@duffel/api';
import { decimalToMinor, minorToDecimal, type Money, type Offer, type PassengerInput, type SearchRequest, type Slice } from '@afb/shared';
import { ProviderError } from '../common/errors';
import type { CreateOrderInput, FlightProvider, ProviderOrder } from './provider';

/**
 * Duffel adapter (sandbox in Phase 1). Only this file knows Duffel's API shape.
 *
 * The minimal local interfaces below describe the fields we read; we deliberately do not spread
 * Duffel SDK types through the codebase.
 *
 * Known Phase 1 limitations (documented in docs/PROVIDER_DUFFEL.md):
 *  - Child and infant ages are approximated at search time (8 and 1). The passenger form collects
 *    the real date of birth; Phase 2 will ask ages up front in the assistant.
 *  - Ancillaries (extra bags, seats) are not sold.
 */
interface DMoneyPenalty { allowed: boolean; penalty_amount: string | null; penalty_currency: string | null }
interface DSegment {
  marketing_carrier: { iata_code: string | null; name: string };
  marketing_carrier_flight_number: string;
  origin: { iata_code: string };
  destination: { iata_code: string };
  departing_at: string;
  arriving_at: string;
  duration: string | null;
  aircraft: { name: string } | null;
  passengers: Array<{ passenger_id: string; baggages: Array<{ type: 'checked' | 'carry_on'; quantity: number }> }>;
}
interface DSlice { origin: { iata_code: string }; destination: { iata_code: string }; duration: string | null; fare_brand_name: string | null; segments: DSegment[] }
interface DOffer {
  id: string;
  total_amount: string; total_currency: string;
  base_amount: string; base_currency: string;
  tax_amount: string | null; tax_currency: string | null;
  expires_at: string;
  passenger_identity_documents_required: boolean;
  passengers: Array<{ id: string; type?: string | null; age?: number | null }>;
  slices: DSlice[];
  conditions: { refund_before_departure: DMoneyPenalty | null; change_before_departure: DMoneyPenalty | null };
}
interface DOrder {
  id: string;
  booking_reference: string | null;
  total_amount: string; total_currency: string;
  cancelled_at?: string | null;
  passengers: Array<{ id: string }>;
  documents?: Array<{ type: string; unique_identifier: string; passenger_ids: string[] }>;
  metadata?: Record<string, string> | null;
}

/** "PT4H15M" or "P1DT2H" → minutes */
export function isoDurationToMinutes(iso: string | null, fallback: number): number {
  if (!iso) return fallback;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(iso);
  if (!m) return fallback;
  return Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

function minutesBetween(a: string, b: string): number {
  return Math.max(1, Math.round((Date.parse(`${b}Z`) - Date.parse(`${a}Z`)) / 60000));
}

/** Duffel returns either an explicit type or only an age (for children and infants searched by age). */
export function duffelPassengerType(p: { type?: string | null; age?: number | null }): Offer['passengerTypes'][number] {
  if (p.type === 'adult' || p.type === 'child' || p.type === 'infant_without_seat') return p.type;
  if (p.age === null || p.age === undefined) return 'adult';
  if (p.age < 2) return 'infant_without_seat';
  return p.age < 12 ? 'child' : 'adult';
}

export function mapDuffelOffer(o: DOffer, cabinClass: Offer['cabinClass']): Offer {
  const money = (amount: string | null, currency: string | null): Money => {
    const c = currency ?? o.total_currency;
    return { amountMinor: amount ? decimalToMinor(amount, c) : 0, currency: c };
  };
  const slices: Slice[] = o.slices.map((s) => {
    const segments = s.segments.map((g) => {
      const durationMinutes = isoDurationToMinutes(g.duration, minutesBetween(g.departing_at, g.arriving_at));
      return {
        marketingCarrier: g.marketing_carrier.iata_code ?? '',
        marketingCarrierName: g.marketing_carrier.name,
        flightNumber: `${g.marketing_carrier.iata_code ?? ''}${g.marketing_carrier_flight_number}`,
        origin: g.origin.iata_code,
        destination: g.destination.iata_code,
        departingAt: g.departing_at.slice(0, 19),
        arrivingAt: g.arriving_at.slice(0, 19),
        durationMinutes,
        aircraft: g.aircraft?.name,
      };
    });
    const first = segments[0]!;
    const last = segments[segments.length - 1]!;
    return {
      origin: s.origin.iata_code,
      destination: s.destination.iata_code,
      durationMinutes: isoDurationToMinutes(s.duration, segments.reduce((t, g) => t + g.durationMinutes, 0) || minutesBetween(first.departingAt, last.arrivingAt)),
      segments,
    };
  });
  // Baggage: the minimum allowance across all segments for the first passenger (what is guaranteed).
  const firstPax = o.passengers[0]?.id;
  let checked = Number.POSITIVE_INFINITY;
  let carry = Number.POSITIVE_INFINITY;
  for (const s of o.slices) for (const g of s.segments) {
    const p = g.passengers.find((x) => x.passenger_id === firstPax);
    checked = Math.min(checked, p?.baggages.filter((b) => b.type === 'checked').reduce((t, b) => t + b.quantity, 0) ?? 0);
    carry = Math.min(carry, p?.baggages.filter((b) => b.type === 'carry_on').reduce((t, b) => t + b.quantity, 0) ?? 0);
  }
  const refund = o.conditions.refund_before_departure;
  const change = o.conditions.change_before_departure;
  const penalty = (c: DMoneyPenalty | null): Money | null =>
    c?.allowed && c.penalty_amount && c.penalty_currency ? money(c.penalty_amount, c.penalty_currency) : null;
  const describe = (label: string, c: DMoneyPenalty | null) => {
    if (!c) return `${label}: conditions not provided by the airline – ask support before booking.`;
    if (!c.allowed) return `${label}: not allowed.`;
    if (c.penalty_amount && c.penalty_currency) return `${label}: allowed before departure, penalty ${c.penalty_currency} ${c.penalty_amount}.`;
    return `${label}: allowed before departure.`;
  };
  return {
    id: `duffel:${o.id}`,
    provider: 'duffel',
    providerOfferId: o.id,
    slices,
    cabinClass,
    fareBrand: o.slices[0]?.fare_brand_name ?? null,
    totalAmount: money(o.total_amount, o.total_currency),
    baseAmount: money(o.base_amount, o.base_currency),
    taxAmount: money(o.tax_amount, o.tax_currency),
    baggage: { checkedBags: Number.isFinite(checked) ? checked : 0, carryOnBags: Number.isFinite(carry) ? carry : 0 },
    conditions: {
      refundable: refund?.allowed ?? false,
      refundPenalty: penalty(refund),
      changeable: change?.allowed ?? false,
      changePenalty: penalty(change),
      summary: `${describe('Refund', refund)} ${describe('Change', change)}`,
    },
    passengerIdentityDocumentsRequired: o.passenger_identity_documents_required,
    expiresAt: o.expires_at,
    providerPassengerIds: o.passengers.map((p) => p.id),
    passengerTypes: o.passengers.map((p) => duffelPassengerType(p)),
    testMode: true,
  };
}

function classifyError(err: unknown, write: boolean): ProviderError {
  if (err instanceof DuffelError) {
    const code = err.errors?.[0]?.code;
    const status = err.status ?? err.meta?.status;
    if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
      return new ProviderError(err.errors?.[0]?.message ?? 'Request rejected by Duffel', 'rejected', code);
    }
    return new ProviderError('Duffel did not respond successfully', write ? 'ambiguous' : 'unavailable', code);
  }
  return new ProviderError((err as Error)?.message ?? 'Unknown Duffel error', write ? 'ambiguous' : 'unavailable');
}

export class DuffelFlightProvider implements FlightProvider {
  readonly name = 'duffel' as const;
  readonly testMode = true;
  private readonly client: Duffel;
  private readonly cabinByOffer = new Map<string, Offer['cabinClass']>();

  constructor(accessToken: string) {
    if (!accessToken.startsWith('duffel_test_')) throw new Error('Phase 1 accepts only Duffel test tokens');
    this.client = new Duffel({ token: accessToken });
  }

  async search(req: SearchRequest): Promise<Offer[]> {
    const passengers = [
      ...Array.from({ length: req.passengers.adults }, () => ({ type: 'adult' as const })),
      ...Array.from({ length: req.passengers.children }, () => ({ age: 8 })),
      ...Array.from({ length: req.passengers.infants }, () => ({ age: 1 })),
    ];
    const slices = [{ origin: req.origin, destination: req.destination, departure_date: req.departureDate }];
    if (req.returnDate) slices.push({ origin: req.destination, destination: req.origin, departure_date: req.returnDate });
    try {
      const res = await this.client.offerRequests.create({
        slices: slices as never,
        passengers: passengers as never,
        cabin_class: req.cabinClass,
        max_connections: req.maxConnections as 0 | 1 | 2 | undefined,
        return_offers: true,
      } as never);
      const data = res.data as unknown as { offers: DOffer[] };
      return data.offers.slice(0, 50).map((o) => {
        this.cabinByOffer.set(o.id, req.cabinClass);
        return mapDuffelOffer(o, req.cabinClass);
      });
    } catch (err) {
      throw classifyError(err, false);
    }
  }

  async getOffer(providerOfferId: string): Promise<Offer | null> {
    try {
      const res = await this.client.offers.get(providerOfferId);
      return mapDuffelOffer(res.data as unknown as DOffer, this.cabinByOffer.get(providerOfferId) ?? 'economy');
    } catch (err) {
      const e = classifyError(err, false);
      if (e.kind === 'rejected') return null; // expired or no longer available
      throw e;
    }
  }

  async createOrder(input: CreateOrderInput): Promise<ProviderOrder> {
    if (input.amount.amountMinor !== input.offer.totalAmount.amountMinor || input.amount.currency !== input.offer.totalAmount.currency) {
      throw new ProviderError('Amount does not match the offer', 'rejected', 'amount_mismatch');
    }
    const ids = input.offer.providerPassengerIds;
    const adults = input.passengers.map((p, i) => ({ p, i })).filter((x) => x.p.type === 'adult');
    let infantCursor = 0;
    const infants = input.passengers.map((p, i) => ({ p, i })).filter((x) => x.p.type === 'infant_without_seat');
    const passengers = input.passengers.map((p: PassengerInput, i) => {
      const base: Record<string, unknown> = {
        id: ids[i],
        title: p.title,
        given_name: p.givenName,
        family_name: p.familyName,
        gender: p.gender,
        born_on: p.bornOn,
        email: p.email,
        phone_number: p.phoneNumber,
      };
      if (p.passport) {
        base.identity_documents = [{ type: 'passport', unique_identifier: p.passport.number, issuing_country_code: p.passport.issuingCountry, expires_on: p.passport.expiresOn }];
      }
      if (p.type === 'adult' && adults.findIndex((a) => a.i === i) < infants.length) {
        base.infant_passenger_id = ids[infants[infantCursor++]!.i];
      }
      return base;
    });
    const decimal = minorToDecimal(input.amount.amountMinor, input.amount.currency);
    try {
      const res = await this.client.orders.create({
        selected_offers: [input.offer.providerOfferId],
        type: 'instant',
        passengers: passengers as never,
        payments: [{ type: 'balance', currency: input.amount.currency, amount: decimal }],
        metadata: { afb_booking_id: input.bookingId, afb_reference: input.bookingReference },
      } as never);
      return this.mapOrder(res.data as unknown as DOrder);
    } catch (err) {
      throw classifyError(err, true);
    }
  }

  async getOrder(providerOrderId: string): Promise<ProviderOrder | null> {
    try {
      const res = await this.client.orders.get(providerOrderId);
      return this.mapOrder(res.data as unknown as DOrder);
    } catch (err) {
      const e = classifyError(err, false);
      if (e.kind === 'rejected') return null;
      throw e;
    }
  }

  async findOrderForBooking(lookup: { bookingId: string; familyNames: string[] }): Promise<ProviderOrder | null> {
    // Duffel cannot filter by metadata, so narrow by passenger name and match our booking id.
    try {
      const res = await this.client.orders.list({ 'passenger_name[]': lookup.familyNames, limit: 50 } as never);
      const match = (res.data as unknown as DOrder[]).find((o) => o.metadata?.afb_booking_id === lookup.bookingId);
      return match ? this.mapOrder(match) : null;
    } catch (err) {
      throw classifyError(err, false);
    }
  }

  private mapOrder(o: DOrder): ProviderOrder {
    const tickets: ProviderOrder['tickets'] = [];
    for (const d of o.documents ?? []) {
      if (d.type !== 'electronic_ticket') continue;
      for (const pid of d.passenger_ids) {
        const idx = o.passengers.findIndex((p) => p.id === pid);
        if (idx >= 0) tickets.push({ passengerIndex: idx, number: d.unique_identifier });
      }
    }
    return {
      provider: 'duffel',
      providerOrderId: o.id,
      bookingReference: o.booking_reference,
      status: o.cancelled_at ? 'cancelled' : o.booking_reference ? 'confirmed' : 'pending',
      tickets,
      passengerCount: o.passengers.length,
      ticketless: false,
      totalAmount: { amountMinor: decimalToMinor(o.total_amount, o.total_currency), currency: o.total_currency },
      bookingId: o.metadata?.afb_booking_id ?? null,
    };
  }
}
