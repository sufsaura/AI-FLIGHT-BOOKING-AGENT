'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { OfferCard } from '@/components/offer-card';
import { RequireSession } from '@/components/require-session';
import { SearchForm } from '@/components/search-form';
import { ErrorNote, PageTitle } from '@/components/ui';
import { api, ApiError, type BookingView, type RankedOffer } from '@/lib/api';
import { airlines, date, duration, money, stops, stopsLabel, time } from '@/lib/format';

type Sort = 'best' | 'price' | 'duration' | 'departure_time';

function Results() {
  const params = useSearchParams();
  const router = useRouter();
  const origin = params.get('origin');
  const destination = params.get('destination');
  const departureDate = params.get('departureDate');
  const hasQuery = !!(origin && destination && departureDate);
  const initial = {
    origin: origin ?? 'DXB', destination: destination ?? '', departureDate: departureDate ?? '', returnDate: params.get('returnDate') ?? '',
    adults: Number(params.get('adults') ?? 1), children: Number(params.get('children') ?? 0), infants: Number(params.get('infants') ?? 0), cabinClass: params.get('cabinClass') ?? 'economy',
  };
  const [searchId, setSearchId] = useState<string | null>(null);
  const [results, setResults] = useState<RankedOffer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sortBy, setSortBy] = useState<Sort>('best');
  const [directOnly, setDirectOnly] = useState(false);
  const [bag, setBag] = useState(false);
  const [maxPrice, setMaxPrice] = useState('');
  const [compare, setCompare] = useState<string[]>([]);
  const [booking, setBooking] = useState<string | null>(null);
  const key = params.toString();

  useEffect(() => {
    if (!hasQuery) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setResults(null);
    setCompare([]);
    api<{ searchId: string; results: RankedOffer[] }>('POST', '/flights/search', {
      origin: initial.origin, destination: initial.destination, departureDate: initial.departureDate, returnDate: initial.returnDate || undefined,
      passengers: { adults: initial.adults, children: initial.children, infants: initial.infants }, cabinClass: initial.cabinClass,
    })
      .then((r) => { if (!cancelled) { setSearchId(r.searchId); setResults(r.results); } })
      .catch((e) => !cancelled && setError(e instanceof ApiError ? (e.details ? `${e.message} Please check the airports, dates and passengers.` : e.message) : 'Search failed.'))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (!searchId) return;
    const currency = results?.[0]?.offer.totalAmount.currency ?? 'AED';
    const max = Number(maxPrice);
    api<{ results: RankedOffer[] }>('POST', `/flights/searches/${searchId}/compare`, {
      sortBy, directOnly, requireCheckedBag: bag, maxPriceMinor: max > 0 ? Math.round(max * (currency === 'KWD' ? 1000 : 100)) : undefined,
    }).then((r) => setResults(r.results)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchId, sortBy, directOnly, bag, maxPrice]);

  const compared = useMemo(() => (results ?? []).filter((r) => compare.includes(r.offer.id)), [results, compare]);
  const toggle = (id: string) => setCompare((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length >= 3 ? c : [...c, id]));
  const book = async (offerId: string) => {
    setBooking(offerId);
    try {
      const b = await api<BookingView>('POST', '/bookings', { offerId });
      router.push(`/book/${b.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start the booking.');
      setBooking(null);
    }
  };

  return (
    <div>
      <PageTitle kicker="Search" title={hasQuery ? `${initial.origin} → ${initial.destination}` : 'Search flights'}>
        {hasQuery && <>{date(initial.departureDate)}{initial.returnDate ? ` – ${date(initial.returnDate)}` : ' · one way'} · {initial.adults + initial.children + initial.infants} passenger(s)</>}
      </PageTitle>
      <div className="mb-8"><SearchForm initial={initial} compact /></div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {loading && <p className="py-10 text-center text-sm text-muted" aria-live="polite">Searching airline offers…</p>}
      {results && (
        <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
          <aside className="card h-fit space-y-4 p-4 text-sm lg:sticky lg:top-32">
            <label className="block"><span className="label">Sort by</span>
              <select aria-label="Sort by" className="field" value={sortBy} onChange={(e) => setSortBy(e.target.value as Sort)}>
                <option value="best">Best overall</option><option value="price">Lowest price</option><option value="duration">Shortest</option><option value="departure_time">Earliest departure</option>
              </select>
            </label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={directOnly} onChange={(e) => setDirectOnly(e.target.checked)} /> Direct flights only</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={bag} onChange={(e) => setBag(e.target.checked)} /> Checked bag included</label>
            <label className="block"><span className="label">Max total price</span><input aria-label="Max total price" inputMode="decimal" className="field" placeholder="e.g. 1800" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value.replace(/[^0-9.]/g, ''))} /></label>
            <p className="text-xs text-muted">Tick up to 3 flights to compare side by side.</p>
          </aside>
          <div className="space-y-4">
            <p className="text-sm text-muted" data-testid="result-count">{results.length} option{results.length === 1 ? '' : 's'}</p>
            {compared.length >= 2 && <CompareTable items={compared} onBook={book} />}
            {results.length === 0 && <p className="card p-6 text-sm text-ink-soft">No flights match these filters. Try removing a filter or changing the date.</p>}
            {results.map((r) => (
              <OfferCard key={r.offer.id} offer={r.offer} tags={r.tags} onSelect={() => book(r.offer.id)} selectLabel={booking === r.offer.id ? 'Opening…' : 'Select'} busy={!!booking}
                compareChecked={compare.includes(r.offer.id)} onCompareToggle={() => toggle(r.offer.id)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function CompareTable({ items, onBook }: { items: RankedOffer[]; onBook: (id: string) => void }) {
  const rows: Array<[string, (r: RankedOffer) => React.ReactNode]> = [
    ['Airline', (r) => airlines(r.offer)],
    ['Total price', (r) => <b>{money(r.offer.totalAmount)}</b>],
    ['Departs', (r) => `${time(r.offer.slices[0]!.segments[0]!.departingAt)} ${r.offer.slices[0]!.origin}`],
    ['Journey time', (r) => r.offer.slices.map((s) => duration(s.durationMinutes)).join(' / ')],
    ['Stops', (r) => stopsLabel(stops(r.offer))],
    ['Checked bags', (r) => r.offer.baggage.checkedBags],
    ['Refundable', (r) => (r.offer.conditions.refundable ? 'Yes' : 'No')],
    ['Changes', (r) => (r.offer.conditions.changeable ? (r.offer.conditions.changePenalty ? `Fee ${money(r.offer.conditions.changePenalty)}` : 'Free') : 'Not allowed')],
  ];
  return (
    <div className="card overflow-x-auto p-4" data-testid="compare-table">
      <h2 className="mb-3 font-display text-lg font-semibold">Side-by-side</h2>
      <table className="w-full text-left text-sm">
        <tbody>
          {rows.map(([label, f]) => (
            <tr key={label} className="border-t border-line">
              <th className="py-2 pr-4 text-xs font-semibold uppercase tracking-wide text-muted">{label}</th>
              {items.map((r) => <td key={r.offer.id} className="py-2 pr-4">{f(r)}</td>)}
            </tr>
          ))}
          <tr className="border-t border-line"><th />{items.map((r) => <td key={r.offer.id} className="pt-3"><button className="btn-primary !py-1.5" onClick={() => onBook(r.offer.id)}>Select</button></td>)}</tr>
        </tbody>
      </table>
    </div>
  );
}

export default function SearchPage() {
  return <RequireSession><Suspense><Results /></Suspense></RequireSession>;
}
