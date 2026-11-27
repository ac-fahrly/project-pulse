/**
 * Quartalsplan (Erweiterung 26.11.2026, Bezug 5.3): Wochenaufgaben je Mitarbeiter als To-do-Liste – rein qualitativ, ohne
 * Stunden. Farbe nach dem Text (Abgabe grün, Abstimmen gelb, Urlaub blau), leere Wochen ab der laufenden Woche rot.
 * Fortschritt 0–100 %; bei 100 % gibt der Projektleiter frei bzw. lehnt ab (ohne Projekt der Teamleiter). Nicht
 * erreichte Wochenziele wandern automatisch in die nächste Woche und erzeugen einen Vermerk für den Teamleiter.
 * Reine Funktionen.
 */
import { addDays, isoDate, type IsoDate } from '../versioning/dates';

/* Wochen und Quartale (ISO 8601: Woche beginnt Montag, KW 1 enthält den 4. Januar) -------------------------- */

/** Montag der Woche, in der `date` liegt */
export function weekMonday(date: IsoDate): IsoDate {
  const wd = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -wd);
}

/** Sonntag (Ende) der Woche, die am Montag `monday` beginnt */
export const weekSunday = (monday: IsoDate): IsoDate => addDays(monday, 6);

/** ISO-Kalenderwoche und deren Jahr */
export function isoWeek(date: IsoDate): { year: number; week: number } {
  const thursday = addDays(weekMonday(date), 3);
  const year = Number(thursday.slice(0, 4));
  const jan4Monday = weekMonday(isoDate(`${year}-01-04`));
  const week = Math.round((Date.parse(weekMonday(date)) - Date.parse(jan4Monday)) / (7 * 86_400_000)) + 1;
  return { year, week };
}

export interface PlanWeek {
  /** Montag der Woche */
  monday: IsoDate;
  week: number;
  /** Monat (1. des Monats), dem die Woche zugerechnet wird: der des Donnerstags */
  month: IsoDate;
}

/**
 * Wochen eines Quartals: alle Wochen, deren Donnerstag im Quartal liegt (wie die ISO-Zuordnung zum Jahr). Q4 2026 =
 * KW 40 (28.09.) bis KW 53 (28.12.), 14 Wochen.
 */
export function quarterWeeks(year: number, quarter: number): PlanWeek[] {
  if (!Number.isInteger(quarter) || quarter < 1 || quarter > 4) throw new Error(`Ungültiges Quartal: ${quarter}`);
  const firstMonth = (quarter - 1) * 3 + 1;
  const start = isoDate(`${year}-${String(firstMonth).padStart(2, '0')}-01`);
  const endMonth = firstMonth + 2;
  const end = addDays(isoDate(endMonth === 12 ? `${year + 1}-01-01` : `${year}-${String(endMonth + 1).padStart(2, '0')}-01`), -1);
  const weeks: PlanWeek[] = [];
  // erster Donnerstag ab Quartalsbeginn
  let thursday = addDays(weekMonday(start), 3);
  if (thursday < start) thursday = addDays(thursday, 7);
  for (; thursday <= end; thursday = addDays(thursday, 7)) {
    const monday = addDays(thursday, -3);
    weeks.push({ monday, week: isoWeek(monday).week, month: isoDate(`${thursday.slice(0, 7)}-01`) });
  }
  return weeks;
}

/* Farbe nach dem Text ------------------------------------------------------------------------------------------ */

export const TASK_KINDS = ['delivery', 'coordination', 'vacation', 'task'] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export const TASK_KIND_LABELS: Record<TaskKind, string> = { delivery: 'Abgabe', coordination: 'Abstimmen', vacation: 'Urlaub', task: 'Aufgabe' };

/**
 * Art einer Aufgabe aus ihrem Text (Entscheidung 26.11.2026): „Abgabe“ → grün, „abstimmen“/„Abstimmung“ → gelb,
 * „Urlaub“ → blau, sonst normale Aufgabe. Abgabe geht vor Abstimmen.
 */
export function taskKind(text: string): TaskKind {
  const t = text.toLocaleLowerCase('de-DE');
  if (/abgabe/.test(t)) return 'delivery';
  if (/abstimm/.test(t)) return 'coordination';
  if (/urlaub/.test(t)) return 'vacation';
  return 'task';
}

/* Status, Fortschritt, Freigabe ---------------------------------------------------------------------------------- */

export const TASK_STATUSES = ['open', 'submitted', 'approved'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = { open: 'offen', submitted: 'fertig gemeldet, wartet auf Freigabe', approved: 'freigegeben' };

export interface TaskState {
  week: IsoDate;
  progressPct: number;
  status: TaskStatus;
  /** Fortschritt vor der Fertigmeldung (für die Ablehnung) */
  previousPct: number | null;
}

/**
 * Fortschritt setzen: 100 % meldet die Aufgabe fertig (wartet auf Freigabe); unter 100 % ist sie wieder offen.
 * Freigegebene Aufgaben sind abgeschlossen.
 */
export function setProgress(task: TaskState, pct: number): TaskState {
  if (task.status === 'approved') throw new Error('Die Aufgabe ist bereits freigegeben.');
  if (!Number.isInteger(pct) || pct < 0 || pct > 100) throw new Error('Fortschritt muss zwischen 0 und 100 % liegen.');
  if (pct === 100) return { ...task, progressPct: 100, status: 'submitted', previousPct: task.status === 'submitted' ? task.previousPct : task.progressPct };
  return { ...task, progressPct: pct, status: 'open', previousPct: null };
}

/**
 * Entscheidung über eine fertig gemeldete Aufgabe. Ablehnung: Fortschritt zurück auf den Stand vor der Fertigmeldung,
 * Aufgabe wieder offen; liegt ihre Woche schon hinter uns, rückt sie in die laufende Woche (der Vermerk entsteht wegen
 * der Ablehnung, nicht zusätzlich wegen der Woche).
 */
export function decideTask(task: TaskState, approve: boolean, today: IsoDate): TaskState {
  if (task.status !== 'submitted') throw new Error('Nur fertig gemeldete Aufgaben können freigegeben oder abgelehnt werden.');
  if (approve) return { ...task, status: 'approved', previousPct: null };
  const current = weekMonday(today);
  return { week: task.week < current ? current : task.week, progressPct: Math.min(task.previousPct ?? 0, 99), status: 'open', previousPct: null };
}

/**
 * Wochenübertrag: Eine offene Aufgabe, deren Woche vorbei ist (Sonntag vor heute), wandert in die laufende Woche; für
 * jede verfehlte Woche entsteht ein Vermerk. Fertig gemeldete (100 %, wartet auf Freigabe) und freigegebene Aufgaben
 * bleiben in ihrer Woche (Entscheidung 26.11.2026).
 */
export function carryOver(task: TaskState, today: IsoDate): { week: IsoDate; missedWeeks: IsoDate[] } {
  const current = weekMonday(today);
  if (task.status !== 'open' || task.week >= current) return { week: task.week, missedWeeks: [] };
  const missedWeeks: IsoDate[] = [];
  for (let w = weekMonday(task.week); w < current; w = addDays(w, 7)) missedWeeks.push(w);
  return { week: current, missedWeeks };
}

/** Wer gibt frei? Projektaufgaben der Projektleiter, sonst der Teamleiter; nie die eigene Aufgabe (dann eine Stufe höher). */
export type TaskApprover = 'project_lead' | 'team_lead' | 'management';
export function taskApprover(x: { projectId: string | null; assigneeId: string; projectLeadId: string | null; teamLeadId: string | null }): TaskApprover {
  if (x.projectId && x.projectLeadId && x.projectLeadId !== x.assigneeId) return 'project_lead';
  if (x.teamLeadId && x.teamLeadId !== x.assigneeId) return 'team_lead';
  return 'management';
}

/* Vermerke ------------------------------------------------------------------------------------------------------ */

export const TASK_NOTE_KINDS = ['missed', 'rejected'] as const;
export type TaskNoteKind = (typeof TASK_NOTE_KINDS)[number];
export const TASK_NOTE_LABELS: Record<TaskNoteKind, string> = { missed: 'Wochenziel nicht erreicht', rejected: 'Fertigmeldung abgelehnt' };

/* Zellen des Rasters -------------------------------------------------------------------------------------------- */

export type CellTone = 'empty_due' | 'empty' | 'absent' | 'planned';

/**
 * Zustand einer Zelle (Mitarbeiter × Woche): ohne Aufgabe ab der laufenden Woche rot („Aufgabe fehlt“), außer der
 * Mitarbeiter ist die ganze Arbeitswoche abwesend; vergangene leere Wochen bleiben neutral.
 */
export function cellTone(x: { tasks: number; absentWorkdays: number; workdays: number; monday: IsoDate; today: IsoDate }): CellTone {
  if (x.tasks > 0) return 'planned';
  if (x.workdays > 0 && x.absentWorkdays >= x.workdays) return 'absent';
  return x.monday >= weekMonday(x.today) ? 'empty_due' : 'empty';
}

/** Abwesenheit in einer Woche: betroffene Wochentage Mo–Fr (0–4) aus einem Zeitraum */
export function absenceWeekdays(monday: IsoDate, from: IsoDate, to: IsoDate): number[] {
  const out: number[] = [];
  for (let i = 0; i < 5; i++) {
    const d = addDays(monday, i);
    if (d >= from && d <= to) out.push(i);
  }
  return out;
}
