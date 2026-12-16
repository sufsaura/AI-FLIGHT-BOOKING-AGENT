'use client';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { SegmentDetails } from '@/components/offer-card';
import { RequireSession } from '@/components/require-session';
import { StatusBadge } from '@/components/status-badge';
import { ErrorNote, InfoNote } from '@/components/ui';
import { api, ApiError, type BookingView } from '@/lib/api';
import { dateTime, money, PAX_LABEL } from '@/lib/format';

const WATCH = ['APPROVED', 'PAYMENT_AUTHORIZED', 'ORDERING', 'ORDER_UNKNOWN', 'TICKETING_PENDING'];

function Detail() {
  const { id } = useParams<{ id: string }>();
  const fresh = useSearchParams().get('new') === '1';
  const [b, setB] = useState<BookingView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const v = await api<BookingView>('GET', `/bookings/${id}`);
        setB(v);
        if (WATCH.includes(v.status)) timer = setTimeout(load, 4000); // reconciliation updates it in the background
      } catch (e) {
        setError(e instanceof ApiError ? e.message : 'Could not load this booking.');
      }
    };
    void load();
    return () => clearTimeout(timer);
  }, [id]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!b) return <p className="py-20 text-center text-sm text-muted">Loading…</p>;
  const tone = b.status === 'CONFIRMED' ? 'ok' : b.status === 'FAILED' || b.status === 'EXPIRED' ? 'info' : 'warn';
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold">Booking {b.reference}</p>
          <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            {b.status === 'CONFIRMED' ? (fresh ? 'You’re booked.' : 'Booking confirmed') : b.offer.slices[0]!.origin + ' → ' + b.offer.slices[0]!.destination}
          </h1>
        </div>
        <StatusBadge status={b.status} />
      </div>
      <div data-testid="status-message"><InfoNote tone={tone}>{b.statusLabel}{b.failureReason ? ` ${b.failureReason}` : ''}{b.testMode ? ' (Test booking: no real ticket or charge.)' : ''}</InfoNote></div>

      {b.tickets.length > 0 && (
        <section className="card overflow-hidden print:border-0" data-testid="e-ticket">
          <div className="flex items-center justify-between bg-ink px-5 py-3 text-paper">
            <span className="font-display text-lg">E-ticket receipt</span>
            <button className="text-xs underline print:hidden" onClick={() => window.print()}>Print / save as PDF</button>
          </div>
          <div className="grid gap-4 p-5 sm:grid-cols-3">
            <div><p className="label">Airline reference (PNR)</p><p className="font-display text-2xl font-semibold tracking-widest" data-testid="pnr">{b.airlineReference}</p></div>
            <div><p className="label">Booking reference</p><p className="font-semibold">{b.reference}</p></div>
            <div><p className="label">Paid</p><p className="font-semibold">{money(b.payment?.amount)}</p></div>
          </div>
          <table className="w-full border-t border-line text-left text-sm">
            <thead><tr className="text-xs uppercase tracking-wide text-muted"><th className="px-5 py-2">Passenger</th><th className="px-5 py-2">Ticket number</th></tr></thead>
            <tbody>
              {b.tickets.map((t) => {
                const p = b.passengers[t.passengerIndex];
                return <tr key={t.number} className="border-t border-line"><td className="px-5 py-2 font-semibold uppercase">{p ? `${p.title} ${p.givenName} ${p.familyName}` : `Passenger ${t.passengerIndex + 1}`}</td><td className="px-5 py-2 font-mono">{t.number}</td></tr>;
              })}
            </tbody>
          </table>
        </section>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_320px]">
        <section className="card p-5"><h2 className="mb-4 font-display text-lg font-semibold">Itinerary</h2><SegmentDetails offer={b.offer} /></section>
        <div className="space-y-6">
          <section className="card p-5 text-sm">
            <h2 className="mb-3 font-display text-lg font-semibold">Passengers</h2>
            <ul className="space-y-2">{b.passengers.map((p) => <li key={p.id}><b className="uppercase">{p.givenName} {p.familyName}</b><br /><span className="text-ink-soft">{PAX_LABEL[p.type]} · passport {p.passportMasked ?? '—'}</span></li>)}</ul>
          </section>
          <section className="card p-5 text-sm">
            <h2 className="mb-3 font-display text-lg font-semibold">Payment</h2>
            <p>{money(b.price?.total)} · <span className="text-ink-soft">{b.payment ? b.payment.status.toLowerCase().replace(/_/g, ' ') : 'not charged'}</span></p>
          </section>
          <section className="card p-5 text-sm">
            <h2 className="mb-3 font-display text-lg font-semibold">History</h2>
            <ol className="space-y-1.5 border-l border-line pl-4" data-testid="timeline">
              {b.timeline.map((e, i) => <li key={i}><span className="text-muted">{dateTime(e.at)}</span> · {(e.reason ?? e.status).toLowerCase().replace(/_/g, ' ')}</li>)}
            </ol>
          </section>
        </div>
      </div>
      <p className="text-sm text-ink-soft">Need help with this booking? <Link className="underline" href="/support">Contact support</Link> with reference {b.reference}.</p>
    </div>
  );
}

export default function BookingDetailPage() {
  return <RequireSession><Suspense><Detail /></Suspense></RequireSession>;
}
