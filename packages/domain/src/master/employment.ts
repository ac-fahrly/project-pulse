/**
 * Beschäftigungszeitraum (2.1.2): Soll-Arbeitszeit je Wochentag, daraus Voll-/Teilzeit und FTE im Verhältnis
 * zum Firmenstandard; Urlaubs-, Überstunden- und Pausenmodell. Freie Mitarbeiter (2.1.1) haben keinen
 * Urlaubsanspruch und kein Überstunden- oder Pausenmodell.
 */
import { Decimal } from '../money/money';
import type { DecimalValue } from '../money/money';

/** Soll-Minuten Montag … Sonntag */
export type WeekMinutes = readonly [number, number, number, number, number, number, number];

export const WEEKDAY_LABELS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'] as const;

export type OvertimeModel = 'none' | 'fixed_inclusive' | 'percent_inclusive';
export type ShortDayMode = 'full_day' | 'hours';

export interface BreakWindow {
  /** 'HH:MM' */
  start: string;
  end: string;
  minMinutes: number;
  maxMinutes: number;
}

export interface BreakModel {
  /** gesetzliche Mindestpausen (ab 6 h 30 min, ab 9 h 45 min; Pausen unter 15 min zählen nicht) */
  statutory: boolean;
  windows: BreakWindow[];
}

/** Gesetzliche Mindestpausen nach § 4 ArbZG (2.1.2). */
export const STATUTORY_BREAKS = [
  { afterMinutes: 6 * 60, breakMinutes: 30 },
  { afterMinutes: 9 * 60, breakMinutes: 45 },
] as const;
export const MIN_COUNTED_BREAK_MINUTES = 15;

export interface EmploymentTerms {
  weekMinutes: WeekMinutes;
  isFreelancer: boolean;
  vacationDaysPerYear: string | null;
  vacationDaysFirstYear: string | null;
  vacationDaysLastYear: string | null;
  shortDayMode: ShortDayMode;
  overtimeModel: OvertimeModel;
  overtimeInclusiveValue: string | null;
  overtimeCapMinutes: number | null;
  breakModel: BreakModel | null;
}

export function weeklyMinutes(week: WeekMinutes): number {
  return week.reduce((sum, m) => sum + m, 0);
}

/** FTE = Soll-Wochenarbeitszeit ÷ Firmenstandard (2.1.2). */
export function periodFte(week: WeekMinutes, standardWeeklyMinutes: number): DecimalValue {
  if (standardWeeklyMinutes <= 0) throw new RangeError('Firmenstandard muss größer als 0 sein.');
  return new Decimal(weeklyMinutes(week)).dividedBy(standardWeeklyMinutes);
}

export function employmentKind(fte: DecimalValue): 'Vollzeit' | 'Teilzeit' {
  return fte.greaterThanOrEqualTo(1) ? 'Vollzeit' : 'Teilzeit';
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Fachliche Prüfung eines Beschäftigungszeitraums; liefert deutsche Fehlermeldungen. */
export function validateEmploymentTerms(t: EmploymentTerms): string[] {
  const errors: string[] = [];
  t.weekMinutes.forEach((m, i) => {
    if (!Number.isInteger(m) || m < 0 || m > 24 * 60) errors.push(`Soll-Zeit ${WEEKDAY_LABELS[i]} muss zwischen 0 und 24 Stunden liegen.`);
  });
  const nonNegative = (v: string | null, label: string) => {
    if (v !== null && (Number.isNaN(Number(v)) || Number(v) < 0 || Number(v) > 366)) errors.push(`${label} ist ungültig.`);
  };
  if (t.isFreelancer) {
    if (t.vacationDaysPerYear !== null || t.vacationDaysFirstYear !== null || t.vacationDaysLastYear !== null) {
      errors.push('Freie Mitarbeiter haben keinen Urlaubsanspruch.');
    }
    if (t.overtimeModel !== 'none') errors.push('Freie Mitarbeiter haben kein Überstundenmodell.');
    if (t.breakModel !== null) errors.push('Freie Mitarbeiter haben kein Pausenmodell.');
    return errors;
  }
  if (t.vacationDaysPerYear === null) errors.push('Urlaubsanspruch pro Jahr fehlt.');
  nonNegative(t.vacationDaysPerYear, 'Urlaubsanspruch pro Jahr');
  nonNegative(t.vacationDaysFirstYear, 'Urlaubsanspruch im ersten Jahr');
  nonNegative(t.vacationDaysLastYear, 'Urlaubsanspruch im letzten Jahr');
  if (t.overtimeModel === 'none') {
    if (t.overtimeInclusiveValue !== null) errors.push('Ohne Überstundenmodell gibt es keine Inklusivstunden.');
  } else {
    const v = Number(t.overtimeInclusiveValue);
    if (t.overtimeInclusiveValue === null || Number.isNaN(v) || v < 0) errors.push('Inklusivstunden fehlen oder sind ungültig.');
    if (t.overtimeModel === 'percent_inclusive' && v > 100) errors.push('Inklusivstunden in Prozent dürfen 100 nicht übersteigen.');
  }
  if (t.overtimeCapMinutes !== null && (!Number.isInteger(t.overtimeCapMinutes) || t.overtimeCapMinutes < 0)) {
    errors.push('Deckelung der Überstunden ist ungültig.');
  }
  for (const w of t.breakModel?.windows ?? []) {
    if (!TIME_RE.test(w.start) || !TIME_RE.test(w.end) || toMin(w.end) <= toMin(w.start)) {
      errors.push(`Pausenfenster ${w.start}–${w.end} ist ungültig.`);
    } else if (w.minMinutes < 0 || w.maxMinutes < w.minMinutes || w.maxMinutes > toMin(w.end) - toMin(w.start)) {
      errors.push(`Mindest- und Höchstdauer im Pausenfenster ${w.start}–${w.end} passen nicht.`);
    }
  }
  return errors;
}
