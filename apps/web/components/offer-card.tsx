'use client';
import { useId, useState } from 'react';
import type { Offer } from '@/lib/api';
import { airlines, date, duration, money, stops, stopsLabel, TAG_LABEL, time } from '@/lib/format';

const dayDiff = (a: string, b: string) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);

export function baggageText(o: Offer) {
  const c = o.baggage.checkedBags;
  return c ? `${c} checked bag${c > 1 ? 's' : ''} + ${o.baggage.carryOnBags} cabin bag` : `Cabin bag only (${o.baggage.carryOnBags}), no checked bag`;
}
export function changeText(o: Offer) {
  return o.conditions.changeable ? (o.conditions.changePenalty ? `Changes: fee ${money(o.conditions.changePenalty)}` : 'Changes: free') : 'Changes not allowed';
}
export const paxCount = (o: Offer) => o.passengerTypes.length;

export function SliceRow({ slice, label }: { slice: Offer['slices'][number]; label?: string }) {
  const first = slice.segments[0]!;
  const last = slice.segments[slice.segments.length - 1]!;
  const n = slice.segments.length - 1;
  const plus = dayDiff(first.departingAt, last.arrivingAt);
  const via = slice.segments.slice(1).map((s) => s.origin).join(', ');
  return (
    <div>
      {label && <p className="mb-1 text-xs font-semibold text-muted">{label} · {date(first.departingAt)}</p>}
      <div className="grid grid-cols-[auto_1fr_auto] items-center gap-3 sm:gap-4"
        aria-label={`${label ? `${label}: ` : ''}departs ${slice.origin} ${time(first.departingAt)}, arrives ${slice.destination} ${time(last.arrivingAt)}${plus > 0 ? ` (+${plus} day)` : ''}, ${duration(slice.durationMinutes)}, ${stopsLabel(n)}${n ? ` via ${via}` : ''}`} role="group">
        <div>
          <div className="font-display text-2xl font-semibold tabular-nums">{time(first.departingAt)}</div>
          <div className="text-xs font-semibold text-ink-soft">{slice.origin}</div>
        </div>
        <div className="min-w-0 text-center" aria-hidden>
          <div className="text-xs text-ink-soft">{duration(slice.durationMinutes)}</div>
          <div className="relative my-1 h-px bg-line-strong">
            {slice.segments.slice(1).map((s, i) => (
              <span key={i} className="absolute top-1/2 h-2 w-2 -translate-y-1/2 rounded-full border border-gold-ink bg-card" style={{ left: `${((i + 1) / slice.segments.length) * 100}%` }} />
            ))}
          </div>
          <div className={`truncate text-xs font-semibold ${n === 0 ? 'text-ok' : 'text-ink-soft'}`}>{stopsLabel(n)}{n > 0 && ` · ${via}`}</div>
        </div>
        <div className="text-right" aria-hidden>
          <div className="font-display text-2xl font-semibold tabular-nums">
            {time(last.arrivingAt)}
            {plus > 0 && <sup className="ml-0.5 text-xs font-semibold text-gold-ink">+{plus}</sup>}
          </div>
          <div className="text-xs font-semibold text-ink-soft">{slice.destination}</div>
        </div>
      </div>
    </div>
  );
}

export function SegmentDetails({ offer }: { offer: Offer }) {
  return (
    <div className="space-y-4 text-sm">
      {offer.slices.map((s, si) => (
        <div key={si}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-soft">{si === 0 ? 'Outbound' : 'Return'} · {date(s.segments[0]!.departingAt)} · all times local</p>
          <ol className="space-y-2 border-l-2 border-line pl-4">
            {s.segments.map((g, gi) => (
              <li key={gi}>
                <span className="font-semibold">{time(g.departingAt)} {g.origin}</span> → <span className="font-semibold">{time(g.arrivingAt)} {g.destination}</span>
                <span className="block text-ink-soft sm:inline"> · {g.marketingCarrierName} {g.flightNumber} · {duration(g.durationMinutes)}{g.aircraft ? ` · ${g.aircraft}` : ''}</span>
              </li>
            ))}
          </ol>
        </div>
      ))}
      <dl className="grid gap-3 sm:grid-cols-3">
        <div><dt className="text-xs font-semibold text-ink-soft">Baggage (per passenger)</dt><dd>{baggageText(offer)}</dd></div>
        <div><dt className="text-xs font-semibold text-ink-soft">Fare</dt><dd>{offer.fareBrand ?? offer.cabinClass.replace('_', ' ')} · {offer.conditions.refundable ? 'refundable' : 'non-refundable'}</dd></div>
        <div><dt className="text-xs font-semibold text-ink-soft">Price breakdown</dt><dd>{money(offer.baseAmount)} fare + {money(offer.taxAmount)} taxes = <b>{money(offer.totalAmount)}</b></dd></div>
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
  const detailsId = useId();
  const name = airlines(offer);
  const shown = tags.filter((t) => TAG_LABEL[t]);
  const pax = paxCount(offer);
  return (
    <article data-testid="offer-card" className="card overflow-hidden" aria-label={`${name}, ${money(offer.totalAmount)} total`}>
      <div className="grid gap-4 p-4 sm:p-5 md:grid-cols-[1fr_auto] md:gap-6">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">{name}</h3>
            <span className="text-xs text-ink-soft">{offer.fareBrand ?? ''}</span>
            {shown.map((t) => (
              <span key={t} className={`chip ${t === 'cheapest' || t === 'best' ? 'bg-gold-soft text-gold-ink' : t === 'direct' ? 'bg-ok-soft text-ok' : 'bg-paper text-ink-soft'}`}>{TAG_LABEL[t]}</span>
            ))}
          </div>
          {offer.slices.map((s, i) => <SliceRow key={i} slice={s} label={offer.slices.length > 1 ? (i === 0 ? 'Outbound' : 'Return') : undefined} />)}
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft" aria-label="Fare facts">
            <li data-testid="offer-baggage"><span aria-hidden>🧳 </span>{baggageText(offer)}</li>
            <li>{offer.conditions.refundable ? 'Refundable' : 'Non-refundable'}</li>
            <li>{changeText(offer)}</li>
          </ul>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-3 border-t border-line pt-4 md:flex-col md:items-end md:justify-center md:border-l md:border-t-0 md:pl-6 md:pt-0">
          <div className="md:text-right">
            <div data-testid="offer-price" className="font-display text-2xl font-semibold tabular-nums">{money(offer.totalAmount)}</div>
            <div className="text-xs text-ink-soft">Total for {pax} passenger{pax === 1 ? '' : 's'}, taxes included</div>
          </div>
          <div className="flex items-center gap-3">
            {onCompareToggle && (
              <label className="check-row !min-h-11 text-ink-soft">
                <input type="checkbox" checked={compareChecked} onChange={onCompareToggle} aria-label={`Compare ${name} ${money(offer.totalAmount)}`} />
                <span aria-hidden>Compare</span>
              </label>
            )}
            {onSelect && <button className="btn-primary" disabled={busy} onClick={onSelect} aria-label={`${selectLabel} ${name} ${money(offer.totalAmount)}`}>{selectLabel}</button>}
          </div>
        </div>
      </div>
      <button className="flex min-h-11 w-full items-center justify-between border-t border-line bg-paper/70 px-4 text-left text-xs font-semibold text-ink hover:bg-paper sm:px-5"
        onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={detailsId}>
        <span>{open ? 'Hide flight details' : `Flight details, baggage and fare rules · ${stopsLabel(stops(offer))}`}</span>
        <span aria-hidden>{open ? '−' : '+'}</span>
      </button>
      {open && <div id={detailsId} className="border-t border-line p-4 sm:p-5"><SegmentDetails offer={offer} /></div>}
    </article>
  );
}
