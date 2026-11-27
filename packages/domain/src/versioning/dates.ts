/** Kalenderdaten ohne Uhrzeit als ISO-Text 'YYYY-MM-DD' – vergleichbar per String-Vergleich. */
export type IsoDate = string & { readonly __brand: 'IsoDate' };

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isoDate(value: string): IsoDate {
  if (!ISO_RE.test(value)) throw new RangeError(`Ungültiges Datum: ${value}`);
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    throw new RangeError(`Ungültiges Datum: ${value}`);
  }
  return value as IsoDate;
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10) as IsoDate;
}

export function minDate(a: IsoDate, b: IsoDate): IsoDate {
  return a <= b ? a : b;
}

export function maxDate(a: IsoDate, b: IsoDate): IsoDate {
  return a >= b ? a : b;
}

/** Erster Tag des Monats, z. B. '2026-11-24' → '2026-11-01'. */
export function monthStart(date: IsoDate): IsoDate {
  return `${date.slice(0, 7)}-01` as IsoDate;
}

/** Letzter Tag des Monats. */
export function monthEnd(date: IsoDate): IsoDate {
  const d = new Date(`${monthStart(date)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10) as IsoDate;
}

/** Anzahl Tage von `from` bis `to` einschließlich. */
export function daysInclusive(from: IsoDate, to: IsoDate): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.round(ms / 86_400_000) + 1;
}
