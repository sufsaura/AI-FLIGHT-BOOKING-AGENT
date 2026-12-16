'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { RequireSession } from '@/components/require-session';
import { StatusBadge } from '@/components/status-badge';
import { ErrorNote, PageTitle } from '@/components/ui';
import { api, ApiError, type BookingView } from '@/lib/api';
import { date, money } from '@/lib/format';

function List() {
  const [items, setItems] = useState<BookingView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<BookingView[] | { bookings: BookingView[] }>('GET', '/bookings')
      .then((r) => setItems(Array.isArray(r) ? r : r.bookings))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load bookings.'));
  }, []);
  const upcoming = (items ?? []).filter((b) => ['CONFIRMED', 'TICKETING_PENDING', 'ORDER_UNKNOWN', 'MANUAL_REVIEW', 'PAYMENT_CAPTURE_PENDING'].includes(b.status));
  const other = (items ?? []).filter((b) => !upcoming.includes(b));
  return (
    <div>
      <PageTitle kicker="Dashboard" title="My bookings">Every booking, its status, and your tickets.</PageTitle>
      {error && <ErrorNote>{error}</ErrorNote>}
      {items && items.length === 0 && (
        <div className="card p-8 text-center"><p className="text-ink-soft">No bookings yet.</p><Link href="/assistant" className="btn-primary mt-4">Plan a trip</Link></div>
      )}
      {[['Trips', upcoming], ['Drafts and past attempts', other]].map(([label, list]) =>
        (list as BookingView[]).length ? (
          <section key={label as string} className="mb-8">
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">{label as string}</h2>
            <ul className="space-y-3" data-testid="booking-list">
              {(list as BookingView[]).map((b) => {
                const s = b.offer.slices[0]!;
                return (
                  <li key={b.id}>
                    <Link href={b.status === 'DRAFT' || b.status === 'PRICED' ? `/book/${b.id}` : `/bookings/${b.id}`} className="card grid items-center gap-3 p-4 hover:border-ink-soft sm:grid-cols-[1fr_auto_auto]">
                      <div>
                        <div className="font-display text-lg font-semibold">{s.origin} → {s.destination}{b.offer.slices.length > 1 ? ' · return' : ''}</div>
                        <div className="text-sm text-ink-soft">{date(s.segments[0]!.departingAt)} · {b.reference}{b.airlineReference && b.status === 'CONFIRMED' ? ` · ${b.testMode ? 'test ref' : 'PNR'} ${b.airlineReference}` : ''}</div>
                      </div>
                      <StatusBadge status={b.status} testMode={b.testMode} />
                      <div className="text-right font-semibold">{money(b.price?.total ?? b.offer.totalAmount)}</div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null,
      )}
    </div>
  );
}

export default function BookingsPage() {
  return <RequireSession><List /></RequireSession>;
}
