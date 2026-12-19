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

export function StatusBadge({ status, testMode = true }: { status: BookingStatus; testMode?: boolean }) {
  const text = testMode && status === 'CONFIRMED' ? 'Sandbox booking completed' : SHORT[status] ?? status;
  return <span data-testid="status-badge" data-status={status} className={`chip ${TONE[status] ?? 'bg-gold-soft text-ink'}`}>{text}</span>;
}
