'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SegmentDetails, SliceRow } from '@/components/offer-card';
import { RequireSession } from '@/components/require-session';
import { ErrorNote, InfoNote, PageTitle } from '@/components/ui';
import { api, ApiError, type ApproveResult, type BookingView, type PassengerInput, type QuoteResult, newIdempotencyKey } from '@/lib/api';
import { money, PAX_LABEL } from '@/lib/format';

type PaxForm = {
  type: PassengerInput['type']; title: string; givenName: string; familyName: string; gender: string; bornOn: string; email: string; phoneNumber: string;
  passportNumber: string; passportCountry: string; passportExpiry: string;
  /** Set when editing a saved passenger: blank sensitive fields keep their stored (encrypted) values. */
  existingId?: string; kept?: { email: string; phone: string; passport: string | null };
};

function fromSaved(p: BookingView['passengers'][number]): PaxForm {
  return {
    type: p.type, title: p.title, givenName: p.givenName, familyName: p.familyName, gender: p.gender, bornOn: p.bornOn,
    email: '', phoneNumber: '', passportNumber: '', passportCountry: '', passportExpiry: '',
    existingId: p.id, kept: { email: p.emailMasked, phone: p.phoneMasked, passport: p.passportMasked },
  };
}
const formFor = (v: BookingView) => (v.passengers.length === v.passengersRequired.length ? v.passengers.map(fromSaved) : v.passengersRequired.map(empty));

const TEST_CARDS = [
  { token: 'sim_card_ok', label: 'Test card · approves', hint: 'Booking completes' },
  { token: 'sim_card_declined', label: 'Test card · declined', hint: 'Bank says no; nothing booked' },
  { token: 'sim_card_auth_timeout', label: 'Test card · slow bank', hint: 'Gateway times out, then recovers' },
  { token: 'sim_card_capture_fails', label: 'Test card · capture fails', hint: 'Reservation held, payment retried, support alerted' },
  { token: 'sim_card_capture_recovers', label: 'Test card · capture recovers', hint: 'Capture fails once, succeeds on automatic retry' },
];

// Fictitious sample identities for the sandbox. Never real people or documents.
function samplePassenger(type: PassengerInput['type'], i: number): PaxForm {
  const year = type === 'adult' ? 1985 + i : type === 'child' ? 2018 : 2026;
  return {
    type, title: type === 'adult' ? (i % 2 ? 'mr' : 'ms') : 'miss', givenName: ['Testa', 'Sandor', 'Mila', 'Nuri'][i % 4]!, familyName: 'Sandboxova',
    gender: i % 2 ? 'm' : 'f', bornOn: `${year}-0${(i % 8) + 1}-15`, email: `traveller${i + 1}@example.com`, phoneNumber: `+97150000000${i + 1}`,
    passportNumber: `T${String(1234560 + i)}`, passportCountry: 'AE', passportExpiry: '2032-12-31',
  };
}
const empty = (type: PassengerInput['type']): PaxForm => ({ type, title: type === 'adult' ? 'mr' : 'miss', givenName: '', familyName: '', gender: 'm', bornOn: '', email: '', phoneNumber: '', passportNumber: '', passportCountry: 'AE', passportExpiry: '' });

function Book() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [b, setB] = useState<BookingView | null>(null);
  const [quote, setQuote] = useState<QuoteResult | null>(null);
  const [pax, setPax] = useState<PaxForm[]>([]);
  const [step, setStep] = useState<'passengers' | 'review'>('passengers');
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [agree, setAgree] = useState(false);
  const [card, setCard] = useState('sim_card_ok');
  const [result, setResult] = useState<ApproveResult | null>(null);
  const [priceChange, setPriceChange] = useState<{ from: { amountMinor: number; currency: string }; to: { amountMinor: number; currency: string } } | null>(null);
  const idem = useRef<string>(newIdempotencyKey());

  const doQuote = useCallback(async () => {
    const q = await api<QuoteResult>('POST', `/bookings/${id}/quote`);
    setQuote(q);
    setB(q.booking);
    setPriceChange(q.priceChanged);
    setStep('review');
    setAgree(false);
    idem.current = newIdempotencyKey();
  }, [id]);

  useEffect(() => {
    api<BookingView>('GET', `/bookings/${id}`)
      .then(async (v) => {
        setB(v);
        if (v.status === 'DRAFT') setPax(formFor(v));
        else if (v.status === 'PRICED') { setPax(formFor(v)); await doQuote().catch(() => setStep('passengers')); }
        else router.replace(`/bookings/${id}`);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load this booking.'));
  }, [id, router, doQuote]);

  const savePassengers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!b) return;
    setBusy(true); setError(null); setProblems({});
    try {
      const passengers = pax.map((p) => {
        const keepPassport = !!p.existingId && !p.passportNumber;
        return {
          type: p.type, title: p.title, givenName: p.givenName, familyName: p.familyName, gender: p.gender, bornOn: p.bornOn, email: p.email, phoneNumber: p.phoneNumber.replace(/\s/g, ''),
          ...(p.existingId ? { existingPassengerId: p.existingId } : {}),
          ...(!keepPassport && (b.offer.passengerIdentityDocumentsRequired || p.passportNumber) ? { passport: { number: p.passportNumber.toUpperCase(), issuingCountry: p.passportCountry.toUpperCase(), expiresOn: p.passportExpiry } } : {}),
        };
      });
      await api('PUT', `/bookings/${id}/passengers`, { passengers });
      await doQuote();
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        const d = err.details as { problems?: Record<string, string[]> } | undefined;
        if (d?.problems) setProblems(d.problems);
        if (err.code === 'OFFER_UNAVAILABLE' || err.status === 410) setError(`${err.message} Your card has not been charged.`);
      } else setError('Could not save passengers.');
    } finally {
      setBusy(false);
    }
  };

  const approve = async () => {
    if (!quote) return;
    setBusy(true); setError(null);
    try {
      const r = await api<ApproveResult>('POST', `/bookings/${id}/approve`, { approvalToken: quote.approvalToken, paymentMethodToken: card }, { 'Idempotency-Key': idem.current });
      setB(r.booking);
      if (r.outcome === 'payment_declined') {
        await doQuote();
        setError(r.message);
      } else {
        setResult(r);
        router.push(`/bookings/${id}?new=1`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PRICE_CHANGED') {
        setError('The airline changed the price just before payment. Nothing was charged. Please review the new price.');
        await doQuote().catch(() => {});
      } else if (err instanceof ApiError && err.status === 410) {
        setError(`${err.message} Nothing was charged.`);
      } else if (err instanceof ApiError && err.code === 'REQUEST_IN_PROGRESS') {
        router.push(`/bookings/${id}`);
      } else {
        setError(err instanceof ApiError ? err.message : 'Something went wrong. Check My bookings before trying again; you will not be charged twice.');
      }
    } finally {
      setBusy(false);
    }
  };

  if (error && !b) return <ErrorNote>{error}</ErrorNote>;
  if (!b) return <p className="py-20 text-center text-sm text-muted">Loading booking…</p>;
  const upd = (i: number, k: keyof PaxForm, v: string) => setPax((p) => p.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_340px]">
      <div>
        <PageTitle kicker={`Booking ${b.reference}`} title={step === 'passengers' ? 'Who is travelling?' : 'Review and approve'}>
          {step === 'passengers' ? 'Enter names exactly as they appear on each passport.' : 'Check everything carefully. We only book and charge after you approve.'}
        </PageTitle>
        <ol className="mb-6 flex gap-2 text-xs font-semibold">
          {['Flight', 'Passengers', 'Review & pay', 'Confirmation'].map((s, i) => {
            const cur = step === 'passengers' ? 1 : 2;
            return <li key={s} className={`rounded-full px-3 py-1 ${i < cur ? 'bg-ok-soft text-ok' : i === cur ? 'bg-ink text-paper' : 'bg-line/60 text-muted'}`}>{s}</li>;
          })}
        </ol>
        {error && <div className="mb-4"><ErrorNote>{error}</ErrorNote></div>}

        {step === 'passengers' && (
          <form onSubmit={savePassengers} className="space-y-5" noValidate>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <InfoNote tone="warn">Sandbox: use made-up test details only, never a real passport.</InfoNote>
              <button type="button" className="btn-ghost" onClick={() => setPax(b.passengersRequired.map(samplePassenger))}>Fill with sample test passengers</button>
            </div>
            {pax.map((p, i) => (
              <fieldset key={i} className="card grid gap-3 p-5 sm:grid-cols-6" data-testid="passenger-form">
                <legend className="px-1 font-display text-lg font-semibold">Passenger {i + 1} · {PAX_LABEL[p.type]}</legend>
                {problems[String(i)] && <div className="sm:col-span-6"><ErrorNote>{problems[String(i)]!.join(' ')}</ErrorNote></div>}
                <label className="sm:col-span-1"><span className="label">Title</span>
                  <select className="field" value={p.title} onChange={(e) => upd(i, 'title', e.target.value)}>{['mr', 'ms', 'mrs', 'miss', 'dr'].map((t) => <option key={t} value={t}>{t[0]!.toUpperCase() + t.slice(1)}</option>)}</select>
                </label>
                <label className="sm:col-span-2"><span className="label">Given names</span><input aria-label={`Passenger ${i + 1} given names`} className="field" value={p.givenName} onChange={(e) => upd(i, 'givenName', e.target.value)} autoComplete="off" /></label>
                <label className="sm:col-span-3"><span className="label">Surname</span><input aria-label={`Passenger ${i + 1} surname`} className="field" value={p.familyName} onChange={(e) => upd(i, 'familyName', e.target.value)} autoComplete="off" /></label>
                <label className="sm:col-span-2"><span className="label">Date of birth</span><input aria-label={`Passenger ${i + 1} date of birth`} type="date" className="field" value={p.bornOn} onChange={(e) => upd(i, 'bornOn', e.target.value)} /></label>
                <label className="sm:col-span-1"><span className="label">Gender</span><select className="field" value={p.gender} onChange={(e) => upd(i, 'gender', e.target.value)}><option value="m">M</option><option value="f">F</option></select></label>
                <label className="sm:col-span-3"><span className="label">Email</span><input aria-label={`Passenger ${i + 1} email`} type="email" className="field" placeholder={p.kept ? `Unchanged (${p.kept.email})` : ''} value={p.email} onChange={(e) => upd(i, 'email', e.target.value)} autoComplete="off" /></label>
                <label className="sm:col-span-2"><span className="label">Mobile</span><input aria-label={`Passenger ${i + 1} mobile`} className="field" placeholder={p.kept ? `Unchanged (${p.kept.phone})` : '+971501234567'} value={p.phoneNumber} onChange={(e) => upd(i, 'phoneNumber', e.target.value)} autoComplete="off" /></label>
                <label className="sm:col-span-2"><span className="label">Passport number</span><input aria-label={`Passenger ${i + 1} passport number`} className="field uppercase" placeholder={p.kept?.passport ? `Unchanged (${p.kept.passport})` : ''} value={p.passportNumber} onChange={(e) => upd(i, 'passportNumber', e.target.value)} autoComplete="off" /></label>
                <label className="sm:col-span-1"><span className="label">Issued by</span><input aria-label={`Passenger ${i + 1} passport country`} maxLength={2} className="field uppercase" value={p.passportCountry} onChange={(e) => upd(i, 'passportCountry', e.target.value)} /></label>
                <label className="sm:col-span-1"><span className="label">Expires</span><input aria-label={`Passenger ${i + 1} passport expiry`} type="date" className="field" value={p.passportExpiry} onChange={(e) => upd(i, 'passportExpiry', e.target.value)} /></label>
              </fieldset>
            ))}
            {pax.some((p) => p.existingId) && <p className="text-xs text-ink-soft" data-testid="edit-hint">Fields marked “Unchanged” keep the details you entered before. To change a passport, type the full passport number, country and expiry again.</p>}
            <p className="text-xs text-muted">Passport, email and phone are encrypted when saved and shown masked afterwards. They are deleted 30 days after your trip.</p>
            <button className="btn-primary" disabled={busy}>{busy ? 'Checking price with the airline…' : 'Continue to review'}</button>
          </form>
        )}

        {step === 'review' && quote && (
          <div className="space-y-5">
            {priceChange && (
              <InfoNote tone="warn">The airline&rsquo;s price changed from <b>{money(priceChange.from)}</b> to <b>{money(priceChange.to)}</b>. Please confirm the new price below.</InfoNote>
            )}
            <section className="card p-5"><h2 className="mb-4 font-display text-lg font-semibold">Flights</h2><SegmentDetails offer={b.offer} /></section>
            <section className="card p-5">
              <div className="mb-3 flex items-center justify-between"><h2 className="font-display text-lg font-semibold">Passengers</h2><button className="text-sm underline" onClick={() => { setPax(formFor(b)); setStep('passengers'); }}>Edit</button></div>
              <ul className="divide-y divide-line text-sm" data-testid="review-passengers">
                {b.passengers.map((p) => (
                  <li key={p.id} className="grid gap-1 py-2 sm:grid-cols-3">
                    <span className="font-semibold uppercase">{p.title} {p.givenName} {p.familyName}</span>
                    <span className="text-ink-soft">Born {p.bornOn} · {PAX_LABEL[p.type]}</span>
                    <span className="text-ink-soft">Passport {p.passportMasked ?? '—'} · {p.emailMasked}</span>
                  </li>
                ))}
              </ul>
            </section>
            <section className="card space-y-4 p-5">
              <h2 className="font-display text-lg font-semibold">Payment (simulated)</h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {TEST_CARDS.map((c) => (
                  <label key={c.token} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${card === c.token ? 'border-ink' : 'border-line'}`}>
                    <input type="radio" name="card" value={c.token} checked={card === c.token} onChange={() => setCard(c.token)} className="mt-1" />
                    <span><span className="font-semibold">{c.label}</span><br /><span className="text-xs text-muted">{c.hint}</span></span>
                  </label>
                ))}
              </div>
              <label className="flex items-start gap-3 rounded-xl bg-paper p-3 text-sm">
                <input type="checkbox" aria-label="I approve" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-1" />
                <span>I confirm the passenger names match their passports, I accept the fare rules (<i>{b.offer.conditions.summary}</i>), and I approve a {b.testMode ? 'simulated ' : ''}charge of <b>{money(b.price?.total)}</b>{b.testMode ? ' (sandbox: no money will be charged)' : ''}.</span>
              </label>
              <button className="btn-gold w-full !py-3 text-base" disabled={!agree || busy} onClick={approve} data-testid="approve-button">
                {busy ? 'Confirming…' : b.testMode ? `Approve simulated payment of ${money(b.price?.total)}` : `Approve and pay ${money(b.price?.total)}`}
              </button>
              <p className="text-center text-xs text-muted">Price held until {quote.booking.quoteExpiresAt ? new Date(quote.booking.quoteExpiresAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'}. {b.testMode ? 'Sandbox: simulated payment only, no real ticket is issued.' : 'Your card is only charged once the airline confirms.'}</p>
            </section>
          </div>
        )}
        {result && <p className="mt-4 text-sm text-muted" aria-live="polite">{result.message} Opening your booking…</p>}
      </div>

      <aside className="card h-fit space-y-4 p-5 lg:sticky lg:top-32">
        <h2 className="font-display text-lg font-semibold">Your trip</h2>
        {b.offer.slices.map((s, i) => <SliceRow key={i} slice={s} />)}
        <dl className="space-y-1 border-t border-line pt-3 text-sm">
          <div className="flex justify-between"><dt className="text-ink-soft">Airline fare</dt><dd>{money(b.price?.offerTotal ?? b.offer.totalAmount)}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-soft">Service fee</dt><dd>{money(b.price?.serviceFee ?? { amountMinor: 0, currency: b.offer.totalAmount.currency })}</dd></div>
          <div className="flex justify-between border-t border-line pt-2 text-base font-semibold"><dt>Total</dt><dd data-testid="summary-total">{money(b.price?.total ?? b.offer.totalAmount)}</dd></div>
        </dl>
        <Link href="/bookings" className="block text-center text-xs text-muted underline">Save and finish later</Link>
      </aside>
    </div>
  );
}

export default function BookPage() {
  return <RequireSession><Book /></RequireSession>;
}
