/**
 * IANA time zones for the airports the sandbox (mock) provider serves. Real providers such as
 * Duffel already return local times, so this table is only used to make mock itineraries correct.
 * Unknown airports fall back to the other end's zone (documented limitation of the mock).
 */
export const AIRPORT_TZ: Record<string, string> = {
  DXB: 'Asia/Dubai', DWC: 'Asia/Dubai', AUH: 'Asia/Dubai', SHJ: 'Asia/Dubai', RKT: 'Asia/Dubai',
  MCT: 'Asia/Muscat', BAH: 'Asia/Bahrain', DOH: 'Asia/Qatar', KWI: 'Asia/Kuwait',
  RUH: 'Asia/Riyadh', JED: 'Asia/Riyadh', DMM: 'Asia/Riyadh', MED: 'Asia/Riyadh',
  AMM: 'Asia/Amman', BEY: 'Asia/Beirut', CAI: 'Africa/Cairo', IST: 'Europe/Istanbul', SAW: 'Europe/Istanbul',
  MAA: 'Asia/Kolkata', BOM: 'Asia/Kolkata', DEL: 'Asia/Kolkata', BLR: 'Asia/Kolkata', HYD: 'Asia/Kolkata',
  COK: 'Asia/Kolkata', CCJ: 'Asia/Kolkata', TRV: 'Asia/Kolkata', CCU: 'Asia/Kolkata', AMD: 'Asia/Kolkata',
  KHI: 'Asia/Karachi', LHE: 'Asia/Karachi', ISB: 'Asia/Karachi', DAC: 'Asia/Dhaka', CMB: 'Asia/Colombo',
  KTM: 'Asia/Kathmandu', MLE: 'Indian/Maldives', MNL: 'Asia/Manila', BKK: 'Asia/Bangkok', SIN: 'Asia/Singapore',
  KUL: 'Asia/Kuala_Lumpur', HKG: 'Asia/Hong_Kong', PEK: 'Asia/Shanghai', NRT: 'Asia/Tokyo', SYD: 'Australia/Sydney',
  LHR: 'Europe/London', LGW: 'Europe/London', MAN: 'Europe/London', CDG: 'Europe/Paris', FRA: 'Europe/Berlin',
  AMS: 'Europe/Amsterdam', MAD: 'Europe/Madrid', FCO: 'Europe/Rome', ZRH: 'Europe/Zurich', VIE: 'Europe/Vienna',
  NBO: 'Africa/Nairobi', ADD: 'Africa/Addis_Ababa', JNB: 'Africa/Johannesburg', LOS: 'Africa/Lagos',
  JFK: 'America/New_York', EWR: 'America/New_York', IAD: 'America/New_York', ORD: 'America/Chicago',
  LAX: 'America/Los_Angeles', SFO: 'America/Los_Angeles', YYZ: 'America/Toronto', GRU: 'America/Sao_Paulo',
};

/** Offset of `zone` from UTC, in minutes, at the given instant. */
function offsetMinutes(zone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(at)
    .reduce<Record<string, string>>((acc, p) => ((acc[p.type] = p.value), acc), {});
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** "2027-01-20T05:00:00" local at `zone` → UTC instant (handles DST by re-checking the offset). */
export function localToUtc(localIso: string, zone: string): Date {
  const naive = new Date(`${localIso}Z`);
  let utc = new Date(naive.getTime() - offsetMinutes(zone, naive) * 60000);
  utc = new Date(naive.getTime() - offsetMinutes(zone, utc) * 60000);
  return utc;
}

/** UTC instant → local "YYYY-MM-DDTHH:mm:ss" at `zone`. */
export function utcToLocal(at: Date, zone: string): string {
  return new Date(at.getTime() + offsetMinutes(zone, at) * 60000).toISOString().slice(0, 19);
}

/**
 * Local arrival time: depart at `departLocal` (origin's local time), fly `minutes`, land at
 * destination local time.
 */
export function arrivalLocal(departLocal: string, origin: string, destination: string, minutes: number): string {
  const fromZ = AIRPORT_TZ[origin] ?? AIRPORT_TZ[destination];
  const toZ = AIRPORT_TZ[destination] ?? fromZ;
  if (!fromZ || !toZ) {
    const d = new Date(`${departLocal}Z`);
    return new Date(d.getTime() + minutes * 60000).toISOString().slice(0, 19);
  }
  return utcToLocal(new Date(localToUtc(departLocal, fromZ).getTime() + minutes * 60000), toZ);
}
