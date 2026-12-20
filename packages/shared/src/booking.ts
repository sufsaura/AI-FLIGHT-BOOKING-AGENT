import { z } from 'zod';

export const BookingStatus = z.enum([
  'DRAFT',
  'PRICED',
  'APPROVED',
  'PAYMENT_AUTHORIZED',
  'ORDERING',
  'ORDER_UNKNOWN',
  'TICKETING_PENDING',
  'PAYMENT_CAPTURE_PENDING',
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
  ORDERING: ['TICKETING_PENDING', 'CONFIRMED', 'ORDER_UNKNOWN', 'FAILED', 'MANUAL_REVIEW', 'PAYMENT_CAPTURE_PENDING'],
  ORDER_UNKNOWN: ['TICKETING_PENDING', 'CONFIRMED', 'FAILED', 'MANUAL_REVIEW', 'PAYMENT_CAPTURE_PENDING'],
  TICKETING_PENDING: ['CONFIRMED', 'MANUAL_REVIEW'],
  // The airline order exists but taking the payment failed: retried automatically, then support.
  PAYMENT_CAPTURE_PENDING: ['CONFIRMED', 'TICKETING_PENDING', 'MANUAL_REVIEW'],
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
  PAYMENT_CAPTURE_PENDING: 'Reservation held – payment not completed yet. Do not book again; our support team has been notified',
  CONFIRMED: 'Booking confirmed and ticketed',
  FAILED: 'Booking not completed – you have not been charged',
  MANUAL_REVIEW: 'Our support team is reviewing this booking',
  EXPIRED: 'Expired – prices are no longer held',
};

/**
 * Sandbox wording. Test bookings must never read like a real airline booking or a real charge.
 * Used whenever a booking's testMode is true.
 */
/** Founder-approved wording for a completed sandbox booking (Phase 2A.1, T07). Use it verbatim. */
export const SANDBOX_COMPLETED_TEXT = 'Sandbox booking completed. Simulated payment successful. No real ticket issued and no money charged.';

/** Phase 2A.1 correction: a held sandbox booking is never described as a real airline reservation. */
export const SANDBOX_HELD_TEXT =
  'This test booking is held only in the sandbox. No real airline reservation has been made, no real ticket has been issued and no money has been charged. Please do not create another booking for this trip while this test booking is being checked.';

export const SANDBOX_STATUS_LABEL: Record<BookingStatus, string> = {
  ...STATUS_LABEL,
  PAYMENT_AUTHORIZED: 'Simulated payment held, creating sandbox booking',
  ORDERING: 'Creating sandbox booking',
  ORDER_UNKNOWN: 'Checking the sandbox test booking – do not book again',
  TICKETING_PENDING: 'Sandbox booking created, waiting for test ticket reference',
  PAYMENT_CAPTURE_PENDING: 'Simulated payment not completed – test booking held in the sandbox only (no real airline reservation, no real ticket, no money charged). Do not book this trip again; support has been notified',
  CONFIRMED: SANDBOX_COMPLETED_TEXT,
  FAILED: 'Sandbox booking not completed – no money charged',
  MANUAL_REVIEW: 'Our support team is reviewing this sandbox test booking – no real airline reservation, no real ticket issued and no money charged',
};

export function statusLabel(status: BookingStatus, testMode: boolean): string {
  return (testMode ? SANDBOX_STATUS_LABEL : STATUS_LABEL)[status];
}
