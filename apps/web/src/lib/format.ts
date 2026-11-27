/** Anzeige- und Eingabeformate (deutsch, 11.1). Geld immer als Integer-Cent (Grundregel 3). */
import { cents, eurosToCents, formatEuro } from '@pulse/domain';

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
}

export function fmtEuro(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : formatEuro(cents(value));
}

/** Minuten als Stunden mit Komma, z. B. 450 → „7,5“ */
export function fmtHours(minutes: number): string {
  const h = minutes / 60;
  return h.toLocaleString('de-DE', { maximumFractionDigits: 2 });
}

/** „7,5“ oder „7:30“ → Minuten; leer → 0 */
export function parseHours(text: string): number | null {
  const t = text.trim();
  if (t === '') return 0;
  const hm = /^(\d{1,2}):([0-5]\d)$/.exec(t);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
  const n = Number(t.replace(',', '.'));
  if (Number.isNaN(n) || n < 0 || n > 24) return null;
  return Math.round(n * 60);
}

/** Eurotext → Cent (exakt, ohne Float); ungültig → null */
export function parseEuro(text: string): number | null {
  const t = text.trim().replace(/\s|€/g, '');
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(t)) return null;
  return eurosToCents(t);
}

export function centsToInput(value: number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return (value / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
}

export function fmtFte(value: string | null | undefined): string {
  if (!value) return '—';
  return Number(value).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const today = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());

/** Prozentwert (Dezimaltext der API) → „42,5 %“ */
export function fmtPct(value: string | number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || value === '') return '—';
  return `${Number(value).toLocaleString('de-DE', { maximumFractionDigits: digits })} %`;
}
