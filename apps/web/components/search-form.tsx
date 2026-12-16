'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export interface SearchParamsShape { origin: string; destination: string; departureDate: string; returnDate?: string; adults: number; children: number; infants: number; cabinClass: string }

export function SearchForm({ initial, compact }: { initial?: Partial<SearchParamsShape>; compact?: boolean }) {
  const router = useRouter();
  const [f, setF] = useState<SearchParamsShape>({ origin: 'DXB', destination: '', departureDate: '', returnDate: '', adults: 1, children: 0, infants: 0, cabinClass: 'economy', ...initial });
  const [trip, setTrip] = useState<'one_way' | 'return'>(initial?.returnDate ? 'return' : 'one_way');
  const set = (k: keyof SearchParamsShape, v: string | number) => setF((p) => ({ ...p, [k]: v }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = new URLSearchParams({ origin: f.origin.toUpperCase(), destination: f.destination.toUpperCase(), departureDate: f.departureDate, adults: String(f.adults), children: String(f.children), infants: String(f.infants), cabinClass: f.cabinClass });
    if (trip === 'return' && f.returnDate) q.set('returnDate', f.returnDate);
    router.push(`/search?${q}`);
  };
  return (
    <form onSubmit={submit} className={`card grid gap-3 p-4 ${compact ? 'md:grid-cols-8' : 'md:grid-cols-4'}`} aria-label="Flight search">
      <div className={`flex gap-2 text-sm ${compact ? 'md:col-span-8' : 'md:col-span-4'}`}>
        {(['one_way', 'return'] as const).map((t) => (
          <button type="button" key={t} onClick={() => setTrip(t)} className={`rounded-full px-3 py-1 ${trip === t ? 'bg-ink text-paper' : 'bg-paper text-ink-soft'}`}>{t === 'one_way' ? 'One way' : 'Return'}</button>
        ))}
      </div>
      <label className={compact ? 'md:col-span-1' : ''}><span className="label">From</span><input aria-label="From" required maxLength={3} minLength={3} className="field uppercase" placeholder="DXB" value={f.origin} onChange={(e) => set('origin', e.target.value)} /></label>
      <label className={compact ? 'md:col-span-1' : ''}><span className="label">To</span><input aria-label="To" required maxLength={3} minLength={3} className="field uppercase" placeholder="MAA" value={f.destination} onChange={(e) => set('destination', e.target.value)} /></label>
      <label className={compact ? 'md:col-span-2' : ''}><span className="label">Depart</span><input aria-label="Depart" required type="date" className="field" value={f.departureDate} onChange={(e) => set('departureDate', e.target.value)} /></label>
      <label className={compact ? 'md:col-span-2' : ''}><span className="label">Return</span><input aria-label="Return" type="date" disabled={trip !== 'return'} required={trip === 'return'} className="field" value={f.returnDate ?? ''} onChange={(e) => set('returnDate', e.target.value)} /></label>
      <label><span className="label">Adults</span><input aria-label="Adults" type="number" min={1} max={9} className="field" value={f.adults} onChange={(e) => set('adults', Number(e.target.value))} /></label>
      <label><span className="label">Children</span><input aria-label="Children" type="number" min={0} max={8} className="field" value={f.children} onChange={(e) => set('children', Number(e.target.value))} /></label>
      {!compact && <label><span className="label">Infants</span><input aria-label="Infants" type="number" min={0} max={4} className="field" value={f.infants} onChange={(e) => set('infants', Number(e.target.value))} /></label>}
      {!compact && (
        <label><span className="label">Cabin</span>
          <select aria-label="Cabin" className="field" value={f.cabinClass} onChange={(e) => set('cabinClass', e.target.value)}>
            <option value="economy">Economy</option><option value="premium_economy">Premium economy</option><option value="business">Business</option><option value="first">First</option>
          </select>
        </label>
      )}
      <button className={`btn-gold self-end ${compact ? 'md:col-span-8' : 'md:col-span-4'}`} type="submit">Search sandbox flights</button>
    </form>
  );
}
