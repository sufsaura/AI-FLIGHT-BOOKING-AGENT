import { arrivalLocal } from './airport-timezones';
import { createHash, randomUUID } from 'node:crypto';
import type { Offer, Segment, SearchRequest, Slice, Money } from '@afb/shared';
import { ProviderError } from '../common/errors';
import type { CreateOrderInput, FlightProvider, ProviderOrder } from './provider';

/**
 * Deterministic sandbox inventory for development and tests.
 *
 * Everything here is fictitious and is labelled as test data (testMode = true). Airline names and
 * codes are invented ("Zephyr Test Airways", code ZT) so nobody can mistake them for real flights.
 *
 * Failure scenarios can be injected per offer to exercise the booking failure matrix.
 */
export type MockScenario =
  | 'price_increase_on_reprice'
  | 'unavailable_on_reprice'
  | 'order_rejected'
  | 'order_timeout_created' // provider creates the order but the response is lost
  | 'order_timeout_not_created' // response lost and no order exists
  | 'ticketing_delayed';

const CABINS = ['economy', 'premium_economy', 'business', 'first'] as const;

const AIRLINES = [
  { code: 'ZT', name: 'Zephyr Test Airways', fareBrand: 'Saver', checked: 0, refundable: false },
  { code: 'ZQ', name: 'Qamar Sandbox Air', fareBrand: 'Classic', checked: 1, refundable: false },
  { code: 'ZN', name: 'Nakhla Test Airlines', fareBrand: 'Flex', checked: 1, refundable: true },
] as const;

// Approximate block times in minutes for realistic-looking test routes; others are derived.
const DIRECT_MINUTES: Record<string, number> = {
  'DXB-MAA': 255, 'DXB-BOM': 190, 'DXB-DEL': 215, 'DXB-COK': 240, 'DXB-LHR': 465, 'DXB-JFK': 845,
  'AUH-MAA': 250, 'DXB-KHI': 130, 'DXB-CAI': 240, 'DXB-RUH': 120, 'SHJ-MAA': 255, 'DXB-BLR': 245,
};

function h(input: string): number {
  return createHash('sha256').update(input).digest().readUInt32BE(0);
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function addMinutes(localIso: string, minutes: number): string {
  const d = new Date(`${localIso}Z`);
  d.setUTCMinutes(d.getUTCMinutes() + minutes);
  return d.toISOString().slice(0, 19);
}

export class MockFlightProvider implements FlightProvider {
  readonly name = 'mock' as const;
  readonly testMode = true;

  private readonly offers = new Map<string, Offer>();
  private readonly orders = new Map<string, ProviderOrder>();
  private readonly scenarios = new Map<string, Set<MockScenario>>();
  private readonly ticketPollsBeforeIssue = new Map<string, number>();
  /** Artificial latency, useful to see loading states in the UI. */
  constructor(private readonly latencyMs = 0) {}


  setScenario(providerOfferId: string, scenario: MockScenario): void {
    const set = this.scenarios.get(providerOfferId) ?? new Set();
    set.add(scenario);
    this.scenarios.set(providerOfferId, set);
  }

  /** Removes every injected scenario (tests). */
  clearScenarios(): void {
    this.scenarios.clear();
    this.globalScenario = null;
  }

  /** Scenario applied to every offer (dev demo switch). */
  setGlobalScenario(scenario: MockScenario | null): void {
    this.globalScenario = scenario;
  }
  private globalScenario: MockScenario | null = null;

  private has(offerId: string, s: MockScenario): boolean {
    return this.globalScenario === s || (this.scenarios.get(offerId)?.has(s) ?? false);
  }

  private async delay() {
    if (this.latencyMs) await new Promise((r) => setTimeout(r, this.latencyMs));
  }

  async search(req: SearchRequest): Promise<Offer[]> {
    await this.delay();
    return this.generate(req);
  }

  private generate(req: SearchRequest): Offer[] {
    const pax = req.passengers;
    const seated = pax.adults + pax.children;
    const results: Offer[] = [];
    const routeKey = `${req.origin}-${req.destination}`;
    const reverseKey = `${req.destination}-${req.origin}`;
    const directMinutes = DIRECT_MINUTES[routeKey] ?? DIRECT_MINUTES[reverseKey] ?? 120 + (h(routeKey) % 480);

    AIRLINES.forEach((airline, ai) => {
      for (const variant of [0, 1]) {
        const connecting = variant === 1;
        if (req.maxConnections === 0 && connecting) continue;
        const seed = h(`${routeKey}|${req.departureDate}|${req.returnDate ?? ''}|${airline.code}|${variant}|${req.cabinClass}`);
        const depHour = 1 + ((seed >>> 3) % 22);
        const depMin = [0, 15, 30, 45][seed % 4]!;
        const outbound = this.buildSlice(req.origin, req.destination, `${req.departureDate}T${pad(depHour)}:${pad(depMin)}:00`, directMinutes, airline, connecting, seed);
        const slices: Slice[] = [outbound];
        if (req.returnDate) {
          const rseed = h(`${seed}-return`);
          const rHour = 1 + ((rseed >>> 3) % 22);
          slices.push(this.buildSlice(req.destination, req.origin, `${req.returnDate}T${pad(rHour)}:30:00`, directMinutes, airline, connecting, rseed));
        }
        const cabinMultiplier = { economy: 1, premium_economy: 1.8, business: 3.6, first: 6 }[req.cabinClass];
        const perAdultBase = Math.round((450 + (seed % 900) + directMinutes * 1.5) * cabinMultiplier * (connecting ? 0.82 : 1) * (1 + ai * 0.12));
        const perAdultBaseMinor = perAdultBase * 100 * (req.returnDate ? 1.85 : 1);
        const baseMinor = Math.round(perAdultBaseMinor * pax.adults + perAdultBaseMinor * 0.75 * pax.children + perAdultBaseMinor * 0.1 * pax.infants);
        const taxMinor = Math.round(baseMinor * 0.18) + 7500 * seated;
        // The id encodes the search so the offer can be regenerated after a restart (stateless sandbox).
        const providerOfferId = ['off_mock', req.origin, req.destination, req.departureDate.replace(/-/g, ''), (req.returnDate ?? 'x').replace(/-/g, ''), pax.adults, pax.children, pax.infants, CABINS.indexOf(req.cabinClass), req.maxConnections ?? 'n', ai, variant].join('_');
        const currency = 'AED';
        const offer: Offer = {
          id: `mock:${providerOfferId}`,
          provider: 'mock',
          providerOfferId,
          slices,
          cabinClass: req.cabinClass,
          fareBrand: airline.fareBrand,
          baseAmount: { amountMinor: baseMinor, currency },
          taxAmount: { amountMinor: taxMinor, currency },
          totalAmount: { amountMinor: baseMinor + taxMinor, currency },
          baggage: { checkedBags: airline.checked, carryOnBags: 1 },
          conditions: {
            refundable: airline.refundable,
            refundPenalty: airline.refundable ? { amountMinor: 15000, currency } : null,
            changeable: true,
            changePenalty: { amountMinor: airline.refundable ? 0 : 25000, currency },
            summary: airline.refundable
              ? 'Refundable before departure with a AED 150.00 fee. Changes allowed free of charge (fare difference applies).'
              : 'Non-refundable. Changes allowed before departure for AED 250.00 plus any fare difference.',
          },
          passengerIdentityDocumentsRequired: true,
          expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
          providerPassengerIds: [
            ...Array.from({ length: pax.adults }, (_, i) => `pas_adult_${i}`),
            ...Array.from({ length: pax.children }, (_, i) => `pas_child_${i}`),
            ...Array.from({ length: pax.infants }, (_, i) => `pas_infant_${i}`),
          ],
          passengerTypes: [
            ...Array.from({ length: pax.adults }, () => 'adult' as const),
            ...Array.from({ length: pax.children }, () => 'child' as const),
            ...Array.from({ length: pax.infants }, () => 'infant_without_seat' as const),
          ],
          testMode: true,
        };
        this.offers.set(providerOfferId, offer);
        results.push(offer);
      }
    });
    return results;
  }

  private buildSlice(
    origin: string,
    destination: string,
    departLocal: string,
    directMinutes: number,
    airline: (typeof AIRLINES)[number],
    connecting: boolean,
    seed: number,
  ): Slice {
    const flightNo = (n: number) => String(100 + ((seed >>> n) % 899));
    if (!connecting) {
      const seg: Segment = {
        marketingCarrier: airline.code,
        marketingCarrierName: airline.name,
        flightNumber: `${airline.code}${flightNo(5)}`,
        origin,
        destination,
        departingAt: departLocal,
        arrivingAt: arrivalLocal(departLocal, origin, destination, directMinutes),
        durationMinutes: directMinutes,
        aircraft: 'Test Aircraft 320',
      };
      return { origin, destination, durationMinutes: directMinutes, segments: [seg] };
    }
    const hub = ['MCT', 'BAH', 'DOH'].find((x) => x !== origin && x !== destination) ?? 'MCT';
    const leg1 = 60 + (seed % 40);
    const layover = 75 + (seed % 120);
    const leg2 = Math.max(60, directMinutes - 20);
    const s1: Segment = {
      marketingCarrier: airline.code,
      marketingCarrierName: airline.name,
      flightNumber: `${airline.code}${flightNo(7)}`,
      origin,
      destination: hub,
      departingAt: departLocal,
      arrivingAt: arrivalLocal(departLocal, origin, hub, leg1),
      durationMinutes: leg1,
      aircraft: 'Test Aircraft 320',
    };
    const s2Start = addMinutes(s1.arrivingAt, layover); // layover is local time at the hub
    const s2: Segment = {
      marketingCarrier: airline.code,
      marketingCarrierName: airline.name,
      flightNumber: `${airline.code}${flightNo(9)}`,
      origin: hub,
      destination,
      departingAt: s2Start,
      arrivingAt: arrivalLocal(s2Start, hub, destination, leg2),
      durationMinutes: leg2,
      aircraft: 'Test Aircraft 321',
    };
    return { origin, destination, durationMinutes: leg1 + layover + leg2, segments: [s1, s2] };
  }

  /** Rebuild an offer from its id if it is not in memory (e.g. after a restart). */
  private async regenerate(providerOfferId: string): Promise<Offer | null> {
    const p = providerOfferId.split('_');
    if (p.length !== 13 || p[0] !== 'off' || p[1] !== 'mock') return null;
    const d = (x: string) => `${x.slice(0, 4)}-${x.slice(4, 6)}-${x.slice(6, 8)}`;
    const req: SearchRequest = {
      origin: p[2]!, destination: p[3]!, departureDate: d(p[4]!), returnDate: p[5] === 'x' ? undefined : d(p[5]!),
      passengers: { adults: Number(p[6]), children: Number(p[7]), infants: Number(p[8]) },
      cabinClass: CABINS[Number(p[9])] ?? 'economy', maxConnections: p[10] === 'n' ? undefined : Number(p[10]),
    };
    this.generate(req);
    return this.offers.get(providerOfferId) ?? null;
  }

  async getOffer(providerOfferId: string): Promise<Offer | null> {
    await this.delay();
    const offer = this.offers.get(providerOfferId) ?? (await this.regenerate(providerOfferId));
    if (!offer) return null;
    if (this.has(providerOfferId, 'unavailable_on_reprice')) return null;
    if (this.has(providerOfferId, 'price_increase_on_reprice')) {
      const bump = 12300; // AED 123.00
      const updated: Offer = {
        ...offer,
        taxAmount: { ...offer.taxAmount, amountMinor: offer.taxAmount.amountMinor + bump },
        totalAmount: { ...offer.totalAmount, amountMinor: offer.totalAmount.amountMinor + bump },
      };
      this.offers.set(providerOfferId, updated);
      this.scenarios.get(providerOfferId)?.delete('price_increase_on_reprice');
      return updated;
    }
    return { ...offer, expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString() };
  }

  async createOrder(input: CreateOrderInput): Promise<ProviderOrder> {
    await this.delay();
    const current = this.offers.get(input.offer.providerOfferId) ?? (await this.regenerate(input.offer.providerOfferId));
    if (!current) throw new ProviderError('Offer no longer exists', 'rejected', 'offer_no_longer_available');
    if (!sameAmount(current.totalAmount, input.amount)) {
      throw new ProviderError('Price has changed', 'rejected', 'price_changed');
    }
    if (input.passengers.length !== current.providerPassengerIds.length) {
      throw new ProviderError('Passenger count does not match offer', 'rejected', 'validation_error');
    }
    const id = input.offer.providerOfferId;
    if (this.has(id, 'order_rejected')) throw new ProviderError('Airline rejected the booking', 'rejected', 'airline_error');
    if (this.has(id, 'order_timeout_not_created')) throw new ProviderError('Timed out', 'ambiguous', 'timeout');

    const orderId = `ord_mock_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const delayed = this.has(id, 'ticketing_delayed');
    const order: ProviderOrder = {
      provider: 'mock',
      providerOrderId: orderId,
      bookingReference: `T${randomUUID().replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 5)}`,
      status: 'confirmed',
      tickets: delayed ? [] : input.passengers.map((_, i) => ({ passengerIndex: i, number: `999${String(h(`${orderId}${i}`)).padStart(10, '0').slice(0, 10)}` })),
      passengerCount: input.passengers.length,
      ticketless: false,
      totalAmount: input.amount,
      bookingId: input.bookingId,
    };
    this.orders.set(orderId, order);
    this.familyIndex.set(input.bookingId, orderId);
    if (delayed) this.ticketPollsBeforeIssue.set(orderId, 1);
    if (this.has(id, 'order_timeout_created')) throw new ProviderError('Timed out', 'ambiguous', 'timeout');
    return order;
  }
  private readonly familyIndex = new Map<string, string>();

  async getOrder(providerOrderId: string): Promise<ProviderOrder | null> {
    await this.delay();
    const order = this.orders.get(providerOrderId);
    if (!order) return null;
    const pending = this.ticketPollsBeforeIssue.get(providerOrderId);
    if (pending !== undefined) {
      if (pending <= 0) {
        order.tickets = Array.from({ length: order.passengerCount }, (_, i) => ({ passengerIndex: i, number: `999${String(h(`${providerOrderId}${i}`)).padStart(10, '0').slice(0, 10)}` }));
        this.ticketPollsBeforeIssue.delete(providerOrderId);
      } else {
        this.ticketPollsBeforeIssue.set(providerOrderId, pending - 1);
      }
    }
    return { ...order, tickets: [...order.tickets] };
  }

  async findOrderForBooking(lookup: { bookingId: string }): Promise<ProviderOrder | null> {
    const id = this.familyIndex.get(lookup.bookingId);
    return id ? this.getOrder(id) : null;
  }
}

function sameAmount(a: Money, b: Money) {
  return a.amountMinor === b.amountMinor && a.currency === b.currency;
}
