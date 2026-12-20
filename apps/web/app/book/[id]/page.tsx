'use client';
import { ageOnDate } from '@afb/shared';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { baggageText, changeText, SegmentDetails, SliceRow } from '@/components/offer-card';
import { RequireSession } from '@/components/require-session';
import { ErrorNote, Loading, Notice, PageTitle } from '@/components/ui';
import { api, ApiError, type ApproveResult, type BookingView, type PassengerInput, type QuoteResult, newIdempotencyKey } from '@/lib/api';
import { money, PAX_LABEL } from '@/lib/format';

type PaxForm = {
  type: PassengerInput['type']; title: string; givenName: string; familyName: string; gender: string; bornOn: string; email: string; phoneNumber: string;
  passportNumber: string; passportCountry: string; passportExpiry: string;
  /** Set when editing a saved passenger: blank sensitive fields keep their stored (encrypted) values. */
  existingId?: string; kept?: { email: string; phone: string; passport: string | null };
};
type Field = 'givenName' | 'familyName' | 'bornOn' | 'email' | 'phoneNumber' | 'passportNumber' | 'passportCountry' | 'passportExpiry';
type FieldErrors = Array<Partial<Record<Field, string>> & { general?: string[] }>;

const FIELD_LABEL: Record<Field, string> = {
  givenName: 'Given names', familyName: 'Surname', bornOn: 'Date of birth', email: 'Email', phoneNumber: 'Mobile number',
  passportNumber: 'Passport number', passportCountry: 'Issuing country', passportExpiry: 'Passport expiry date',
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
  { token: 'sim_card_ok', label: 'Test card · approves', hint: 'The booking completes.' },
  { token: 'sim_card_declined', label: 'Test card · declined', hint: 'The bank says no. Nothing is booked or charged.' },
  { token: 'sim_card_auth_timeout', label: 'Test card · slow bank', hint: 'The payment check times out, then recovers.' },
  { token: 'sim_card_capture_fails', label: 'Test card · capture fails', hint: 'Test booking held in the sandbox only, simulated payment not completed, support alerted.' },
  { token: 'sim_card_capture_recovers', label: 'Test card · capture recovers', hint: 'Payment fails once, then succeeds on an automatic retry.' },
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

/** Checks the form before sending, with the same rules the API applies, in plain language. */
function validate(pax: PaxForm[], b: BookingView): FieldErrors {
  const first = b.offer.slices[0]!.segments[0]!.departingAt.slice(0, 10);
  const lastSlice = b.offer.slices[b.offer.slices.length - 1]!;
  const last = lastSlice.segments[lastSlice.segments.length - 1]!.arrivingAt.slice(0, 10);
  const name = /^[A-Za-z][A-Za-z' -]*$/;
  return pax.map((p) => {
    const e: FieldErrors[number] = {};
    for (const k of ['givenName', 'familyName'] as const) {
      if (!p[k].trim()) e[k] = `Enter the ${k === 'givenName' ? 'given names' : 'surname'} exactly as printed in the passport.`;
      else if (!name.test(p[k].trim())) e[k] = 'Use Latin letters (A–Z) only, as printed in the passport. Spaces, hyphens and apostrophes are fine.';
    }
    if (!p.bornOn) e.bornOn = 'Enter the date of birth.';
    else {
      const age = ageOnDate(p.bornOn, first);
      if (age < 0) e.bornOn = 'The date of birth is after the travel date.';
      else if (p.type === 'adult' && age < 12) e.bornOn = 'Adults must be 12 or older on the travel date. Change the passenger type by searching again.';
      else if (p.type === 'child' && (age < 2 || age >= 12)) e.bornOn = 'Children must be aged 2–11 on the travel date.';
      else if (p.type === 'infant_without_seat' && age >= 2) e.bornOn = 'Lap infants must be under 2 on the travel date.';
    }
    const keep = !!p.existingId;
    if (!(keep && !p.email)) {
      if (!p.email.trim()) e.email = 'Enter an email address for booking updates.';
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim())) e.email = 'Enter a valid email address, for example name@example.com.';
    }
    if (!(keep && !p.phoneNumber)) {
      if (!p.phoneNumber.trim()) e.phoneNumber = 'Enter a mobile number.';
      else if (!/^\+[1-9]\d{6,14}$/.test(p.phoneNumber.replace(/\s/g, ''))) e.phoneNumber = 'Use international format with the country code, for example +971501234567.';
    }
    const keepPassport = keep && !p.passportNumber && !!p.kept?.passport;
    if (!keepPassport && (b.offer.passengerIdentityDocumentsRequired || p.passportNumber)) {
      if (!/^[A-Za-z0-9]{5,20}$/.test(p.passportNumber.trim())) e.passportNumber = 'Enter the passport number: 5–20 letters or digits, no spaces.';
      if (!/^[A-Za-z]{2}$/.test(p.passportCountry.trim())) e.passportCountry = 'Enter the 2-letter country code, for example AE.';
      if (!p.passportExpiry) e.passportExpiry = 'Enter the passport expiry date.';
      else if (p.passportExpiry <= last) e.passportExpiry = 'This passport expires before the end of the trip. Travellers need a passport valid beyond the return date.';
    }
    return e;
  });
}
const hasErrors = (e: FieldErrors) => e.some((x) => Object.keys(x).length > 0);

/** Turns the API's per-passenger problems ("email: Invalid email") into readable sentences. */
function readable(problem: string) {
  const [path, ...rest] = problem.split(': ');
  const msg = rest.join(': ');
  if (!msg) return problem;
  const key = path!.replace('passport.number', 'passportNumber').replace('passport.issuingCountry', 'passportCountry').replace('passport.expiresOn', 'passportExpiry') as Field;
  return `${FIELD_LABEL[key] ?? path}: ${msg}`;
}

function Steps({ current }: { current: number }) {
  const steps = ['Flight', 'Passengers', 'Review and approve', 'Confirmation'];
  return (
    <ol className="mb-6 flex flex-wrap gap-2 text-xs font-semibold" aria-label="Booking progress">
      {steps.map((s, i) => (
        <li key={s} aria-current={i === current ? 'step' : undefined}
          className={`rounded-full px-3 py-1.5 ${i < current ? 'bg-ok-soft text-ok' : i === current ? 'bg-ink text-paper' : 'bg-card text-ink-soft ring-1 ring-line'}`}>
          <span className="sr-only">{i < current ? 'Completed: ' : i === current ? 'Current step: ' : 'Next: '}</span>{i + 1}. {s}
        </li>
      ))}
    </ol>
  );
}

function Book() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [b, setB] = useState<BookingView | null>(null);
  const [quote, setQuote] = useState<QuoteResult | null>(null);
  const [pax, setPax] = useState<PaxForm[]>([]);
  const [step, setStep] = useState<'passengers' | 'review'>('passengers');
  const [error, setError] = useState<{ title?: string; text: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>([]);
  const [problems, setProblems] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [agree, setAgree] = useState(false);
  const [card, setCard] = useState('sim_card_ok');
  const [result, setResult] = useState<ApproveResult | null>(null);
  const [priceChange, setPriceChange] = useState<{ from: { amountMinor: number; currency: string }; to: { amountMinor: number; currency: string } } | null>(null);
  const idem = useRef<string>(newIdempotencyKey());
  const summaryRef = useRef<HTMLDivElement>(null);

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
      .catch((e) => setLoadError(e instanceof ApiError ? e.message : 'Could not load this booking. Check your connection and reload the page.'));
  }, [id, router, doQuote]);

  useEffect(() => {
    if (error || hasErrors(fieldErrors) || Object.keys(problems).length) summaryRef.current?.focus();
  }, [error, fieldErrors, problems]);

  const savePassengers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!b) return;
    setError(null); setProblems({});
    const errs = validate(pax, b);
    setFieldErrors(errs);
    if (hasErrors(errs)) return;
    setBusy(true);
    try {
      const passengers = pax.map((p) => {
        const keepPassport = !!p.existingId && !p.passportNumber;
        return {
          type: p.type, title: p.title, givenName: p.givenName.trim(), familyName: p.familyName.trim(), gender: p.gender, bornOn: p.bornOn, email: p.email.trim(), phoneNumber: p.phoneNumber.replace(/\s/g, ''),
          ...(p.existingId ? { existingPassengerId: p.existingId } : {}),
          ...(!keepPassport && (b.offer.passengerIdentityDocumentsRequired || p.passportNumber) ? { passport: { number: p.passportNumber.trim().toUpperCase(), issuingCountry: p.passportCountry.trim().toUpperCase(), expiresOn: p.passportExpiry } } : {}),
        };
      });
      await api('PUT', `/bookings/${id}/passengers`, { passengers });
      await doQuote();
      window.scrollTo({ top: 0 });
    } catch (err) {
      if (err instanceof ApiError) {
        const d = err.details as { problems?: Record<string, string[]> } | undefined;
        if (d?.problems) setProblems(d.problems);
        if (err.code === 'OFFER_UNAVAILABLE' || err.status === 410) setError({ title: 'This flight is no longer available', text: `${err.message} Nothing has been booked or charged. Please search again.` });
        else setError({ text: err.message });
      } else setError({ text: 'Could not save the passenger details. Check your connection and try again.' });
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
        setError({ title: 'Payment declined', text: `${r.message} Choose another test card below and approve again.` });
      } else {
        setResult(r);
        router.push(`/bookings/${id}?new=1`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PRICE_CHANGED') {
        setError({ title: 'The price changed', text: 'The airline changed the price just before payment. Nothing was charged. Please review the new price and approve again if you are happy with it.' });
        await doQuote().catch(() => {});
      } else if (err instanceof ApiError && err.status === 410) {
        setError({ title: 'This flight is no longer available', text: `${err.message} Nothing was charged. Please search again.` });
      } else if (err instanceof ApiError && err.code === 'REQUEST_IN_PROGRESS') {
        router.push(`/bookings/${id}`);
      } else if (err instanceof ApiError && (err.code === 'APPROVAL_EXPIRED' || err.code === 'NOT_READY_FOR_APPROVAL' || err.code === 'APPROVAL_INVALID')) {
        setError({ title: 'Please approve again', text: `${err.message} Nothing was charged.` });
        await doQuote().catch(() => {});
      } else {
        setError({ title: 'We could not confirm what happened', text: 'Please open My bookings to check the status before trying again. You will never be charged twice for the same approval.' });
      }
    } finally {
      setBusy(false);
    }
  };

  if (loadError) return <ErrorNote title="Booking not available">{loadError} <Link className="underline" href="/bookings">Go to My bookings</Link></ErrorNote>;
  if (!b) return <Loading>Loading booking…</Loading>;
  const upd = (i: number, k: keyof PaxForm, v: string) => {
    setPax((p) => p.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
    if (fieldErrors[i]?.[k as Field]) setFieldErrors((fe) => fe.map((x, j) => (j === i ? { ...x, [k]: undefined } : x)));
  };
  const allErrors = fieldErrors.flatMap((fe, i) => (Object.entries(fe) as Array<[Field, string | undefined]>).filter(([, v]) => typeof v === 'string' && v).map(([k, v]) => ({ i, k, v: v as string })));
  const fieldId = (i: number, k: Field) => `p${i}-${k}`;
  const input = (i: number, p: PaxForm, k: Field, label: string, opts: { hint?: string; type?: string; placeholder?: string; className?: string; upper?: boolean; maxLength?: number; inputMode?: 'email' | 'tel' | 'text' } = {}) => {
    const err = fieldErrors[i]?.[k];
    const hintId = `${fieldId(i, k)}-hint`;
    const errId = `${fieldId(i, k)}-err`;
    return (
      <div className={opts.className}>
        <label className="label" htmlFor={fieldId(i, k)}>{label}</label>
        <input id={fieldId(i, k)} aria-label={`Passenger ${i + 1} ${label.toLowerCase().replace(' (optional)', '')}`} type={opts.type ?? 'text'} inputMode={opts.inputMode} maxLength={opts.maxLength}
          className={`field ${opts.upper ? 'uppercase' : ''} ${err ? '!border-bad' : ''}`} placeholder={opts.placeholder} value={p[k]} onChange={(e) => upd(i, k, e.target.value)} autoComplete="off"
          aria-invalid={err ? true : undefined} aria-describedby={[opts.hint ? hintId : '', err ? errId : ''].filter(Boolean).join(' ') || undefined} />
        {opts.hint && <span id={hintId} className="hint">{opts.hint}</span>}
        {err && <span id={errId} className="field-error">{err}</span>}
      </div>
    );
  };
  const approvalUntil = quote?.approvalExpiresAt ? new Date(quote.approvalExpiresAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : null;
  const passportRequired = b.offer.passengerIdentityDocumentsRequired;

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_340px]">
      <div className="min-w-0">
        <PageTitle kicker={`Booking ${b.reference}`} title={step === 'passengers' ? 'Who is travelling?' : 'Review and approve'}>
          {step === 'passengers' ? 'Enter each passenger’s details exactly as they appear in their passport.' : 'Check every detail. Nothing is booked or paid until you approve below.'}
        </PageTitle>
        <Steps current={step === 'passengers' ? 1 : 2} />

        <div ref={summaryRef} tabIndex={-1} className="outline-none">
          {error && <div className="mb-4"><ErrorNote title={error.title}>{error.text}</ErrorNote></div>}
          {step === 'passengers' && allErrors.length > 0 && (
            <div className="mb-4" data-testid="form-error-summary">
              <ErrorNote title={`Please correct ${allErrors.length} ${allErrors.length === 1 ? 'detail' : 'details'} before continuing`}>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {allErrors.map((x) => <li key={`${x.i}-${x.k}`}><a className="underline" href={`#${fieldId(x.i, x.k)}`}>Passenger {x.i + 1}, {FIELD_LABEL[x.k].toLowerCase()}</a>: {x.v}</li>)}
                </ul>
              </ErrorNote>
            </div>
          )}
        </div>

        {step === 'passengers' && (
          <form onSubmit={savePassengers} className="space-y-5" noValidate>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Notice tone="warn">Sandbox: use made-up test details only, never a real passport.</Notice>
              <button type="button" className="btn-ghost shrink-0" onClick={() => { setPax(b.passengersRequired.map(samplePassenger)); setFieldErrors([]); }}>Fill with sample test passengers</button>
            </div>
            {pax.map((p, i) => (
              <fieldset key={i} className="card grid gap-4 p-4 sm:grid-cols-6 sm:p-5" data-testid="passenger-form">
                <legend className="px-1 font-display text-lg font-semibold">Passenger {i + 1} · {PAX_LABEL[p.type]}</legend>
                {problems[String(i)] && (
                  <div className="sm:col-span-6"><ErrorNote title="The airline rules were not met">{problems[String(i)]!.map(readable).join(' ')}</ErrorNote></div>
                )}
                <div className="sm:col-span-2">
                  <label className="label" htmlFor={`p${i}-title`}>Title</label>
                  <select id={`p${i}-title`} className="field" value={p.title} onChange={(e) => upd(i, 'title', e.target.value)}>{['mr', 'ms', 'mrs', 'miss', 'dr'].map((t) => <option key={t} value={t}>{t[0]!.toUpperCase() + t.slice(1)}</option>)}</select>
                </div>
                <div className="sm:col-span-2">
                  <label className="label" htmlFor={`p${i}-gender`}>Gender (as in passport)</label>
                  <select id={`p${i}-gender`} className="field" value={p.gender} onChange={(e) => upd(i, 'gender', e.target.value)}><option value="m">Male</option><option value="f">Female</option></select>
                </div>
                {input(i, p, 'bornOn', 'Date of birth', { type: 'date', className: 'sm:col-span-2' })}
                {input(i, p, 'givenName', 'Given names', { hint: 'First and middle names, as in the passport', className: 'sm:col-span-3' })}
                {input(i, p, 'familyName', 'Surname', { hint: 'Family name, as in the passport', className: 'sm:col-span-3' })}
                {input(i, p, 'email', 'Email', { type: 'email', inputMode: 'email', placeholder: p.kept ? `Unchanged (${p.kept.email})` : 'name@example.com', hint: 'For booking updates only', className: 'sm:col-span-3' })}
                {input(i, p, 'phoneNumber', 'Mobile number', { type: 'tel', inputMode: 'tel', placeholder: p.kept ? `Unchanged (${p.kept.phone})` : '+971501234567', hint: 'With country code', className: 'sm:col-span-3' })}
                {input(i, p, 'passportNumber', passportRequired ? 'Passport number' : 'Passport number (optional)', { upper: true, placeholder: p.kept?.passport ? `Unchanged (${p.kept.passport})` : '', className: 'sm:col-span-2' })}
                {input(i, p, 'passportCountry', 'Issuing country', { upper: true, maxLength: 2, hint: '2-letter code, e.g. AE', className: 'sm:col-span-2' })}
                {input(i, p, 'passportExpiry', 'Passport expiry date', { type: 'date', hint: 'Must be after the end of the trip', className: 'sm:col-span-2' })}
              </fieldset>
            ))}
            {pax.some((p) => p.existingId) && <p className="text-sm text-ink-soft" data-testid="edit-hint">Fields marked “Unchanged” keep the details you entered before. To change a passport, type the full passport number, country and expiry again.</p>}
            <p className="text-sm text-ink-soft">Passport, email and phone are encrypted when saved and shown masked afterwards. They are deleted 30 days after the trip.</p>
            <button className="btn-primary w-full sm:w-auto" disabled={busy}>{busy ? 'Checking the latest price…' : 'Continue to review'}</button>
          </form>
        )}

        {step === 'review' && quote && (
          <div className="space-y-5">
            {priceChange && (
              <Notice tone="warn" title="The airline changed the price" live>
                The total went from <b>{money(priceChange.from)}</b> to <b>{money(priceChange.to)}</b>. Nothing has been charged. Approve below only if you accept the new price.
              </Notice>
            )}
            <section className="card p-4 sm:p-5" aria-labelledby="rv-flights">
              <h2 id="rv-flights" className="section-title mb-4">1. Flights</h2>
              <SegmentDetails offer={b.offer} />
            </section>
            <section className="card p-4 sm:p-5" aria-labelledby="rv-pax">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id="rv-pax" className="section-title">2. Passengers</h2>
                <button className="btn-ghost !min-h-10" onClick={() => { setPax(formFor(b)); setStep('passengers'); }} aria-label="Edit passenger details">Edit</button>
              </div>
              <ul className="divide-y divide-line text-sm" data-testid="review-passengers">
                {b.passengers.map((p) => (
                  <li key={p.id} className="grid gap-1 py-2.5 sm:grid-cols-3">
                    <span className="font-semibold uppercase">{p.title} {p.givenName} {p.familyName}</span>
                    <span className="text-ink-soft">{PAX_LABEL[p.type]} · born {p.bornOn}</span>
                    <span className="text-ink-soft">Passport {p.passportMasked ?? 'not needed'} · {p.emailMasked}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-ink-soft">Check names against each passport. Passport and contact details are shown masked for your security.</p>
            </section>
            <section className="card p-4 sm:p-5" aria-labelledby="rv-price">
              <h2 id="rv-price" className="section-title mb-3">3. Fare and price</h2>
              <dl className="space-y-1.5 text-sm">
                <div className="flex justify-between gap-4"><dt className="text-ink-soft">Base fare</dt><dd className="tabular-nums">{money(b.offer.baseAmount)}</dd></div>
                <div className="flex justify-between gap-4"><dt className="text-ink-soft">Taxes and airline fees</dt><dd className="tabular-nums">{money(b.offer.taxAmount)}</dd></div>
                <div className="flex justify-between gap-4"><dt className="text-ink-soft">Service fee</dt><dd className="tabular-nums">{money(b.price?.serviceFee ?? { amountMinor: 0, currency: b.offer.totalAmount.currency })}</dd></div>
                <div className="flex justify-between gap-4 border-t border-line pt-2 text-base font-semibold"><dt>Total for {b.passengers.length} passenger{b.passengers.length === 1 ? '' : 's'}</dt><dd className="tabular-nums" data-testid="review-total">{money(b.price?.total)}</dd></div>
              </dl>
              <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
                <li>{baggageText(b.offer)}</li><li>{b.offer.conditions.refundable ? 'Refundable' : 'Non-refundable'}</li><li>{changeText(b.offer)}</li>
              </ul>
            </section>
            <section className="card space-y-4 p-4 sm:p-5" aria-labelledby="rv-pay">
              <h2 id="rv-pay" className="section-title">4. Payment method (simulated)</h2>
              <fieldset>
                <legend className="mb-2 text-sm text-ink-soft">Sandbox test cards decide what the simulated bank does. No real card is used.</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {TEST_CARDS.map((c) => (
                    <label key={c.token} className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${card === c.token ? 'border-ink ring-1 ring-ink' : 'border-line-strong'}`}>
                      <input type="radio" name="card" value={c.token} checked={card === c.token} onChange={() => setCard(c.token)} className="mt-0.5" />
                      <span><span className="font-semibold">{c.label}</span><br /><span className="text-xs text-ink-soft">{c.hint}</span></span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </section>
            <section className="card space-y-4 border-ink p-4 sm:p-5" aria-labelledby="rv-approve">
              <h2 id="rv-approve" className="section-title">5. Your approval</h2>
              <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-paper p-3 text-sm">
                <input type="checkbox" aria-label="I approve" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5" />
                <span>I confirm the passenger names match their passports, I accept the fare rules (<i>{b.offer.conditions.summary}</i>), and I approve a {b.testMode ? 'simulated ' : ''}payment of <b>{money(b.price?.total)}</b>{b.testMode ? ' (sandbox: no money will be charged)' : ''}.</span>
              </label>
              <button className="btn-gold w-full !min-h-12 text-base" disabled={!agree || busy} onClick={approve} data-testid="approve-button" aria-describedby="approve-note">
                {busy ? 'Confirming…' : b.testMode ? `Approve simulated payment of ${money(b.price?.total)}` : `Approve and pay ${money(b.price?.total)}`}
              </button>
              <div id="approve-note" className="space-y-1 text-xs text-ink-soft">
                <p>{agree ? 'Pressing the button sends your one-time approval.' : 'Tick the box above to enable the button.'} {approvalUntil && <>This approval is valid until {approvalUntil} and can be used once. If the passengers or the price change, you will be asked to approve again.</>}</p>
                <p>{b.testMode ? 'Sandbox: simulated payment only. No real ticket is issued and no money is charged.' : 'Your card is only charged once the airline confirms.'}</p>
              </div>
            </section>
          </div>
        )}
        {result && <p className="mt-4 text-sm text-ink-soft" role="status">{result.message} Opening your booking…</p>}
      </div>

      <aside className="card h-fit space-y-4 p-4 sm:p-5 lg:sticky lg:top-36" aria-label="Trip summary">
        <h2 className="section-title">Your trip</h2>
        {b.offer.slices.map((s, i) => <SliceRow key={i} slice={s} label={i === 0 ? 'Outbound' : 'Return'} />)}
        <dl className="space-y-1 border-t border-line pt-3 text-sm">
          <div className="flex justify-between"><dt className="text-ink-soft">Airline fare</dt><dd className="tabular-nums">{money(b.price?.offerTotal ?? b.offer.totalAmount)}</dd></div>
          <div className="flex justify-between"><dt className="text-ink-soft">Service fee</dt><dd className="tabular-nums">{money(b.price?.serviceFee ?? { amountMinor: 0, currency: b.offer.totalAmount.currency })}</dd></div>
          <div className="flex justify-between border-t border-line pt-2 text-base font-semibold"><dt>Total</dt><dd data-testid="summary-total" className="tabular-nums">{money(b.price?.total ?? b.offer.totalAmount)}</dd></div>
        </dl>
        <Link href="/bookings" className="btn-link w-full justify-center">Save and finish later</Link>
      </aside>
    </div>
  );
}

export default function BookPage() {
  return <RequireSession><Book /></RequireSession>;
}
