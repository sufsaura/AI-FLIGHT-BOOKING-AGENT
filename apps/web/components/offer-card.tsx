'use client';
import { useState } from 'react';
import type { Offer } from '@/lib/api';
import { airlines, date, duration, money, stops, stopsLabel, TAG_LABEL, time } from '@/lib/format';

const dayDiff = (a: string, b: string) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);

export function SliceRow({ slice }: { slice: Offer['slices'][number] }) {
  const first = slice.segments[0]!;
  const last = slice.segments[slice.segments.length - 1]!;
  const n = slice.segments.length - 1;
  return (
    <div className="grid grid-cols-[auto_1fr_auto] items-center gap-4">
      <div>
        <div className="font-display text-2xl font-semibold">{time(first.departingAt)}</div>
        <div className="text-xs font-semibold text-muted">{slice.origin}</div>
      </div>
      <div className="text-center">
        <div className="text-xs text-muted">{duration(slice.durationMinutes)}</div>
        <div className="relative my-1 h-px bg-line">
          {slice.segments.slice(1).map((s, i) => (
            <span key={i} title={`Change in ${s.origin}`} className="absolute top-1/2 h-2 w-2 -translate-y-1/2 rounded-full border border-gold bg-card" style={{ left: `${((i + 1) / slice.segments.length) * 100}%` }} />
          ))}
        </div>
        <div className={`text-xs ${n === 0 ? 'text-ok' : 'text-ink-soft'}`}>
          {stopsLabel(n)}
          {n > 0 && ` · ${slice.segments.slice(1).map((s) => s.origin).join(', ')}`}
        </div>
      </div>
      <div className="text-right">
        <div className="font-display text-2xl font-semibold">
          {time(last.arrivingAt)}
          {dayDiff(first.departingAt, last.arrivingAt) > 0 && <sup className="ml-0.5 text-xs font-semibold text-gold" title="Arrives the next day (local time)">+{dayDiff(first.departingAt, last.arrivingAt)}</sup>}
        </div>
        <div className="text-xs font-semibold text-muted">{slice.destination}</div>
      </div>
    </div>
  );
}

export function SegmentDetails({ offer }: { offer: Offer }) {
  return (
    <div className="space-y-4 text-sm">
      {offer.slices.map((s, si) => (
        <div key={si}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{si === 0 ? 'Outbound' : 'Return'} · {date(s.segments[0]!.departingAt)} · all times local</p>
          <ol className="space-y-2 border-l border-line pl-4">
            {s.segments.map((g, gi) => (
              <li key={gi}>
                <span className="font-semibold">{time(g.departingAt)} {g.origin}</span> → <span className="font-semibold">{time(g.arrivingAt)} {g.destination}</span>
                <span className="text-muted"> · {g.marketingCarrierName} {g.flightNumber} · {duration(g.durationMinutes)}{g.aircraft ? ` · ${g.aircraft}` : ''}</span>
              </li>
            ))}
          </ol>
        </div>
      ))}
      <dl className="grid gap-2 sm:grid-cols-3">
        <div><dt className="label">Baggage</dt><dd>{offer.baggage.checkedBags} checked · {offer.baggage.carryOnBags} cabin</dd></div>
        <div><dt className="label">Fare</dt><dd>{offer.fareBrand ?? offer.cabinClass.replace('_', ' ')}</dd></div>
        <div><dt className="label">Price breakdown</dt><dd>{money(offer.baseAmount)} fare + {money(offer.taxAmount)} taxes</dd></div>
      </dl>
      <p className="rounded-xl bg-paper px-3 py-2 text-ink-soft"><span className="font-semibold text-ink">Fare rules: </span>{offer.conditions.summary}</p>
    </div>
  );
}

export function OfferCard({ offer, tags = [], onSelect, selectLabel = 'Select', compareChecked, onCompareToggle, busy }: {
  offer: Offer;
  tags?: string[];
  onSelect?: () => void;
  selectLabel?: string;
  compareChecked?: boolean;
  onCompareToggle?: () => void;
  busy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <article data-testid="offer-card" className="card overflow-hidden">
      <div className="grid gap-5 p-5 md:grid-cols-[1fr_auto]">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{airlines(offer)}</span>
            {tags.filter((t) => TAG_LABEL[t] || t.includes('bag')).map((t) => (
              <span key={t} className={`chip ${t === 'cheapest' || t === 'best' ? 'bg-gold-soft text-gold' : 'bg-paper text-ink-soft'}`}>{TAG_LABEL[t] ?? 'Bag included'}</span>
            ))}
          </div>
          {offer.slices.map((s, i) => <SliceRow key={i} slice={s} />)}
        </div>
        <div className="flex flex-row items-center justify-between gap-3 border-t border-line pt-4 md:flex-col md:items-end md:justify-center md:border-l md:border-t-0 md:pl-6 md:pt-0">
          <div className="md:text-right">
            <div data-testid="offer-price" className="font-display text-2xl font-semibold">{money(offer.totalAmount)}</div>
            <div className="text-xs text-muted">total · {offer.baggage.checkedBags ? `${offer.baggage.checkedBags} bag` : 'no checked bag'} · {offer.conditions.refundable ? 'refundable' : 'non-refundable'}</div>
          </div>
          <div className="flex items-center gap-2">
            {onCompareToggle && (
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-soft">
                <input type="checkbox" checked={compareChecked} onChange={onCompareToggle} className="accent-[#b8873b]" /> Compare
              </label>
            )}
            {onSelect && <button className="btn-primary" disabled={busy} onClick={onSelect}>{selectLabel}</button>}
          </div>
        </div>
      </div>
      <button className="w-full border-t border-line bg-paper/60 px-5 py-2 text-left text-xs font-semibold text-ink-soft hover:bg-paper" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? 'Hide details' : `Flight details · ${stopsLabel(stops(offer))} · fare rules`}
      </button>
      {open && <div className="border-t border-line p-5"><SegmentDetails offer={offer} /></div>}
    </article>
  );
}
