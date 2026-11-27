/**
 * Zeiterfassung (6.1): Zugriff auf Mitarbeiter-Monate, Bearbeitungsrechte (Entscheidung Phase 4: eigene Einträge
 * höchstens 2 Tage rückwirkend, sonst Teamleiter/GF mit „Zeiten korrigieren“), buchbare Projekte und Prüfungen.
 */
import { holidayRegionResolver, inSeries, orgUnitResolver, schema, type Tx } from '@pulse/db';
import {
  addDays,
  blocks,
  checkBreaks,
  checkWorkTime,
  holidaysFor,
  isoDate,
  monthEnd,
  monthStart,
  periodAt,
  visible,
  type BreakModel,
  type CheckLevel,
  type Finding,
  type IsoDate,
  type Target,
  type TimedEntry,
} from '@pulse/domain';
import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { HttpError } from '../context';
import { employeeTarget, loadOrg, loadTeamAssignments } from './org';

export const BOOKABLE_STATUSES = ['offer_preparation', 'offer_submitted', 'commissioned', 'in_progress', 'warranty', 'other'];

export async function timeOptions(tx: Tx) {
  const [o] = await tx.select().from(schema.tenantOptions);
  return {
    levels: { breaks: (o?.breakCheckLevel ?? 'warn') as CheckLevel, workTime: (o?.workTimeCheckLevel ?? 'warn') as CheckLevel },
    workTime: {
      dailyWarnMinutes: o?.dailyWarnMinutes ?? 480,
      dailyMaxMinutes: o?.dailyMaxMinutes ?? 600,
      restMinutes: o?.restMinutes ?? 660,
      averageWeeks: o?.averageWeeks ?? 24,
      averageMinutesPerWorkday: 480,
    },
    ownEntryEditDays: o?.ownEntryEditDays ?? 2,
  };
}

export interface EmployeeAccess {
  emp: typeof schema.employee.$inferSelect;
  target: Target;
  own: boolean;
}

/** Mitarbeiter laden und Sicht prüfen: eigene Daten oder „Zeiten sehen“ im Geltungsbereich. */
export async function employeeAccess(req: FastifyRequest, tx: Tx, employeeId: string | undefined): Promise<EmployeeAccess> {
  let emp: typeof schema.employee.$inferSelect | undefined;
  if (employeeId) [emp] = await tx.select().from(schema.employee).where(eq(schema.employee.id, employeeId));
  else [emp] = await tx.select().from(schema.employee).where(eq(schema.employee.userId, req.auth.userId));
  if (!emp) throw new HttpError(404, 'not_found', employeeId ? 'Mitarbeiter nicht gefunden.' : 'Zu Ihrem Login gibt es in dieser Firma keinen Mitarbeiter-Datensatz.');
  const [org, assignments] = await inSeries(() => loadOrg(tx), () => loadTeamAssignments(tx));
  const target = employeeTarget(org, emp, assignments.get(emp.id), req.auth.today);
  const own = emp.userId === req.auth.userId;
  if (!own && !req.auth.can('time.view', target)) throw new HttpError(404, 'not_found', 'Mitarbeiter nicht gefunden.');
  return { emp, target, own };
}

export async function monthRow(tx: Tx, employeeId: string, month: IsoDate) {
  const [row] = await tx
    .select()
    .from(schema.timesheetMonth)
    .where(and(eq(schema.timesheetMonth.employeeId, employeeId), eq(schema.timesheetMonth.month, monthStart(month))));
  return row ?? null;
}

export type MonthStatus = 'open' | 'submitted' | 'returned' | 'approved' | 'reopened';

/**
 * Darf der Nutzer Einträge dieses Mitarbeiters am Datum ändern?
 * Eigene: Monat offen/zurückgegeben/wiedereröffnet und höchstens `ownEntryEditDays` zurück.
 * „Zeiten korrigieren“: bis zur Freigabe ohne Tagesgrenze (auch während der Prüfung durch den Teamleiter).
 */
export function editRule(req: FastifyRequest, a: EmployeeAccess, status: MonthStatus, ownEntryEditDays: number) {
  const canCorrect = req.auth.can('time.correct', a.target);
  const editableFrom = addDays(req.auth.today, -ownEntryEditDays);
  const ownOpen = a.own && req.auth.can('time.own', { ownerUserId: a.emp.userId }) && ['open', 'returned', 'reopened'].includes(status);
  return {
    canCorrect: canCorrect && status !== 'approved',
    editableFrom,
    check(date: IsoDate) {
      if (status === 'approved') throw new HttpError(409, 'month_approved', 'Der Monat ist freigegeben und gesperrt. Korrekturen nur nach Wiedereröffnen (6.1).');
      if (canCorrect) return;
      if (!ownOpen) throw new HttpError(403, 'forbidden', status === 'submitted' ? 'Der Monat ist eingereicht; Korrekturen macht jetzt der Teamleiter.' : 'Dafür fehlt Ihnen die Berechtigung.');
      if (date < editableFrom) {
        throw new HttpError(403, 'too_old', `Eigene Zeiten lassen sich höchstens ${ownEntryEditDays} Tage rückwirkend ändern. Bitte an Teamleiter oder Geschäftsführung wenden.`);
      }
      if (date > addDays(req.auth.today, 31)) throw new HttpError(400, 'validation', 'Zeiten für mehr als einen Monat im Voraus sind nicht möglich.');
    },
  };
}

/** Buchbarkeit von Projekt, Phase und Tätigkeit prüfen (6.1 Regeln je Projekt, 5.1.1 Spalte „Aktiv“). */
export async function assertBookable(
  tx: Tx,
  input: { projectId: string; phaseId: string | null; activityId: string | null; remark: string | null },
): Promise<typeof schema.project.$inferSelect> {
  const [p] = await tx.select().from(schema.project).where(eq(schema.project.id, input.projectId));
  if (!p) throw new HttpError(400, 'validation', 'Projekt nicht gefunden.');
  if (p.systemKind === null) {
    if (!BOOKABLE_STATUSES.includes(p.status)) throw new HttpError(409, 'not_bookable', `Auf ${p.number} kann nicht gebucht werden (Status).`);
    if (p.timeBookingRule === 'locked') throw new HttpError(409, 'not_bookable', `Die Zeiterfassung auf ${p.number} ist gesperrt.`);
    if (p.timeBookingRule === 'phase_required' && !input.phaseId) throw new HttpError(400, 'validation', `Auf ${p.number} ist die Phase Pflicht.`);
  }
  if (p.remarkRequired && !input.remark) throw new HttpError(400, 'validation', `Auf ${p.number} ist eine Bemerkung Pflicht.`);
  if (input.phaseId) {
    const phases = await tx.select().from(schema.phase).where(eq(schema.phase.projectId, p.id));
    const ph = phases.find((x) => x.id === input.phaseId);
    if (!ph) throw new HttpError(400, 'validation', 'Die Phase gehört nicht zum Projekt.');
    if (phases.some((x) => x.parentId === ph.id)) throw new HttpError(400, 'validation', 'Auf übergeordnete Phasen wird nicht gebucht (5.1.1).');
    if (ph.activeMode !== 'all' && ph.activeMode !== 'time_only') throw new HttpError(409, 'not_bookable', `Auf „${ph.name}“ ist keine Zeiterfassung erlaubt.`);
  }
  return p;
}

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Dauer aus Beginn/Ende/Pause oder direkt; Plausibilität. */
export function durationOf(input: { startTime: string | null; endTime: string | null; breakMinutes: number; durationMinutes: number | null }): number {
  if (input.startTime && input.endTime) {
    const d = minutesOf(input.endTime) - minutesOf(input.startTime) - input.breakMinutes;
    if (d <= 0) throw new HttpError(400, 'validation', 'Ende muss nach Beginn liegen (abzüglich Pause).');
    if (input.durationMinutes !== null && input.durationMinutes !== d) throw new HttpError(400, 'validation', 'Dauer passt nicht zu Beginn, Ende und Pause.');
    return d;
  }
  if (input.startTime || input.endTime) throw new HttpError(400, 'validation', 'Beginn und Ende nur gemeinsam angeben.');
  if (!input.durationMinutes || input.durationMinutes <= 0 || input.durationMinutes > 1440) throw new HttpError(400, 'validation', 'Dauer zwischen 1 Minute und 24 Stunden angeben.');
  return input.durationMinutes;
}

/** Arbeitseinträge für Prüfungen: ohne Feiertags-/Abwesenheitsbuchungen und Monatssummen. */
export async function workEntries(tx: Tx, employeeId: string, from: IsoDate, to: IsoDate) {
  const rows = await tx
    .select()
    .from(schema.timeEntry)
    .where(and(eq(schema.timeEntry.employeeId, employeeId), gte(schema.timeEntry.date, from), lte(schema.timeEntry.date, to), eq(schema.timeEntry.source, 'manual')));
  return rows;
}

export function toTimed(rows: readonly { date: string; startTime: string | null; endTime: string | null; breakMinutes: number; durationMinutes: number }[]): TimedEntry[] {
  return rows.map((r) => ({ date: isoDate(r.date), start: hhmm(r.startTime), end: hhmm(r.endTime), breakMinutes: r.breakMinutes, minutes: r.durationMinutes }));
}

/** Feiertage (Datum) des Mitarbeiters für ein Jahr – für die Sonn-/Feiertagskennzeichnung. */
export async function holidayDates(tx: Tx, tenantId: string, employeeId: string, years: number[]): Promise<Set<IsoDate>> {
  const regionAt = await holidayRegionResolver(tx, tenantId);
  const ouAt = await orgUnitResolver(tx, tenantId, employeeId);
  const out = new Set<IsoDate>();
  for (const y of years) {
    const r = regionAt(ouAt(isoDate(`${y}-07-01`)), { country: null, region: null });
    for (const h of holidaysFor(r.country, r.region, y)) if (h.fraction === 1) out.add(h.date);
  }
  return out;
}

/** Pausenmodell am Datum aus dem Beschäftigungszeitraum. */
export async function breakModelAt(tx: Tx, employeeId: string, date: IsoDate): Promise<BreakModel | null> {
  const periods = await tx.select().from(schema.employmentPeriod).where(eq(schema.employmentPeriod.employeeId, employeeId));
  const p = periodAt(periods.map((x) => ({ ...x, validFrom: isoDate(x.validFrom), validTo: x.validTo ? isoDate(x.validTo) : null })), date);
  return (p?.breakModel as BreakModel | null) ?? null;
}

/**
 * Prüfungen für einen Zeitraum (Pausen je Tag, Arbeitszeitgesetz), gefiltert nach den Stufen des Mandanten.
 * `override` ersetzt die Einträge eines Tages (Vorschau beim Speichern).
 */
export async function findingsFor(
  tx: Tx,
  tenantId: string,
  employeeId: string,
  from: IsoDate,
  to: IsoDate,
  override?: { date: IsoDate; rows: { date: string; startTime: string | null; endTime: string | null; breakMinutes: number; durationMinutes: number; id?: string }[] },
): Promise<{ findings: Finding[]; blocking: Finding[] }> {
  const opts = await timeOptions(tx);
  const windowStart = addDays(from, -opts.workTime.averageWeeks * 7);
  let rows = await workEntries(tx, employeeId, windowStart, addDays(to, 1));
  if (override) rows = [...rows.filter((r) => r.date !== override.date), ...(override.rows as typeof rows)];
  const timed = toTimed(rows);
  const findings: Finding[] = [];
  const years = [...new Set([Number(from.slice(0, 4)), Number(to.slice(0, 4))])];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const day = timed.filter((t) => t.date === d);
    if (day.length > 0) findings.push(...checkBreaks(d, day, await breakModelAt(tx, employeeId, d)));
  }
  findings.push(...checkWorkTime({ from, to, entries: timed, holidays: await holidayDates(tx, tenantId, employeeId, years), options: opts.workTime }));
  const shown = findings.filter((f) => visible(f, opts.levels)).sort((a, b) => (a.date < b.date ? -1 : 1));
  return { findings: shown, blocking: shown.filter((f) => blocks(f, opts.levels)) };
}

/** Monat eines Datums gesperrt? (freigegeben) */
export async function assertMonthsOpen(tx: Tx, employeeId: string, dates: IsoDate[]): Promise<void> {
  const months = [...new Set(dates.map((d) => monthStart(d)))];
  const rows = await tx
    .select()
    .from(schema.timesheetMonth)
    .where(and(eq(schema.timesheetMonth.employeeId, employeeId), inArray(schema.timesheetMonth.month, months)));
  const approved = rows.find((r) => r.status === 'approved');
  if (approved) throw new HttpError(409, 'month_approved', `Der Monat ${approved.month.slice(0, 7)} ist freigegeben und gesperrt.`);
}

export const monthRange = (month: IsoDate) => ({ from: monthStart(month), to: monthEnd(month) });
export { hhmm };
