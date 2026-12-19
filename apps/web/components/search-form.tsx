'use client';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { AIRPORTS } from '@/lib/airports';

export interface SearchParamsShape { origin: string; destination: string; departureDate: string; returnDate?: string; adults: number; children: number; infants: number; cabinClass: string }
type Errors = Partial<Record<'origin' | 'destination' | 'departureDate' | 'returnDate' | 'passengers', string>>;

const today = () => new Date().toISOString().slice(0, 10);

/** Client-side checks with plain-language messages. The API validates everything again. */
export function validateSearch(f: SearchParamsShape, trip: 'one_way' | 'return'): Errors {
  const e: Errors = {};
  if (!/^[A-Za-z]{3}$/.test(f.origin)) e.origin = 'Enter a 3-letter airport code, for example DXB.';
  if (!/^[A-Za-z]{3}$/.test(f.destination)) e.destination = 'Enter a 3-letter airport code, for example MAA.';
  if (!e.origin && !e.destination && f.origin.toUpperCase() === f.destination.toUpperCase()) e.destination = 'Choose a destination different from the departure airport.';
  if (!f.departureDate) e.departureDate = 'Choose a departure date.';
  else if (f.departureDate < today()) e.departureDate = 'The departure date is in the past.';
  if (trip === 'return') {
    if (!f.returnDate) e.returnDate = 'Choose a return date, or switch to one way.';
    else if (f.departureDate && f.returnDate < f.departureDate) e.returnDate = 'The return date must be on or after the departure date.';
  }
  if (f.adults < 1) e.passengers = 'At least one adult must travel.';
  else if (f.infants > f.adults) e.passengers = 'Each infant travels on an adult’s lap, so you need at least as many adults as infants.';
  else if (f.adults + f.children > 9) e.passengers = 'Online bookings are limited to 9 seated passengers.';
  return e;
}

export function SearchForm({ initial, compact }: { initial?: Partial<SearchParamsShape>; compact?: boolean }) {
  const router = useRouter();
  const uid = useId();
  const [f, setF] = useState<SearchParamsShape>({ origin: 'DXB', destination: '', departureDate: '', returnDate: '', adults: 1, children: 0, infants: 0, cabinClass: 'economy', ...initial });
  const [trip, setTrip] = useState<'one_way' | 'return'>(initial?.returnDate ? 'return' : 'one_way');
  const [errors, setErrors] = useState<Errors>({});
  const set = (k: keyof SearchParamsShape, v: string | number) => setF((p) => ({ ...p, [k]: v }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validateSearch(f, trip);
    setErrors(errs);
    if (Object.keys(errs).length) {
      const first = Object.keys(errs)[0] === 'passengers' ? 'adults' : Object.keys(errs)[0];
      document.getElementById(`${uid}-${first}`)?.focus();
      return;
    }
    const q = new URLSearchParams({ origin: f.origin.toUpperCase(), destination: f.destination.toUpperCase(), departureDate: f.departureDate, adults: String(f.adults), children: String(f.children), infants: String(f.infants), cabinClass: f.cabinClass });
    if (trip === 'return' && f.returnDate) q.set('returnDate', f.returnDate);
    router.push(`/search?${q}`);
  };
  const swap = () => setF((p) => ({ ...p, origin: p.destination, destination: p.origin }));
  const err = (k: keyof Errors) => errors[k] ? <span id={`${uid}-${k}-err`} className="field-error">{errors[k]}</span> : null;
  const a11y = (k: keyof Errors) => ({ 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': errors[k] ? `${uid}-${k}-err` : undefined });
  const count = (k: 'adults' | 'children' | 'infants', label: string, hint: string, min: number, max: number) => (
    <label className="block">
      <span className="label">{label}</span>
      <input id={`${uid}-${k}`} aria-label={label} type="number" inputMode="numeric" min={min} max={max} className="field" value={f[k]}
        onChange={(e) => set(k, Math.max(0, Number(e.target.value) || 0))} {...(k === 'adults' ? a11y('passengers') : {})} />
      <span className="hint">{hint}</span>
    </label>
  );
  return (
    <form onSubmit={submit} noValidate className="card space-y-4 p-4 sm:p-5" aria-label="Flight search">
      <fieldset>
        <legend className="sr-only">Trip type</legend>
        <div className="inline-flex rounded-full bg-paper p-1 text-sm" role="radiogroup" aria-label="Trip type">
          {(['one_way', 'return'] as const).map((t) => (
            <button type="button" role="radio" aria-checked={trip === t} key={t} onClick={() => setTrip(t)}
              className={`min-h-10 rounded-full px-4 font-semibold ${trip === t ? 'bg-ink text-paper' : 'text-ink-soft hover:text-ink'}`}>{t === 'one_way' ? 'One way' : 'Return'}</button>
          ))}
        </div>
      </fieldset>
      <div className={`grid gap-3 ${compact ? 'sm:grid-cols-[1fr_auto_1fr_1fr_1fr]' : 'sm:grid-cols-[1fr_auto_1fr]'}`}>
        <label className="block">
          <span className="label">From</span>
          <input id={`${uid}-origin`} aria-label="From" list={`${uid}-airports`} required maxLength={3} autoCapitalize="characters" className="field uppercase" placeholder="DXB" value={f.origin} onChange={(e) => set('origin', e.target.value.toUpperCase())} {...a11y('origin')} />
          {err('origin')}
        </label>
        <button type="button" onClick={swap} aria-label="Swap departure and destination" className="btn-ghost !min-h-11 !px-3 self-start sm:mt-6">⇄</button>
        <label className="block">
          <span className="label">To</span>
          <input id={`${uid}-destination`} aria-label="To" list={`${uid}-airports`} required maxLength={3} autoCapitalize="characters" className="field uppercase" placeholder="MAA" value={f.destination} onChange={(e) => set('destination', e.target.value.toUpperCase())} {...a11y('destination')} />
          {err('destination')}
        </label>
        {compact ? null : <span className="hidden" />}
        <label className={`block ${compact ? '' : 'sm:col-start-1'}`}>
          <span className="label">Depart</span>
          <input id={`${uid}-departureDate`} aria-label="Depart" required type="date" min={today()} className="field" value={f.departureDate} onChange={(e) => set('departureDate', e.target.value)} {...a11y('departureDate')} />
          {err('departureDate')}
        </label>
        <label className={`block ${compact ? '' : 'sm:col-start-3'}`}>
          <span className="label">Return {trip === 'one_way' && <span className="font-normal text-muted">(one way)</span>}</span>
          <input id={`${uid}-returnDate`} aria-label="Return" type="date" disabled={trip !== 'return'} min={f.departureDate || today()} required={trip === 'return'} className="field" value={trip === 'return' ? f.returnDate ?? '' : ''} onChange={(e) => set('returnDate', e.target.value)} {...a11y('returnDate')} />
          {err('returnDate')}
        </label>
      </div>
      <datalist id={`${uid}-airports`}>{AIRPORTS.map(([c, city]) => <option key={c} value={c}>{city}</option>)}</datalist>
      <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <legend className="sr-only">Passengers and cabin</legend>
        {count('adults', 'Adults', '12 and over', 1, 9)}
        {count('children', 'Children', 'Aged 2–11', 0, 8)}
        {count('infants', 'Infants', 'Under 2, on lap', 0, 4)}
        <label className="block"><span className="label">Cabin</span>
          <select aria-label="Cabin" className="field" value={f.cabinClass} onChange={(e) => set('cabinClass', e.target.value)}>
            <option value="economy">Economy</option><option value="premium_economy">Premium economy</option><option value="business">Business</option><option value="first">First</option>
          </select>
        </label>
        {errors.passengers && <span id={`${uid}-passengers-err`} className="field-error col-span-2 sm:col-span-4">{errors.passengers}</span>}
      </fieldset>
      <button className="btn-gold w-full" type="submit">Search sandbox flights</button>
    </form>
  );
}
