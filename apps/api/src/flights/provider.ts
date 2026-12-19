import type { Money, Offer, PassengerInput, ProviderName, SearchRequest } from '@afb/shared';

/**
 * The only boundary between our system and a flight inventory provider.
 * Implementations must normalise everything into our shared types; provider SDK types never leave
 * the adapter. Errors must be thrown as ProviderError with the right `kind`:
 *  - rejected:    the provider definitely did not perform the action
 *  - unavailable: the provider could not be reached and definitely did not perform the action
 *  - ambiguous:   we cannot know (timeout after sending, 5xx on a write) – caller must reconcile
 */
export interface FlightProvider {
  readonly name: ProviderName;
  readonly testMode: boolean;

  search(request: SearchRequest): Promise<Offer[]>;

  /** Re-fetch a single offer with current price and availability. Returns null if no longer available. */
  getOffer(providerOfferId: string): Promise<Offer | null>;

  createOrder(input: CreateOrderInput): Promise<ProviderOrder>;

  getOrder(providerOrderId: string): Promise<ProviderOrder | null>;

  /** Used by reconciliation after an ambiguous createOrder: find an order we may have created. */
  findOrderForBooking(lookup: { bookingId: string; familyNames: string[] }): Promise<ProviderOrder | null>;
}

export interface CreateOrderInput {
  offer: Offer;
  passengers: PassengerInput[]; // same order as offer.providerPassengerIds
  amount: Money; // must equal offer.totalAmount; adapter refuses otherwise
  bookingId: string;
  bookingReference: string;
}

export interface ProviderOrder {
  provider: ProviderName;
  providerOrderId: string;
  bookingReference: string | null; // airline PNR
  status: 'confirmed' | 'pending' | 'cancelled';
  /** One entry per passenger position that has a ticket. */
  tickets: Array<{ passengerIndex: number; number: string }>;
  passengerCount: number;
  ticketless: boolean;
  totalAmount: Money;
  bookingId: string | null; // our booking id from metadata
}

export const FLIGHT_PROVIDER = Symbol('FLIGHT_PROVIDER');

export function isFullyTicketed(order: ProviderOrder): boolean {
  if (order.status !== 'confirmed') return false;
  if (order.ticketless) return order.bookingReference !== null;
  const ticketed = new Set(order.tickets.map((t) => t.passengerIndex));
  return ticketed.size === order.passengerCount;
}
