'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { RequireSession } from '@/components/require-session';
import { StatusBadge } from '@/components/status-badge';
import { ErrorNote, Loading, PageTitle } from '@/components/ui';
import { api, ApiError, type BookingView } from '@/lib/api';
import { date, money } from '@/lib/format';

const ATTENTION = ['PAYMENT_CAPTURE_PENDING', 'MANUAL_REVIEW', 'ORDER_UNKNOWN', 'TICKETING_PENDING', 'APPROVED', 'PAYMENT_AUTHORIZED', 'ORDERING'];
const CLOSED = ['FAILED', 'EXPIRED', 'CANCELLED'];

function List() {
  const [items, setItems] = useState<BookingView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<BookingView[] | { bookings: BookingView[] }>('GET', '/bookings')
      .then((r) => setItems(Array.isArray(r) ? r : r.bookings))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Check your connection.'));
  }, []);
  const all = items ?? [];
  const groups: Array<{ key: string; title: string; note: string; tone: string; list: BookingView[] }> = [
    { key: 'attention', title: 'Needs attention', tone: 'text-warn', note: 'Simulated payment not completed or still being checked. These test bookings are held only in the sandbox: no real airline reservation, no real ticket and no money charged. Do not book these trips again; open a booking to see what happens next.', list: all.filter((b) => ATTENTION.includes(b.status)) },
    { key: 'done', title: 'Completed sandbox bookings', tone: 'text-ok', note: 'Simulated payment successful. No real ticket issued and no money charged.', list: all.filter((b) => b.status === 'CONFIRMED') },
    { key: 'progress', title: 'In progress', tone: 'text-ink-soft', note: 'Not booked or charged yet. Continue to add passengers or approve.', list: all.filter((b) => !ATTENTION.includes(b.status) && !CLOSED.includes(b.status) && b.status !== 'CONFIRMED') },
    { key: 'closed', title: 'Not completed', tone: 'text-ink-soft', note: 'Declined, expired or cancelled. Nothing was charged.', list: all.filter((b) => CLOSED.includes(b.status)) },
  ];
  return (
    <div>
      <PageTitle kicker="Sandbox account" title="My bookings">Every booking you started, grouped by what it needs from you.</PageTitle>
      {error && <ErrorNote title="Could not load your bookings">{error} Reload the page to try again.</ErrorNote>}
      {!items && !error && <Loading>Loading bookings…</Loading>}
      {items && items.length === 0 && (
        <div className="card p-8 text-center"><p className="text-ink-soft">No bookings yet.</p><Link href="/search" className="btn-primary mt-4">Search flights</Link></div>
      )}
      {groups.map((g) =>
        g.list.length ? (
          <section key={g.key} className="mb-8" aria-labelledby={`g-${g.key}`}>
            <h2 id={`g-${g.key}`} className={`section-title ${g.tone}`}>{g.title} <span className="text-sm font-normal text-ink-soft">({g.list.length})</span></h2>
            <p className="mb-3 text-sm text-ink-soft">{g.note}</p>
            <ul className="space-y-3" data-testid="booking-list" data-group={g.key}>
              {g.list.map((b) => {
                const s = b.offer.slices[0]!;
                const unfinished = b.status === 'DRAFT' || b.status === 'PRICED';
                return (
                  <li key={b.id}>
                    <Link href={unfinished ? `/book/${b.id}` : `/bookings/${b.id}`} className="card grid items-center gap-x-4 gap-y-2 p-4 hover:border-ink-soft sm:grid-cols-[1fr_auto_auto]">
                      <div className="min-w-0">
                        <div className="font-display text-lg font-semibold">{s.origin} → {s.destination}{b.offer.slices.length > 1 ? ' · return' : ''}</div>
                        <div className="text-sm text-ink-soft">{date(s.segments[0]!.departingAt)} · {b.reference}{b.airlineReference && b.status === 'CONFIRMED' ? ` · ${b.testMode ? 'test ref' : 'PNR'} ${b.airlineReference}` : ''}</div>
                        <div className="mt-1 text-sm font-semibold text-ink">{unfinished ? 'Continue booking →' : 'View details →'}</div>
                      </div>
                      <StatusBadge status={b.status} testMode={b.testMode} />
                      <div className="font-semibold tabular-nums sm:text-right">{money(b.price?.total ?? b.offer.totalAmount)}</div>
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
