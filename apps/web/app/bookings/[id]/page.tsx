'use client';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { SegmentDetails } from '@/components/offer-card';
import { RequireSession } from '@/components/require-session';
import { SHORT, StatusBadge } from '@/components/status-badge';
import { ErrorNote, Loading, Notice } from '@/components/ui';
import { api, ApiError, type BookingView } from '@/lib/api';
import { dateTime, money, PAX_LABEL } from '@/lib/format';

const WATCH = ['APPROVED', 'PAYMENT_AUTHORIZED', 'ORDERING', 'ORDER_UNKNOWN', 'TICKETING_PENDING', 'PAYMENT_CAPTURE_PENDING'];

const PAYMENT_TEXT: Record<string, [real: string, sandbox: string]> = {
  AUTHORIZED: ['held on your card, payment not completed', 'simulated hold, payment not completed. No money charged'],
  CAPTURED: ['paid', 'simulated payment successful. No money charged'],
  VOIDED: ['hold released, not charged', 'simulated hold released. No money charged'],
  DECLINED: ['declined, not charged', 'simulated decline. No money charged'],
};

type Panel = { tone: 'ok' | 'info' | 'warn' | 'bad'; title: string; steps?: React.ReactNode[] };

const SANDBOX_HELD = 'This test booking is held only in the sandbox. No real airline reservation has been made, no real ticket has been issued and no money has been charged.';

/** What the customer needs to know and do for each booking state. */
function panelFor(b: BookingView): Panel {
  const sb = b.testMode;
  const noDup = sb
    ? <><b>Do not create another booking for this trip</b> while this test booking is being checked. A second booking would create a duplicate.</>
    : <><b>Do not book this trip again.</b> A second booking would create a duplicate reservation.</>;
  switch (b.status) {
    case 'CONFIRMED':
      return { tone: 'ok', title: sb ? 'Sandbox booking completed' : 'Booking confirmed', steps: sb ? ['This is a test booking for demonstration only. It cannot be used to travel.'] : undefined };
    case 'PAYMENT_CAPTURE_PENDING':
      return sb
        ? { tone: 'warn', title: 'Simulated payment not completed. Test booking held in the sandbox only.', steps: [SANDBOX_HELD, noDup, 'We are retrying the simulated payment automatically. This page updates by itself.', 'Our support team has been notified and will contact you if it cannot be completed.'] }
        : { tone: 'warn', title: 'Payment not completed. Your reservation is still held.', steps: [noDup, 'We are retrying the payment automatically. This page updates by itself.', 'Our support team has been notified and will contact you if the payment cannot be completed.'] };
    case 'MANUAL_REVIEW': {
      const unpaid = !b.payment || b.payment.status !== 'CAPTURED';
      if (!unpaid) return { tone: 'warn', title: sb ? 'Our support team is reviewing this sandbox test booking' : 'Our support team is reviewing this booking', steps: [...(sb ? [SANDBOX_HELD] : []), noDup, 'We will contact you with the next steps.'] };
      return sb
        ? { tone: 'warn', title: 'Simulated payment not completed. Our support team is handling this sandbox test booking.', steps: [SANDBOX_HELD, noDup, 'The test booking has not been cancelled, and no other payment method will be tried automatically. A member of our support team will contact you about the next step.'] }
        : { tone: 'warn', title: 'Payment not completed. Our support team is handling this booking.', steps: [noDup, 'Your reservation is still held. It has not been cancelled.', 'No other payment method will be tried automatically. A member of our support team will contact you about how to complete or cancel it.'] };
    }
    case 'ORDER_UNKNOWN':
      return { tone: 'warn', title: sb ? 'Checking the sandbox test booking' : 'Checking with the airline', steps: [...(sb ? [SANDBOX_HELD] : []), noDup, 'We are confirming the result automatically. This page updates by itself.'] };
    case 'TICKETING_PENDING':
      return { tone: 'info', title: sb ? 'Sandbox booking created, waiting for the test reference' : 'Booked, waiting for ticket numbers', steps: [...(sb ? ['No real airline reservation, no real ticket and no money charged.'] : []), 'This page updates by itself. You do not need to do anything.'] };
    case 'APPROVED': case 'PAYMENT_AUTHORIZED': case 'ORDERING':
      return { tone: 'info', title: sb ? 'Processing your sandbox test booking' : 'Processing your booking', steps: ['This usually takes a few seconds. Please do not book again while it is processing.'] };
    case 'FAILED':
      return { tone: 'info', title: sb ? 'Sandbox booking not completed' : 'Booking not completed', steps: [sb ? 'No money was charged and no real reservation was made.' : 'You have not been charged.', <><Link className="underline" href="/search">Search again</Link> to choose another flight.</>] };
    case 'EXPIRED':
      return { tone: 'info', title: 'This booking expired', steps: ['Prices are only held for a short time. Nothing was charged.', <><Link className="underline" href="/search">Search again</Link> for current prices.</>] };
    case 'DRAFT': case 'PRICED':
      return { tone: 'info', title: 'Not finished yet', steps: ['Nothing has been booked or charged.', <><Link className="underline" href={`/book/${b.id}`}>Continue booking</Link></>] };
    default:
      return { tone: 'info', title: SHORT[b.status] ?? b.status };
  }
}

const sentence = (s: string) => { const t = s.toLowerCase().replace(/_/g, ' '); return t[0]!.toUpperCase() + t.slice(1); };
/** Sandbox history wording: never real ticketing, real airline orders or real payments. */
const SANDBOX_EVENT: Record<string, string> = {
  offer_selected: 'Test flight selected', passengers_saved: 'Passengers saved', revalidated: 'Price re-checked with the mock provider',
  customer_approved: 'You approved the simulated payment', payment_authorized: 'Simulated payment authorised (no money charged)',
  order_requested: 'Sandbox booking requested from the mock provider', ticketed: 'Sandbox booking completed',
  awaiting_tickets: 'Waiting for the test ticket reference', capture_failed_after_order: 'Simulated payment could not be completed',
  capture_retries_exhausted: 'Simulated payment still not completed; passed to support', provider_timeout: 'Mock provider did not answer in time; checking',
  payment_declined: 'Simulated payment declined (no money charged)', price_changed_on_revalidation: 'Price changed; approval needed again',
  price_changed_before_payment: 'Price changed before payment; nothing charged', offer_no_longer_available: 'Test flight no longer available',
  captured_but_order_missing: 'Sandbox booking not found after payment; passed to support',
};
function eventLabel(reason: string | null, status: string, sandbox: boolean): string {
  if (sandbox) {
    if (reason) {
      const key = reason.split(/[:;]/)[0]!;
      if (SANDBOX_EVENT[key]) return SANDBOX_EVENT[key]!;
      if (key.startsWith('order_')) return 'Mock provider could not complete the sandbox booking';
      return sentence(key).replace(/ticket(s|ed)?/gi, 'test reference').replace(/airline/gi, 'mock provider');
    }
    return status === 'CONFIRMED' ? 'Sandbox booking completed' : SHORT[status] ?? sentence(status);
  }
  return reason ? sentence(reason) : SHORT[status] ?? sentence(status);
}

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
        setError(e instanceof ApiError ? e.message : 'Could not load this booking. Check your connection and reload the page.');
      }
    };
    void load();
    return () => clearTimeout(timer);
  }, [id]);

  if (error) return <ErrorNote title="Booking not available">{error} <Link className="underline" href="/bookings">Go to My bookings</Link></ErrorNote>;
  if (!b) return <Loading>Loading booking…</Loading>;
  const panel = panelFor(b);
  const statusText = b.statusLabel.replace(/\.$/, '');
  const route = b.offer.slices.map((s) => `${s.origin} → ${s.destination}`).join(' · ');
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="kicker">Booking {b.reference} · {route}</p>
          <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            {b.status === 'CONFIRMED' ? (b.testMode ? 'Sandbox booking completed' : fresh ? 'You’re booked.' : 'Booking confirmed') : route}
          </h1>
        </div>
        <StatusBadge status={b.status} testMode={b.testMode} />
      </div>
      <div data-testid="status-message">
        <Notice tone={panel.tone} title={panel.title} live>
          <p>{statusText}.{b.failureReason ? ` ${b.failureReason}` : ''}</p>
          {panel.steps && <ul className="mt-2 list-disc space-y-1 pl-5">{panel.steps.map((s, i) => <li key={i}>{s}</li>)}</ul>}
        </Notice>
      </div>

      {b.tickets.length > 0 && (
        <section className="card overflow-hidden print:border-0" data-testid="e-ticket" aria-labelledby="receipt-title">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-ink px-4 py-3 text-paper sm:px-5">
            <h2 id="receipt-title" className="font-display text-lg">{b.testMode ? 'Sandbox booking receipt' : 'E-ticket receipt'}</h2>
            <button className="inline-flex min-h-11 items-center text-sm underline print:hidden" onClick={() => window.print()}>{b.testMode ? 'Print sandbox receipt' : 'Print / save as PDF'}</button>
          </div>
          {b.testMode && <p className="border-b border-line bg-warn-soft px-4 py-2.5 text-sm font-semibold text-warn sm:px-5" data-testid="sandbox-disclaimer">Sandbox booking completed. Simulated payment successful. No real ticket issued and no money charged. This receipt cannot be used to travel.</p>}
          <dl className="grid gap-4 p-4 sm:grid-cols-3 sm:p-5">
            <div><dt className="label">{b.testMode ? 'Test booking reference' : 'Airline reference (PNR)'}</dt><dd className="font-display text-2xl font-semibold tracking-widest" data-testid="pnr">{b.airlineReference}</dd></div>
            <div><dt className="label">Booking reference</dt><dd className="font-semibold">{b.reference}</dd></div>
            <div><dt className="label">{b.testMode ? 'Simulated payment (not charged)' : 'Paid'}</dt><dd className="font-semibold tabular-nums">{money(b.payment?.amount)}</dd></div>
          </dl>
          <div className="overflow-x-auto">
            <table className="w-full border-t border-line text-left text-sm">
              <caption className="sr-only">{b.testMode ? 'Test ticket references by passenger' : 'Ticket numbers by passenger'}</caption>
              <thead><tr className="text-xs font-semibold text-ink-soft"><th scope="col" className="px-4 py-2 sm:px-5">Passenger</th><th scope="col" className="px-4 py-2 sm:px-5">{b.testMode ? 'Test ticket reference (not a real ticket)' : 'Ticket number'}</th></tr></thead>
              <tbody>
                {b.tickets.map((t) => {
                  const p = b.passengers[t.passengerIndex];
                  return <tr key={t.number} className="border-t border-line"><td className="px-4 py-2 font-semibold uppercase sm:px-5">{p ? `${p.title} ${p.givenName} ${p.familyName}` : `Passenger ${t.passengerIndex + 1}`}</td><td className="px-4 py-2 font-mono sm:px-5">{t.number}</td></tr>;
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_320px]">
        <section className="card p-4 sm:p-5" aria-labelledby="itin"><h2 id="itin" className="section-title mb-4">Itinerary</h2><SegmentDetails offer={b.offer} /></section>
        <div className="space-y-6">
          <section className="card p-4 text-sm sm:p-5" aria-labelledby="pax">
            <h2 id="pax" className="section-title mb-3">Passengers</h2>
            <ul className="space-y-2">{b.passengers.map((p) => <li key={p.id}><b className="uppercase">{p.givenName} {p.familyName}</b><br /><span className="text-ink-soft">{PAX_LABEL[p.type]} · passport {p.passportMasked ?? 'not provided'}</span></li>)}</ul>
            <p className="mt-2 text-xs text-ink-soft">Passport and contact details are shown masked.</p>
          </section>
          <section className="card p-4 text-sm sm:p-5" aria-labelledby="pay">
            <h2 id="pay" className="section-title mb-3">{b.testMode ? 'Payment status (simulated)' : 'Payment status'}</h2>
            <p data-testid="payment-status"><span className="font-semibold tabular-nums">{money(b.price?.total)}</span> · <span className="text-ink-soft">{b.payment ? (PAYMENT_TEXT[b.payment.status]?.[b.testMode ? 1 : 0] ?? b.payment.status.toLowerCase()) : 'not charged'}</span></p>
          </section>
          <section className="card p-4 text-sm sm:p-5" aria-labelledby="hist">
            <h2 id="hist" className="section-title mb-3">History</h2>
            <ol className="space-y-1.5 border-l border-line pl-4" data-testid="timeline">
              {b.timeline.map((e, i) => <li key={i}><span className="text-muted">{dateTime(e.at)}</span> · {eventLabel(e.reason, e.status, b.testMode)}</li>)}
            </ol>
          </section>
        </div>
      </div>
      <p className="text-sm text-ink-soft">Need help with this booking? <Link className="underline" href="/support">Contact support</Link> and quote reference {b.reference}.</p>
    </div>
  );
}

export default function BookingDetailPage() {
  return <RequireSession><Suspense><Detail /></Suspense></RequireSession>;
}
