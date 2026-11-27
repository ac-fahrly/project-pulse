/**
 * Soll-Zeit, automatisch gebuchte Feiertage und Abwesenheiten (2.1.2, 2.4, 6.1, 6.2), Tages- und Monatsbilanz.
 * Feiertage und genehmigte Abwesenheiten werden als Zeiteinträge mit den Soll-Stunden gebucht (Entscheidung
 * Datenmodell §10.3); die Funktionen hier liefern den Soll-Bestand, die API gleicht ihn ab.
 */
import { addDays, daysInclusive, isoDate, monthEnd, type IsoDate } from '../versioning/dates';
import { periodAt } from '../versioning/versioning';
import type { Holiday } from '../holidays/holidays';
import type { OvertimeModel, WeekMinutes } from '../master/employment';
import { Decimal } from '../money/money';

export interface SchedulePeriod {
  validFrom: IsoDate;
  validTo: IsoDate | null;
  weekMinutes: WeekMinutes;
  isFreelancer: boolean;
}

/** Montag = 0 … Sonntag = 6 */
export function weekdayIndex(date: IsoDate): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function daysOfMonth(month: IsoDate): IsoDate[] {
  const first = isoDate(`${month.slice(0, 7)}-01`);
  const n = daysInclusive(first, monthEnd(first));
  return Array.from({ length: n }, (_, i) => addDays(first, i));
}

/** Soll-Minuten am Tag laut Beschäftigungszeitraum (ohne Feiertagsabzug). */
export function sollMinutes(periods: readonly SchedulePeriod[], date: IsoDate): number {
  const p = periodAt(periods, date);
  return p ? p.weekMinutes[weekdayIndex(date)]! : 0;
}

export type AbsenceKind = 'vacation' | 'sick' | 'training' | 'special_leave' | 'overtime_compensation' | 'child_sick';

export interface ApprovedAbsence {
  id: string;
  kind: AbsenceKind;
  dateFrom: IsoDate;
  dateTo: IsoDate;
  halfDayStart: boolean;
  halfDayEnd: boolean;
}

export interface GeneratedEntry {
  date: IsoDate;
  source: 'holiday' | 'absence';
  absenceId: string | null;
  absenceKind: AbsenceKind | null;
  minutes: number;
  label: string;
}

/** Anteil eines Abwesenheitstages (halbe Tage am Anfang/Ende). */
export function absenceFraction(a: Pick<ApprovedAbsence, 'dateFrom' | 'dateTo' | 'halfDayStart' | 'halfDayEnd'>, date: IsoDate): number {
  if (date < a.dateFrom || date > a.dateTo) return 0;
  if (a.dateFrom === a.dateTo) return a.halfDayStart || a.halfDayEnd ? 0.5 : 1;
  if (date === a.dateFrom && a.halfDayStart) return 0.5;
  if (date === a.dateTo && a.halfDayEnd) return 0.5;
  return 1;
}

/**
 * Soll-Bestand der automatisch gebuchten Einträge eines Zeitraums: Feiertage mit den Soll-Stunden
 * (halbe Feiertage anteilig), genehmigte Abwesenheiten mit der verbleibenden Soll-Zeit.
 * Freie Mitarbeiter bekommen keine Feiertags- und Abwesenheitsbuchungen (kein Urlaubsanspruch, 2.1.1).
 */
export function generatedEntries(input: {
  days: readonly IsoDate[];
  periods: readonly SchedulePeriod[];
  holidays: readonly Holiday[];
  absences: readonly ApprovedAbsence[];
}): GeneratedEntry[] {
  const out: GeneratedEntry[] = [];
  const holidayOf = new Map(input.holidays.map((h) => [h.date, h]));
  for (const date of input.days) {
    const period = periodAt(input.periods, date);
    if (!period || period.isFreelancer) continue;
    const soll = period.weekMinutes[weekdayIndex(date)]!;
    if (soll === 0) continue;
    let remaining = soll;
    const h = holidayOf.get(date);
    if (h) {
      const m = Math.round(soll * h.fraction);
      out.push({ date, source: 'holiday', absenceId: null, absenceKind: null, minutes: m, label: h.name });
      remaining -= m;
    }
    if (remaining <= 0) continue;
    for (const a of input.absences) {
      const f = absenceFraction(a, date);
      if (f === 0) continue;
      const m = Math.min(remaining, Math.round(soll * f));
      if (m <= 0) continue;
      out.push({ date, source: 'absence', absenceId: a.id, absenceKind: a.kind, minutes: m, label: a.kind });
      remaining -= m;
    }
  }
  return out;
}

/* Bilanz ----------------------------------------------------------------------------------------- */

export interface DayEntry {
  date: IsoDate;
  minutes: number;
  /** Überstundenausgleich zählt nicht als Ist (er baut Überstunden ab), „Kind krank“ schon (6.1) */
  countsAsIst: boolean;
}

export interface DayBalance {
  date: IsoDate;
  soll: number;
  ist: number;
  diff: number;
}

export function monthBalance(days: readonly IsoDate[], periods: readonly SchedulePeriod[], entries: readonly DayEntry[]): DayBalance[] {
  return days.map((date) => {
    const soll = sollMinutes(periods, date);
    const ist = entries.filter((e) => e.date === date && e.countsAsIst).reduce((s, e) => s + e.minutes, 0);
    return { date, soll, ist, diff: ist - soll };
  });
}

/** Lücken zur Soll-Zeit bis einschließlich `until` (6.1 Monatsfreigabe, Erinnerung). */
export function findGaps(balance: readonly DayBalance[], until: IsoDate): { missing: IsoDate[]; short: IsoDate[] } {
  const relevant = balance.filter((b) => b.date <= until && b.soll > 0);
  return {
    missing: relevant.filter((b) => b.ist === 0).map((b) => b.date),
    short: relevant.filter((b) => b.ist > 0 && b.ist < b.soll).map((b) => b.date),
  };
}

/**
 * Überstunden eines Monats nach Modell (2.1.2): Ist gegen Soll, abzüglich Inklusivstunden (fest in Stunden oder
 * in % des Solls), gedeckelt auf den Maximalwert. Festgeschrieben wird erst im Monatsabschluss (10.1).
 */
export function monthOvertime(
  sollTotal: number,
  istTotal: number,
  model: { overtimeModel: OvertimeModel; overtimeInclusiveValue: string | null; overtimeCapMinutes: number | null },
): { raw: number; inclusive: number; credited: number } {
  const raw = istTotal - sollTotal;
  if (model.overtimeModel === 'none' || raw <= 0) return { raw, inclusive: 0, credited: raw };
  const inclusive =
    model.overtimeModel === 'fixed_inclusive'
      ? new Decimal(model.overtimeInclusiveValue ?? 0).times(60).toDecimalPlaces(0).toNumber()
      : new Decimal(sollTotal).times(model.overtimeInclusiveValue ?? 0).dividedBy(100).toDecimalPlaces(0).toNumber();
  let credited = Math.max(0, raw - inclusive);
  if (model.overtimeCapMinutes !== null) credited = Math.min(credited, model.overtimeCapMinutes);
  return { raw, inclusive: Math.min(inclusive, raw), credited };
}
