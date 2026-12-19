import type { Money, Offer } from '@afb/shared';

export function money(m: Money | null | undefined): string {
  if (!m) return '—';
  const digits = ['KWD', 'BHD', 'OMR', 'JOD'].includes(m.currency) ? 3 : m.currency === 'JPY' ? 0 : 2;
  return new Intl.NumberFormat('en-AE', { style: 'currency', currency: m.currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(m.amountMinor / 10 ** digits);
}

export function time(iso: string): string {
  return iso.slice(11, 16);
}

export function date(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function duration(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function stops(o: Offer): number {
  return Math.max(...o.slices.map((s) => s.segments.length - 1));
}

export function stopsLabel(n: number): string {
  return n === 0 ? 'Direct' : n === 1 ? '1 stop' : `${n} stops`;
}

export function airlines(o: Offer): string {
  return [...new Set(o.slices.flatMap((s) => s.segments.map((g) => g.marketingCarrierName)))].join(', ');
}

export const TAG_LABEL: Record<string, string> = {
  cheapest: 'Cheapest',
  fastest: 'Fastest',
  best: 'Best value',
  direct: 'Direct',
  refundable: 'Refundable',
};

export const PAX_LABEL: Record<string, string> = { adult: 'Adult', child: 'Child (2–11)', infant_without_seat: 'Infant (under 2, on lap)' };
