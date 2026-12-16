import { z } from 'zod';

export const BookingStatus = z.enum([
  'DRAFT',
  'PRICED',
  'APPROVED',
  'PAYMENT_AUTHORIZED',
  'ORDERING',
  'ORDER_UNKNOWN',
  'TICKETING_PENDING',
  'CONFIRMED',
  'FAILED',
  'MANUAL_REVIEW',
  'EXPIRED',
]);
export type BookingStatus = z.infer<typeof BookingStatus>;

export const TERMINAL_STATUSES: readonly BookingStatus[] = ['CONFIRMED', 'FAILED', 'MANUAL_REVIEW', 'EXPIRED'];

/** Allowed transitions. Anything not listed is rejected by the state machine. */
export const BOOKING_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  DRAFT: ['DRAFT', 'PRICED', 'EXPIRED'],
  PRICED: ['DRAFT', 'PRICED', 'APPROVED', 'EXPIRED'],
  APPROVED: ['PAYMENT_AUTHORIZED', 'FAILED', 'PRICED'], // PRICED: card declined, customer may approve again with another card
  PAYMENT_AUTHORIZED: ['ORDERING', 'FAILED'],
  ORDERING: ['TICKETING_PENDING', 'CONFIRMED', 'ORDER_UNKNOWN', 'FAILED', 'MANUAL_REVIEW'],
  ORDER_UNKNOWN: ['TICKETING_PENDING', 'CONFIRMED', 'FAILED', 'MANUAL_REVIEW'],
  TICKETING_PENDING: ['CONFIRMED', 'MANUAL_REVIEW'],
  CONFIRMED: [],
  FAILED: [],
  MANUAL_REVIEW: [],
  EXPIRED: [],
};

export function canTransition(from: BookingStatus, to: BookingStatus): boolean {
  return BOOKING_TRANSITIONS[from].includes(to);
}

/** Customer-facing wording. Only CONFIRMED may ever say "confirmed". */
export const STATUS_LABEL: Record<BookingStatus, string> = {
  DRAFT: 'Awaiting passenger details',
  PRICED: 'Ready for your review',
  APPROVED: 'Processing payment',
  PAYMENT_AUTHORIZED: 'Payment held, booking with airline',
  ORDERING: 'Booking with airline',
  ORDER_UNKNOWN: 'Checking with the airline – do not book again',
  TICKETING_PENDING: 'Booked, waiting for ticket numbers',
  CONFIRMED: 'Booking confirmed and ticketed',
  FAILED: 'Booking not completed – you have not been charged',
  MANUAL_REVIEW: 'Our support team is reviewing this booking',
  EXPIRED: 'Expired – prices are no longer held',
};
