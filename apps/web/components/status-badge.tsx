import type { BookingStatus } from '@/lib/api';

const TONE: Record<string, string> = {
  CONFIRMED: 'bg-ok-soft text-ok',
  TICKETING_PENDING: 'bg-warn-soft text-warn',
  ORDER_UNKNOWN: 'bg-warn-soft text-warn',
  MANUAL_REVIEW: 'bg-warn-soft text-warn',
  PAYMENT_CAPTURE_PENDING: 'bg-warn-soft text-warn',
  FAILED: 'bg-bad-soft text-bad',
  EXPIRED: 'bg-line text-ink-soft',
  CANCELLED: 'bg-line text-ink-soft',
};
export const SHORT: Record<string, string> = {
  DRAFT: 'Passenger details needed', PRICED: 'Awaiting your approval', APPROVED: 'Processing', PAYMENT_AUTHORIZED: 'Processing',
  ORDERING: 'Booking in progress', TICKETING_PENDING: 'Waiting for references', ORDER_UNKNOWN: 'Checking with airline', PAYMENT_CAPTURE_PENDING: 'Payment not completed',
  CONFIRMED: 'Confirmed', FAILED: 'Not completed', MANUAL_REVIEW: 'Support is handling it', EXPIRED: 'Expired', CANCELLED: 'Cancelled',
};

/** Sandbox badges never mention a real airline or real ticket. */
const SANDBOX_SHORT: Record<string, string> = {
  CONFIRMED: 'Sandbox booking completed', ORDER_UNKNOWN: 'Checking sandbox booking', ORDERING: 'Sandbox booking in progress',
  TICKETING_PENDING: 'Waiting for test reference', PAYMENT_CAPTURE_PENDING: 'Simulated payment not completed',
};

export function StatusBadge({ status, testMode = true }: { status: BookingStatus; testMode?: boolean }) {
  const text = (testMode && SANDBOX_SHORT[status]) || (SHORT[status] ?? status);
  return <span data-testid="status-badge" data-status={status} className={`chip ${TONE[status] ?? 'bg-gold-soft text-ink'}`}>{text}</span>;
}
