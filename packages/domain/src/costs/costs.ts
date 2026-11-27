/**
 * Kostenbuchung (6.3) und Lohnkosten (2.1.3) → Hauptbuch je Monat (2.2): Bezugszeitraum, Wiederholung,
 * Aufteilung auf Kostenstellen. Kosten sind negativ (2.2); Centbeträge, Rest geht an den letzten Teil.
 */
import { addDays, daysInclusive, isoDate, maxDate, minDate, monthEnd, monthStart, type IsoDate } from '../versioning/dates';
import { Decimal, type DecimalValue } from '../money/money';

export type Interval = 'once' | 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';

export const INTERVAL_LABELS: Record<Interval, string> = {
  once: 'einmalig',
  daily: 'täglich',
  weekly: 'wöchentlich',
  monthly: 'monatlich',
  quarterly: 'vierteljährlich',
  yearly: 'jährlich',
};

export interface MonthAmount {
  month: IsoDate;
  amountCents: number;
}

/** Betrag nach Gewichten aufteilen; Rundungsrest auf den letzten Teil, Summe bleibt exakt. */
export function allocate(amountCents: number, weights: readonly (string | number | DecimalValue)[]): number[] {
  const total = weights.reduce<DecimalValue>((s, w) => s.plus(w), new Decimal(0));
  if (total.isZero()) throw new RangeError('Gewichte ergeben 0.');
  const parts = weights.map((w) => new Decimal(amountCents).times(w).dividedBy(total).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber());
  const diff = amountCents - parts.reduce((s, p) => s + p, 0);
  parts[parts.length - 1]! += diff;
  return parts;
}

function monthsBetween(from: IsoDate, to: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  for (let m = monthStart(from); m <= to; m = addDays(monthEnd(m), 1)) out.push(m);
  return out;
}

/**
 * Bezugszeitraum (2.2, 6.3): Betrag über [from, to] verteilen.
 * täglich/wöchentlich = anteilig nach Tagen je Monat; monatlich = gleich je Monat;
 * vierteljährlich/jährlich = gleich je Quartal/Jahr, gebucht im ersten Monat davon (innerhalb des Zeitraums).
 */
export function spreadOverPeriod(amountCents: number, from: IsoDate, to: IsoDate, interval: Interval): MonthAmount[] {
  if (to < from) throw new RangeError('Bezugszeitraum endet vor dem Beginn.');
  const months = monthsBetween(from, to);
  if (interval === 'once' || months.length === 1) return [{ month: monthStart(from), amountCents }];
  if (interval === 'daily' || interval === 'weekly') {
    const weights = months.map((m) => daysInclusive(maxDate(m, from), minDate(monthEnd(m), to)));
    return allocate(amountCents, weights).map((a, i) => ({ month: months[i]!, amountCents: a }));
  }
  if (interval === 'monthly') {
    return allocate(amountCents, months.map(() => 1)).map((a, i) => ({ month: months[i]!, amountCents: a }));
  }
  const step = interval === 'quarterly' ? 3 : 12;
  const buckets = new Map<string, IsoDate>();
  for (const m of months) {
    const mm = Number(m.slice(5, 7)) - 1;
    const key = interval === 'quarterly' ? `${m.slice(0, 4)}-Q${Math.floor(mm / step)}` : m.slice(0, 4);
    if (!buckets.has(key)) buckets.set(key, m);
  }
  const firsts = [...buckets.values()];
  return allocate(amountCents, firsts.map(() => 1)).map((a, i) => ({ month: firsts[i]!, amountCents: a }));
}

/** Regelmäßige Wiederholung (z. B. Miete): voller Betrag je Termin ab `first` bis `until`. */
export function recurrenceDates(first: IsoDate, interval: Interval, until: IsoDate): IsoDate[] {
  if (interval === 'once') return [first];
  const out: IsoDate[] = [];
  const day = Number(first.slice(8, 10));
  for (let i = 0; i < 5000; i++) {
    let d: IsoDate;
    if (interval === 'daily') d = addDays(first, i);
    else if (interval === 'weekly') d = addDays(first, 7 * i);
    else {
      const months = (interval === 'monthly' ? 1 : interval === 'quarterly' ? 3 : 12) * i;
      const base = new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)) - 1 + months, 1));
      const ym = base.toISOString().slice(0, 7);
      const last = Number(monthEnd(isoDate(`${ym}-01`)).slice(8, 10));
      d = isoDate(`${ym}-${String(Math.min(day, last)).padStart(2, '0')}`);
    }
    if (d > until) break;
    out.push(d);
  }
  return out;
}

/** Aufteilung auf Kostenstellen nach Prozent (Summe 100). */
export function splitByPercent(amountCents: number, percents: readonly string[]): number[] {
  const sum = percents.reduce((s, p) => s.plus(p), new Decimal(0));
  if (!sum.equals(100)) throw new RangeError('Die Aufteilung muss zusammen 100 % ergeben.');
  return allocate(amountCents, percents);
}

/* 2.1.3 Lohnkosten aus dem Mitarbeiterstamm ----------------------------------------------------- */

export interface SalaryPeriodInput {
  validFrom: IsoDate;
  validTo: IsoDate | null;
  grossMonthlyCents: number;
  employerSocialMonthlyCents: number;
}

export interface SalaryPosting {
  month: IsoDate;
  component: 'gross' | 'employer_social';
  /** negativ (Kosten) */
  amountCents: number;
}

/**
 * Monatliche Lohnkostenbuchungen bis einschließlich `untilMonth`; angebrochene Monate anteilig nach Kalendertagen.
 */
export function salaryPostings(periods: readonly SalaryPeriodInput[], untilMonth: IsoDate): SalaryPosting[] {
  const out: SalaryPosting[] = [];
  const end = monthEnd(untilMonth);
  for (const p of periods) {
    const to = minDate(p.validTo ?? end, end);
    if (to < p.validFrom) continue;
    for (const m of monthsBetween(p.validFrom, to)) {
      const days = daysInclusive(maxDate(m, p.validFrom), minDate(monthEnd(m), to));
      const share = new Decimal(days).dividedBy(daysInclusive(m, monthEnd(m)));
      for (const [component, base] of [
        ['gross', p.grossMonthlyCents],
        ['employer_social', p.employerSocialMonthlyCents],
      ] as const) {
        const amount = new Decimal(base).times(share).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
        if (amount !== 0) out.push({ month: m, component, amountCents: -amount });
      }
    }
  }
  return out;
}
