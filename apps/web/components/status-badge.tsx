import type { BookingStatus } from '@/lib/api';

const TONE: Record<string, string> = {
  CONFIRMED: 'bg-ok-soft text-ok',
  TICKETING_PENDING: 'bg-warn-soft text-warn',
  ORDER_UNKNOWN: 'bg-warn-soft text-warn',
  MANUAL_REVIEW: 'bg-warn-soft text-warn',
  FAILED: 'bg-bad-soft text-bad',
  EXPIRED: 'bg-line text-ink-soft',
  CANCELLED: 'bg-line text-ink-soft',
};
const SHORT: Record<string, string> = {
  DRAFT: 'Passenger details needed', PRICED: 'Awaiting your approval', APPROVED: 'Processing', PAYMENT_AUTHORIZED: 'Processing',
  ORDERING: 'Booking with airline', TICKETING_PENDING: 'Ticket being issued', ORDER_UNKNOWN: 'Checking with airline',
  CONFIRMED: 'Confirmed', FAILED: 'Not booked', MANUAL_REVIEW: 'Support is reviewing', EXPIRED: 'Expired', CANCELLED: 'Cancelled',
};

export function StatusBadge({ status }: { status: BookingStatus }) {
  return <span data-testid="status-badge" data-status={status} className={`chip ${TONE[status] ?? 'bg-gold-soft text-ink'}`}>{SHORT[status] ?? status}</span>;
}
