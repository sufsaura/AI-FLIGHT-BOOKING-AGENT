'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { baggageText, changeText, OfferCard } from '@/components/offer-card';
import { RequireSession } from '@/components/require-session';
import { SearchForm } from '@/components/search-form';
import { ErrorNote, Loading, Notice, PageTitle } from '@/components/ui';
import { api, ApiError, type BookingView, type RankedOffer } from '@/lib/api';
import { cityOf } from '@/lib/airports';
import { airlines, date, duration, money, stops, stopsLabel, time } from '@/lib/format';

type Sort = 'best' | 'price' | 'duration' | 'departure_time';
const SORT_LABEL: Record<Sort, string> = { best: 'Best overall', price: 'Lowest price', duration: 'Shortest journey', departure_time: 'Earliest departure' };
const CABIN: Record<string, string> = { economy: 'Economy', premium_economy: 'Premium economy', business: 'Business', first: 'First' };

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
  const pax = initial.adults + initial.children + initial.infants;
  const [searchId, setSearchId] = useState<string | null>(null);
  const [results, setResults] = useState<RankedOffer[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sortBy, setSortBy] = useState<Sort>('best');
  const [directOnly, setDirectOnly] = useState(false);
  const [bag, setBag] = useState(false);
  const [maxPrice, setMaxPrice] = useState('');
  const [compare, setCompare] = useState<string[]>([]);
  const [compareNote, setCompareNote] = useState<string | null>(null);
  const [booking, setBooking] = useState<string | null>(null);
  const [editing, setEditing] = useState(!hasQuery);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const tableRef = useRef<HTMLDivElement>(null);
  const key = params.toString();
  const activeFilters = [directOnly, bag, Number(maxPrice) > 0].filter(Boolean).length;

  useEffect(() => {
    if (!hasQuery) return;
    let cancelled = false;
    setLoading(true); setError(null); setResults(null); setCompare([]); setEditing(false);
    setDirectOnly(false); setBag(false); setMaxPrice(''); setSortBy('best');
    api<{ searchId: string; results: RankedOffer[] }>('POST', '/flights/search', {
      origin: initial.origin, destination: initial.destination, departureDate: initial.departureDate, returnDate: initial.returnDate || undefined,
      passengers: { adults: initial.adults, children: initial.children, infants: initial.infants }, cabinClass: initial.cabinClass,
    })
      .then((r) => { if (!cancelled) { setSearchId(r.searchId); setResults(r.results); setTotal(r.results.length); } })
      .catch((e) => {
        if (cancelled) return;
        setEditing(true);
        setError(e instanceof ApiError
          ? e.status >= 500 ? `${e.message} Your search details are kept below; try again in a moment.` : `${e.message}. Please check the airports, dates and passengers below and search again.`
          : 'The search could not be completed. Check your connection and try again.');
      })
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
    }).then((r) => setResults(r.results)).catch(() => setError('Could not apply the filters. Please try again.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchId, sortBy, directOnly, bag, maxPrice]);

  const compared = useMemo(() => compare.map((id) => (results ?? []).find((r) => r.offer.id === id)).filter((r): r is RankedOffer => !!r), [results, compare]);
  const toggle = (id: string) => setCompare((c) => {
    if (c.includes(id)) { setCompareNote(null); return c.filter((x) => x !== id); }
    if (c.length >= 3) { setCompareNote('You can compare up to 3 flights. Untick one to add another.'); return c; }
    setCompareNote(null);
    return [...c, id];
  });
  const clearFilters = () => { setDirectOnly(false); setBag(false); setMaxPrice(''); };
  const book = async (offerId: string) => {
    setBooking(offerId);
    try {
      const b = await api<BookingView>('POST', '/bookings', { offerId });
      router.push(`/book/${b.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? `${e.message} Nothing has been booked or charged.` : 'Could not start the booking. Nothing has been booked or charged.');
      setBooking(null);
    }
  };
  const place = (c: string) => (cityOf(c) ? `${cityOf(c)} (${c})` : c);

  return (
    <div>
      <PageTitle kicker="Search" title={hasQuery ? `${initial.origin} → ${initial.destination}` : 'Search flights'}>
        {hasQuery
          ? <>{place(initial.origin)} to {place(initial.destination)} · {date(initial.departureDate)}{initial.returnDate ? ` to ${date(initial.returnDate)}` : ' · one way'} · {pax} passenger{pax === 1 ? '' : 's'} · {CABIN[initial.cabinClass] ?? initial.cabinClass}</>
          : 'Enter your route and dates. Results come from fictitious sandbox airlines.'}
      </PageTitle>
      {hasQuery && !editing && (
        <button className="btn-ghost mb-6" onClick={() => setEditing(true)} aria-expanded={false}>Change search</button>
      )}
      {editing && <div className="mb-8"><SearchForm initial={initial} compact /></div>}
      {error && <div className="mb-6"><ErrorNote>{error}</ErrorNote></div>}
      {loading && <Loading>Searching sandbox airline offers…</Loading>}
      {results && (
        <div className="grid gap-6 lg:grid-cols-[250px_1fr] [&>*]:min-w-0">
          <div>
            <button className="btn-ghost w-full lg:hidden" aria-expanded={filtersOpen} aria-controls="filters" onClick={() => setFiltersOpen(!filtersOpen)}>
              Sort and filter{activeFilters ? ` (${activeFilters} active)` : ''}
            </button>
            <aside id="filters" aria-label="Sort and filter" className={`card mt-3 h-fit space-y-4 p-4 text-sm lg:sticky lg:top-36 lg:mt-0 lg:block ${filtersOpen ? 'block' : 'hidden'}`}>
              <label className="block"><span className="label">Sort by</span>
                <select aria-label="Sort by" className="field" value={sortBy} onChange={(e) => setSortBy(e.target.value as Sort)}>
                  {Object.entries(SORT_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              <fieldset className="space-y-1">
                <legend className="label">Filters</legend>
                <label className="check-row"><input type="checkbox" checked={directOnly} onChange={(e) => setDirectOnly(e.target.checked)} /> Direct flights only</label>
                <label className="check-row"><input type="checkbox" checked={bag} onChange={(e) => setBag(e.target.checked)} /> Checked bag included</label>
              </fieldset>
              <label className="block"><span className="label">Maximum total price ({results[0]?.offer.totalAmount.currency ?? 'AED'})</span>
                <input aria-label="Max total price" inputMode="decimal" className="field" placeholder="e.g. 1800" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value.replace(/[^0-9.]/g, ''))} />
                <span className="hint">For all {pax} passenger{pax === 1 ? '' : 's'}, taxes included.</span>
              </label>
              {activeFilters > 0 && <button className="btn-link" onClick={clearFilters}>Clear filters</button>}
              <p className="text-xs text-ink-soft">Tick “Compare” on up to 3 flights to see them side by side.</p>
            </aside>
          </div>
          <div className="space-y-4">
            <p className="text-sm text-ink-soft" data-testid="result-count" role="status">
              {results.length} option{results.length === 1 ? '' : 's'}{activeFilters ? ` of ${total} match your filters` : ''} · sorted by {SORT_LABEL[sortBy].toLowerCase()}
            </p>
            {compareNote && <Notice tone="warn" live>{compareNote}</Notice>}
            {compared.length >= 2 && <div ref={tableRef}><CompareTable items={compared} onBook={book} onClear={() => setCompare([])} /></div>}
            {compared.length === 1 && <p className="text-xs text-ink-soft" role="status">1 flight selected. Tick one more to compare.</p>}
            {results.length === 0 && (
              <Notice title="No flights match these filters">
                Try removing a filter or raising the maximum price. {activeFilters > 0 && <button className="btn-link !min-h-0" onClick={clearFilters}>Clear filters</button>}
              </Notice>
            )}
            {results.map((r) => (
              <OfferCard key={r.offer.id} offer={r.offer} tags={r.tags} onSelect={() => book(r.offer.id)} selectLabel={booking === r.offer.id ? 'Opening…' : 'Select'} busy={!!booking}
                compareChecked={compare.includes(r.offer.id)} onCompareToggle={() => toggle(r.offer.id)} />
            ))}
            <p className="text-xs text-ink-soft">All fares, times and baggage allowances above come from the sandbox flight provider (fictitious test airlines). Times are local to each airport.</p>
          </div>
        </div>
      )}
      {compared.length >= 2 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card p-3 shadow-lg lg:hidden">
          <button className="btn-primary w-full" onClick={() => tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>View comparison ({compared.length} flights)</button>
        </div>
      )}
    </div>
  );
}

function CompareTable({ items, onBook, onClear }: { items: RankedOffer[]; onBook: (id: string) => void; onClear: () => void }) {
  const cheapest = Math.min(...items.map((r) => r.offer.totalAmount.amountMinor));
  const fastest = Math.min(...items.map((r) => r.offer.slices.reduce((a, s) => a + s.durationMinutes, 0)));
  const rows: Array<[string, (r: RankedOffer) => React.ReactNode]> = [
    ['Total price', (r) => <b className={r.offer.totalAmount.amountMinor === cheapest ? 'text-ok' : ''}>{money(r.offer.totalAmount)}{r.offer.totalAmount.amountMinor === cheapest ? ' · lowest' : ''}</b>],
    ['Departs', (r) => `${time(r.offer.slices[0]!.segments[0]!.departingAt)} ${r.offer.slices[0]!.origin}`],
    ['Arrives', (r) => { const s = r.offer.slices[0]!; return `${time(s.segments[s.segments.length - 1]!.arrivingAt)} ${s.destination}`; }],
    ['Journey time', (r) => { const t = r.offer.slices.reduce((a, s) => a + s.durationMinutes, 0); return `${r.offer.slices.map((s) => duration(s.durationMinutes)).join(' / ')}${t === fastest ? ' · shortest' : ''}`; }],
    ['Stops', (r) => stopsLabel(stops(r.offer))],
    ['Baggage', (r) => baggageText(r.offer)],
    ['Refunds', (r) => (r.offer.conditions.refundable ? 'Refundable' : 'Non-refundable')],
    ['Changes', (r) => changeText(r.offer)],
  ];
  return (
    <section className="card p-4" data-testid="compare-table" aria-labelledby="compare-title">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 id="compare-title" className="section-title">Compare {items.length} flights</h2>
        <button className="btn-link" onClick={onClear}>Clear comparison</button>
      </div>
      <div className="-mx-4 overflow-x-auto px-4">
        <table className="w-full min-w-[480px] text-left text-sm">
          <caption className="sr-only">Selected flights compared side by side</caption>
          <thead>
            <tr><th scope="col" className="w-28 py-2 pr-3"><span className="sr-only">Detail</span></th>{items.map((r) => <th scope="col" key={r.offer.id} className="py-2 pr-3 align-bottom font-semibold">{airlines(r.offer)}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map(([label, f]) => (
              <tr key={label} className="border-t border-line">
                <th scope="row" className="py-2 pr-3 text-xs font-semibold text-ink-soft">{label}</th>
                {items.map((r) => <td key={r.offer.id} className="py-2 pr-3 align-top">{f(r)}</td>)}
              </tr>
            ))}
            <tr className="border-t border-line"><td />{items.map((r) => <td key={r.offer.id} className="pt-3 pr-3"><button className="btn-primary" onClick={() => onBook(r.offer.id)} aria-label={`Select ${airlines(r.offer)} ${money(r.offer.totalAmount)}`}>Select</button></td>)}</tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function SearchPage() {
  return <RequireSession><Suspense><Results /></Suspense></RequireSession>;
}
