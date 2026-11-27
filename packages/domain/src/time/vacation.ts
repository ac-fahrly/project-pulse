/**
 * Urlaub (2.1.2, 6.2): Anspruch je Jahr aus den Beschäftigungszeiträumen (anteilig, mit Sonderwerten für
 * erstes und letztes Jahr) und Urlaubstage einer Abwesenheit (kurze Tage voll oder stundenbasiert).
 */
import { daysInclusive, isoDate, maxDate, minDate, type IsoDate } from '../versioning/dates';
import { periodAt } from '../versioning/versioning';
import { Decimal, type DecimalValue } from '../money/money';
import type { Holiday } from '../holidays/holidays';
import type { WeekMinutes } from '../master/employment';
import { absenceFraction, weekdayIndex, type ApprovedAbsence } from './schedule';

export interface VacationPeriod {
  validFrom: IsoDate;
  validTo: IsoDate | null;
  weekMinutes: WeekMinutes;
  isFreelancer: boolean;
  vacationDaysPerYear: string | null;
  vacationDaysFirstYear: string | null;
  vacationDaysLastYear: string | null;
  shortDayMode: 'full_day' | 'hours';
}

/** Auf halbe Tage aufrunden. */
const roundHalfUp = (d: DecimalValue) => d.times(2).toDecimalPlaces(0, Decimal.ROUND_CEIL).dividedBy(2);

/**
 * Urlaubsanspruch eines Jahres: je Zeitraum anteilig nach Kalendertagen; im ersten bzw. letzten Jahr der
 * Beschäftigung gilt ein hinterlegter Sonderwert statt der anteiligen Berechnung (2.1.2).
 */
export function vacationEntitlement(periods: readonly VacationPeriod[], year: number): string {
  const yStart = isoDate(`${year}-01-01`);
  const yEnd = isoDate(`${year}-12-31`);
  const daysInYear = daysInclusive(yStart, yEnd);
  const sorted = [...periods].sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1));
  const firstStart = sorted[0]?.validFrom;
  const last = sorted.at(-1);
  const lastEnd = last?.validTo ?? null;
  let total = new Decimal(0);
  for (const p of sorted) {
    if (p.isFreelancer || p.vacationDaysPerYear === null) continue;
    const from = maxDate(p.validFrom, yStart);
    const to = minDate(p.validTo ?? yEnd, yEnd);
    if (from > to) continue;
    if (firstStart && firstStart.startsWith(String(year)) && p.validFrom === firstStart && p.vacationDaysFirstYear !== null) {
      total = total.plus(p.vacationDaysFirstYear);
      continue;
    }
    if (lastEnd && lastEnd.startsWith(String(year)) && p === last && p.vacationDaysLastYear !== null) {
      total = total.plus(p.vacationDaysLastYear);
      continue;
    }
    total = total.plus(new Decimal(p.vacationDaysPerYear).times(daysInclusive(from, to)).dividedBy(daysInYear));
  }
  return roundHalfUp(total).toString();
}

/**
 * Urlaubstage einer Abwesenheit: nur Soll-Arbeitstage ohne ganzen Feiertag; halbe Tage 0,5.
 * Kurze Arbeitstage zählen je nach Zeitraum als voller Tag oder stundenbasiert (Soll ÷ durchschnittlicher Tag).
 */
export function absenceDays(
  absence: Pick<ApprovedAbsence, 'dateFrom' | 'dateTo' | 'halfDayStart' | 'halfDayEnd'>,
  periods: readonly VacationPeriod[],
  holidays: readonly Holiday[],
  range?: { from: IsoDate; to: IsoDate },
): string {
  const from = range ? maxDate(absence.dateFrom, range.from) : absence.dateFrom;
  const to = range ? minDate(absence.dateTo, range.to) : absence.dateTo;
  const holidayOf = new Map(holidays.map((h) => [h.date, h.fraction]));
  let total = new Decimal(0);
  for (let i = 0, n = from <= to ? daysInclusive(from, to) : 0; i < n; i++) {
    const date = isoDate(new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
    const p = periodAt(periods, date);
    if (!p) continue;
    const soll = p.weekMinutes[weekdayIndex(date)]!;
    if (soll === 0) continue;
    const hol = holidayOf.get(date) ?? 0;
    if (hol >= 1) continue;
    let value = new Decimal(1);
    if (p.shortDayMode === 'hours') {
      const workdays = p.weekMinutes.filter((m) => m > 0).length;
      const avg = new Decimal(p.weekMinutes.reduce((s, m) => s + m, 0)).dividedBy(workdays);
      value = new Decimal(soll).dividedBy(avg);
    }
    total = total.plus(value.times(absenceFraction(absence, date)).times(1 - hol));
  }
  return total.toDecimalPlaces(2).toString();
}
