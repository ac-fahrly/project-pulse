/**
 * Quartalsplan (Erweiterung 26.11.2026, Bezug 5.3): Wochenaufgaben je Mitarbeiter als To-do-Liste.
 * - Sehen: alle angemeldeten Mitarbeiter (Leseansicht); planen mit „Quartalsplan bearbeiten“ – Teamleiter für ihr Team,
 *   Projektleiter für ihre Projekte, Geschäftsführung alles.
 * - Fortschritt 0–100 % setzt der Mitarbeiter selbst (oder wer planen darf); 100 % = fertig gemeldet. Freigabe/Ablehnung
 *   durch den Projektleiter, ohne Projekt durch den Teamleiter, nie die eigene Aufgabe (dann eine Stufe höher).
 * - Offene Aufgaben vergangener Wochen wandern beim Lesen in die laufende Woche; je verfehlter Woche ein Vermerk für den
 *   Teamleiter. Ablehnung = Vermerk mit Begründung. Abwesenheiten (6.2) und Feiertage kommen automatisch.
 */
import { inSeries, schema, type Db, type Tx } from '@pulse/db';
import {
  absenceWeekdays,
  addDays,
  assignmentAt,
  carryOver,
  cellTone,
  decideTask,
  isoDate,
  isoWeek,
  quarterOf,
  quarterWeeks,
  setProgress,
  taskApprover,
  taskKind,
  TASK_NOTE_LABELS,
  TASK_STATUS_LABELS,
  weekMonday,
  weekSunday,
  ForbiddenError,
  type IsoDate,
  type TaskApprover,
  type TaskNoteKind,
  type TaskStatus,
  type Target,
} from '@pulse/domain';
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { employeeTarget, teamAt } from '../lib/org';
import { loadProjectScope, projectPlacement, projectTarget, type ProjectScope } from '../lib/projects';
import { BOOKABLE_STATUSES, holidayDates } from '../lib/time';
import { IdParams, sentFields, zDate } from '../lib/validation';

type TaskRow = typeof schema.taskPlanItem.$inferSelect;
type EmployeeRow = typeof schema.employee.$inferSelect;

const APPROVER_LABELS: Record<TaskApprover, string> = { project_lead: 'Projektleiter', team_lead: 'Teamleiter', management: 'Geschäftsführung' };
const fullName = (e: Pick<EmployeeRow, 'firstName' | 'lastName'>) => `${e.firstName} ${e.lastName}`;

/** Kontext für Rechte und Zuordnungen (Team, Teamleiter, Projektleiter „gültig ab“) */
interface PlanContext {
  scope: ProjectScope;
  emps: Map<string, EmployeeRow>;
  leaders: { teamId: string; employeeId: string | null; validFrom: IsoDate }[];
  me: EmployeeRow | null;
}

async function loadPlanContext(req: FastifyRequest, tx: Tx): Promise<PlanContext> {
  const [scope, emps, leaders] = await inSeries(
    () => loadProjectScope(tx),
    () => tx.select().from(schema.employee).orderBy(asc(schema.employee.lastName), asc(schema.employee.firstName)),
    () => tx.select().from(schema.teamLeaderAssignment),
  );
  return {
    scope,
    emps: new Map(emps.map((e) => [e.id, e])),
    leaders: leaders.map((l) => ({ teamId: l.teamId, employeeId: l.employeeId, validFrom: isoDate(l.validFrom) })),
    me: emps.find((e) => e.userId === req.auth.userId) ?? null,
  };
}

const empTarget = (c: PlanContext, employeeId: string, date: IsoDate): Target => {
  const e = c.emps.get(employeeId);
  return e ? employeeTarget(c.scope.org, e, c.scope.teamAssignments.get(employeeId), date) : { teamId: null, orgUnitIds: [] };
};
const teamOf = (c: PlanContext, employeeId: string, date: IsoDate) => teamAt(c.scope.teamAssignments.get(employeeId), date);
const teamLeadOf = (c: PlanContext, teamId: string | null, date: IsoDate) =>
  teamId ? (assignmentAt(c.leaders.filter((l) => l.teamId === teamId), date)?.employeeId ?? null) : null;

/** planen dürfen: Mitarbeiter im eigenen Geltungsbereich (Teamleiter, GF) oder Aufgabe in einem eigenen Projekt (PL) */
function canPlan(req: FastifyRequest, c: PlanContext, employeeId: string, week: IsoDate, projectId: string | null): boolean {
  if (req.auth.can('taskplan.edit', empTarget(c, employeeId, week))) return true;
  return !!projectId && req.auth.can('taskplan.edit', projectTarget(c.scope, projectId, week));
}

/** Freigabe: zuständig ist, wer es heute ist (Projektleiter des Projekts, sonst Teamleiter des Mitarbeiters) */
function approverOf(req: FastifyRequest, c: PlanContext, t: Pick<TaskRow, 'employeeId' | 'projectId'>) {
  const today = req.auth.today;
  const projectLeadId = t.projectId ? projectPlacement(c.scope, t.projectId, today).managerId : null;
  const teamLeadId = teamLeadOf(c, teamOf(c, t.employeeId, today), today);
  const kind = taskApprover({ projectId: t.projectId, assigneeId: t.employeeId, projectLeadId, teamLeadId });
  const personId = kind === 'project_lead' ? projectLeadId : kind === 'team_lead' ? teamLeadId : null;
  const person = personId ? c.emps.get(personId) : undefined;
  return { kind, personId, label: person ? `${APPROVER_LABELS[kind]} ${fullName(person)}` : APPROVER_LABELS[kind] };
}

function canDecide(req: FastifyRequest, c: PlanContext, t: Pick<TaskRow, 'employeeId' | 'projectId'>): boolean {
  if (c.me?.id === t.employeeId) return false;
  // Geschäftsführung (mandantenweites Recht) entscheidet immer, auch stellvertretend
  if (req.auth.can('taskplan.approve', {})) return true;
  const a = approverOf(req, c, t);
  if (!c.me || a.personId !== c.me.id) return false;
  return a.kind === 'project_lead' && t.projectId
    ? req.auth.can('taskplan.approve', projectTarget(c.scope, t.projectId, req.auth.today))
    : req.auth.can('taskplan.approve', empTarget(c, t.employeeId, req.auth.today));
}

/** Vermerk sehen: Teamleiter des Teams, Projektleiter des Projekts, GF; Vermerke über sich selbst nur mit Mandanten-Geltung */
function canSeeNote(req: FastifyRequest, c: PlanContext, n: { employeeId: string; teamId: string | null; projectId: string | null }): boolean {
  if (req.auth.can('taskplan.edit', {})) return true;
  if (c.me?.id === n.employeeId) return false;
  const team = n.teamId ? c.scope.org.teams.find((t) => t.id === n.teamId) : undefined;
  if (team && req.auth.can('taskplan.edit', { teamId: team.id, orgUnitIds: c.scope.org.pathOf(team.orgUnitId) })) return true;
  return !!n.projectId && req.auth.can('taskplan.edit', projectTarget(c.scope, n.projectId, req.auth.today));
}

/**
 * Wochenübertrag beim Lesen: offene Aufgaben vergangener Wochen rücken in die laufende Woche, je verfehlter Woche ein
 * Vermerk (idempotent über den eindeutigen Index je Aufgabe und Woche).
 */
export async function syncTaskCarryOver(tx: Tx, tenantId: string, today: IsoDate, c: Pick<PlanContext, 'scope'>): Promise<number> {
  const current = weekMonday(today);
  const due = await tx
    .select()
    .from(schema.taskPlanItem)
    .where(and(eq(schema.taskPlanItem.status, 'open'), lt(schema.taskPlanItem.week, current)));
  for (const t of due) {
    const r = carryOver({ week: isoDate(t.week), progressPct: t.progressPct, status: 'open', previousPct: t.previousPct }, today);
    if (r.missedWeeks.length === 0) continue;
    await tx.update(schema.taskPlanItem).set({ week: r.week, carriedCount: t.carriedCount + r.missedWeeks.length }).where(eq(schema.taskPlanItem.id, t.id));
    for (const w of r.missedWeeks) {
      await tx
        .insert(schema.taskPlanNote)
        .values({
          tenantId,
          employeeId: t.employeeId,
          taskId: t.id,
          projectId: t.projectId,
          teamId: teamAt(c.scope.teamAssignments.get(t.employeeId), w),
          week: w,
          kind: 'missed',
          taskText: t.text,
          progressPct: t.progressPct,
        })
        .onConflictDoNothing();
    }
  }
  return due.length;
}

const TaskBody = z.object({
  employeeId: z.uuid(),
  week: zDate,
  text: z.string().trim().min(1, 'Pflichtfeld').max(500),
  projectId: z.uuid().nullable().default(null),
  phaseId: z.uuid().nullable().default(null),
});
const PatchBody = TaskBody.partial();
const QuarterQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  quarter: z.coerce.number().int().min(1).max(4).optional(),
  teamId: z.uuid().optional(),
});
const NotesQuery = z.object({
  teamId: z.uuid().optional(),
  employeeId: z.uuid().optional(),
  kind: z.enum(['missed', 'rejected']).optional(),
  open: z.enum(['1', '0']).optional(),
  from: zDate.optional(),
  to: zDate.optional(),
});

export async function taskPlanRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /** Projekt und Phase prüfen: buchbares Projekt (wie Zeiterfassung 6.1), Phase des Projekts und nicht gesperrt */
  async function checkProject(tx: Tx, projectId: string | null, phaseId: string | null) {
    if (!projectId) {
      if (phaseId) throw new HttpError(400, 'validation', 'Eine Phase gibt es nur mit Projekt.');
      return;
    }
    const [p] = await tx.select().from(schema.project).where(eq(schema.project.id, projectId));
    if (!p) throw new HttpError(404, 'not_found', 'Projekt nicht gefunden.');
    if (!BOOKABLE_STATUSES.includes(p.status)) throw new HttpError(409, 'not_plannable', `Für ${p.number} können keine Aufgaben geplant werden (Status).`);
    if (phaseId) {
      const [ph] = await tx.select().from(schema.phase).where(and(eq(schema.phase.id, phaseId), eq(schema.phase.projectId, projectId)));
      if (!ph) throw new HttpError(400, 'validation', 'Die Phase gehört nicht zum Projekt.');
      if (ph.activeMode === 'locked') throw new HttpError(409, 'phase_locked', 'Die Phase ist gesperrt.');
    }
  }

  async function checkEmployed(tx: Tx, employeeId: string, week: IsoDate) {
    const periods = await tx.select().from(schema.employmentPeriod).where(eq(schema.employmentPeriod.employeeId, employeeId));
    const end = weekSunday(week);
    if (!periods.some((p) => p.validFrom <= end && (!p.validTo || p.validTo >= week))) {
      throw new HttpError(409, 'not_employed', 'Der Mitarbeiter ist in dieser Woche nicht beschäftigt.');
    }
  }

  async function loadTask(tx: Tx, id: string): Promise<TaskRow> {
    const [t] = await tx.select().from(schema.taskPlanItem).where(eq(schema.taskPlanItem.id, id));
    if (!t) throw new HttpError(404, 'not_found', 'Aufgabe nicht gefunden.');
    return t;
  }

  /** Aufgaben für die Ausgabe anreichern (Projekt, Phase, Art, Rechte) */
  async function describeTasks(req: FastifyRequest, tx: Tx, c: PlanContext, rows: TaskRow[]) {
    const projectIds = [...new Set(rows.map((r) => r.projectId).filter((x): x is string => !!x))];
    const phaseIds = [...new Set(rows.map((r) => r.phaseId).filter((x): x is string => !!x))];
    const [projects, phases] = await inSeries(
      () => (projectIds.length ? tx.select().from(schema.project).where(inArray(schema.project.id, projectIds)) : Promise.resolve([])),
      () => (phaseIds.length ? tx.select().from(schema.phase).where(inArray(schema.phase.id, phaseIds)) : Promise.resolve([])),
    );
    return rows.map((t) => {
      const p = projects.find((x) => x.id === t.projectId);
      const ph = phases.find((x) => x.id === t.phaseId);
      const week = isoDate(t.week);
      const emp = c.emps.get(t.employeeId);
      const own = !!c.me && c.me.id === t.employeeId;
      const plan = canPlan(req, c, t.employeeId, week, t.projectId);
      return {
        id: t.id,
        employeeId: t.employeeId,
        employeeName: emp ? fullName(emp) : '',
        week,
        weekNo: isoWeek(week).week,
        originWeek: isoDate(t.originWeek),
        text: t.text,
        kind: taskKind(t.text),
        projectId: t.projectId,
        projectNumber: p?.number ?? null,
        projectName: p?.name ?? null,
        phaseId: t.phaseId,
        phaseLabel: ph ? [ph.code, ph.name].filter(Boolean).join(' ') : null,
        progressPct: t.progressPct,
        status: t.status as TaskStatus,
        statusLabel: TASK_STATUS_LABELS[t.status as TaskStatus],
        carriedCount: t.carriedCount,
        sort: t.sort,
        decisionComment: t.decisionComment,
        approver: approverOf(req, c, t).label,
        own,
        canEdit: plan && t.status !== 'approved',
        canProgress: (own || plan) && t.status !== 'approved',
        canDecide: t.status === 'submitted' && canDecide(req, c, t),
      };
    });
  }

  /** Raster des Quartals: Mitarbeiter-Spalten (nach OE gruppiert), Wochen-Zeilen, Aufgaben, Abwesenheiten, Feiertage */
  app.get('/taskplan', async (req) => {
    const q = QuarterQuery.parse(req.query);
    const today = req.auth.today;
    const cur = quarterOf(today);
    const { year, quarter } = q.year && q.quarter ? { year: q.year, quarter: q.quarter } : { year: cur.year, quarter: cur.q };
    const weeks = quarterWeeks(year, quarter);
    const from = weeks[0]!.monday;
    const to = weekSunday(weeks.at(-1)!.monday);
    const ref = today < from ? from : today > to ? to : today;
    return req.auth.db(async (tx) => {
      let c = await loadPlanContext(req, tx);
      await syncTaskCarryOver(tx, req.auth.tenantId, today, c);
      c = await loadPlanContext(req, tx);
      const [periods, categories, tasks, absences, types] = await inSeries(
        () => tx.select().from(schema.employmentPeriod),
        () => tx.select().from(schema.employeeCategory),
        () => tx.select().from(schema.taskPlanItem).where(and(gte(schema.taskPlanItem.week, from), lte(schema.taskPlanItem.week, to))).orderBy(asc(schema.taskPlanItem.sort), asc(schema.taskPlanItem.createdAt)),
        () => tx.select().from(schema.absence).where(and(lte(schema.absence.dateFrom, to), gte(schema.absence.dateTo, from), inArray(schema.absence.status, ['requested', 'approved']))),
        () => tx.select().from(schema.absenceType),
      );
      const { org } = c.scope;
      const employed = [...c.emps.values()].filter((e) => periods.some((p) => p.employeeId === e.id && p.validFrom <= to && (!p.validTo || p.validTo >= from)));
      const columns = employed
        .map((e) => {
          const teamId = teamOf(c, e.id, ref);
          const team = org.teams.find((t) => t.id === teamId) ?? null;
          const unit = team ? (org.units.find((u) => u.id === team.orgUnitId) ?? null) : null;
          const period = periods.filter((p) => p.employeeId === e.id).sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1)).filter((p) => p.validFrom <= to).at(-1);
          return {
            id: e.id,
            name: fullName(e),
            shortcode: e.shortcode,
            teamId,
            teamName: team?.name ?? '–',
            orgUnitId: unit?.id ?? null,
            orgUnitName: unit?.name ?? 'ohne Organisationseinheit',
            category: categories.find((k) => k.id === period?.categoryId)?.name ?? null,
            isMe: c.me?.id === e.id,
            canPlan: weeks.some((w) => canPlan(req, c, e.id, w.monday, null)),
          };
        })
        .filter((col) => !q.teamId || col.teamId === q.teamId)
        .sort((a, b) => a.orgUnitName.localeCompare(b.orgUnitName, 'de') || a.teamName.localeCompare(b.teamName, 'de') || a.name.localeCompare(b.name, 'de'));
      const ids = new Set(columns.map((x) => x.id));
      const shown = await describeTasks(req, tx, c, tasks.filter((t) => ids.has(t.employeeId)));

      // Feiertage und Arbeitstage je Mitarbeiter (Wochentage mit Sollzeit im Beschäftigungszeitraum)
      const years = [...new Set([from.slice(0, 4), to.slice(0, 4)].map(Number))];
      const cells: Record<string, Record<string, unknown>> = {};
      for (const col of columns) {
        const holidays = await holidayDates(tx, req.auth.tenantId, col.id, years);
        const own = periods.filter((p) => p.employeeId === col.id);
        cells[col.id] = {};
        for (const w of weeks) {
          let workdays = 0;
          let absentWorkdays = 0;
          const holidayDays: number[] = [];
          const items = absences
            .filter((a) => a.employeeId === col.id && a.dateFrom <= weekSunday(w.monday) && a.dateTo >= w.monday)
            .map((a) => {
              const type = types.find((t) => t.id === a.absenceTypeId);
              return { id: a.id, typeName: type?.name ?? 'Abwesenheit', kind: type?.kind ?? 'vacation', status: a.status, days: absenceWeekdays(w.monday, isoDate(a.dateFrom), isoDate(a.dateTo)) };
            })
            .filter((a) => a.days.length > 0);
          for (let i = 0; i < 5; i++) {
            const day = addDays(w.monday, i);
            const p = own.find((x) => x.validFrom <= day && (!x.validTo || x.validTo >= day));
            const minutes = p ? [p.minutesMon, p.minutesTue, p.minutesWed, p.minutesThu, p.minutesFri][i]! : 0;
            if (holidays.has(day)) holidayDays.push(i);
            if (minutes <= 0 || holidays.has(day)) continue;
            workdays++;
            if (items.some((a) => a.status === 'approved' && a.days.includes(i))) absentWorkdays++;
          }
          const count = shown.filter((t) => t.employeeId === col.id && t.week === w.monday).length;
          cells[col.id]![w.monday] = { absences: items, holidays: holidayDays, workdays, tone: cellTone({ tasks: count, absentWorkdays, workdays, monday: w.monday, today }) };
        }
      }
      const teams = org.teams.filter((t) => [...c.emps.keys()].some((id) => teamOf(c, id, ref) === t.id)).map((t) => ({ id: t.id, name: t.name }));
      return {
        year,
        quarter,
        today,
        currentWeek: weekMonday(today),
        weeks,
        columns,
        teams,
        tasks: shown,
        cells,
        me: c.me ? { id: c.me.id, name: fullName(c.me) } : null,
        canPlanAny: columns.some((x) => x.canPlan) || req.auth.can('taskplan.edit', {}),
        canPlanProjects: hasProjectPlanning(req, c),
      };
    });
  });

  /** darf in irgendeinem Projekt planen (Projektleiter) */
  function hasProjectPlanning(req: FastifyRequest, c: PlanContext): boolean {
    return [...c.scope.managers.keys()].some((pid) => req.auth.can('taskplan.edit', projectTarget(c.scope, pid, req.auth.today)));
  }

  /** Projekte und Phasen zur Auswahl; `own` = Projekt, in dem man als Projektleiter planen darf */
  app.get('/taskplan/projects', async (req) =>
    req.auth.db(async (tx) => {
      const c = await loadPlanContext(req, tx);
      const [projects, phases] = await inSeries(
        () => tx.select().from(schema.project).where(inArray(schema.project.status, BOOKABLE_STATUSES)).orderBy(asc(schema.project.number)),
        () => tx.select().from(schema.phase).orderBy(asc(schema.phase.sort)),
      );
      return projects.map((p) => ({
        id: p.id,
        number: p.number,
        name: p.name,
        own: req.auth.can('taskplan.edit', projectTarget(c.scope, p.id, req.auth.today)),
        phases: phases
          .filter((ph) => ph.projectId === p.id && ph.activeMode !== 'locked')
          .map((ph) => ({ id: ph.id, label: [ph.code, ph.name].filter(Boolean).join(' '), parentId: ph.parentId }))
          // natürliche Reihenfolge nach Kürzel: LP1, LP2 … LP8, LP8.1, N01-LP3
          .sort((a, b) => a.label.localeCompare(b.label, 'de', { numeric: true })),
      }));
    }),
  );

  app.post('/taskplan/tasks', async (req, reply) => {
    const body = TaskBody.parse(req.body);
    const week = weekMonday(isoDate(body.week));
    return req.auth.db(async (tx) => {
      const c = await loadPlanContext(req, tx);
      if (!c.emps.has(body.employeeId)) throw new HttpError(404, 'not_found', 'Mitarbeiter nicht gefunden.');
      if (!canPlan(req, c, body.employeeId, week, body.projectId)) throw new ForbiddenError('taskplan.edit');
      if (week < weekMonday(req.auth.today)) throw new HttpError(409, 'past_week', 'Vergangene Wochen können nicht mehr geplant werden.');
      await checkEmployed(tx, body.employeeId, week);
      await checkProject(tx, body.projectId, body.phaseId);
      const existing = await tx
        .select({ sort: schema.taskPlanItem.sort })
        .from(schema.taskPlanItem)
        .where(and(eq(schema.taskPlanItem.employeeId, body.employeeId), eq(schema.taskPlanItem.week, week)));
      const [row] = await tx
        .insert(schema.taskPlanItem)
        .values({
          tenantId: req.auth.tenantId,
          employeeId: body.employeeId,
          week,
          originWeek: week,
          text: body.text,
          projectId: body.projectId,
          phaseId: body.phaseId,
          sort: existing.reduce((m, r) => Math.max(m, r.sort), 0) + 1,
          createdBy: req.auth.userId,
        })
        .returning({ id: schema.taskPlanItem.id });
      reply.status(201);
      return row;
    });
  });

  app.patch('/taskplan/tasks/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = sentFields(PatchBody.parse(req.body), req.body);
    return req.auth.db(async (tx) => {
      const c = await loadPlanContext(req, tx);
      const t = await loadTask(tx, id);
      if (t.status === 'approved') throw new HttpError(409, 'approved', 'Freigegebene Aufgaben können nicht mehr geändert werden.');
      if (!canPlan(req, c, t.employeeId, isoDate(t.week), t.projectId)) throw new ForbiddenError('taskplan.edit');
      const next = {
        employeeId: body.employeeId ?? t.employeeId,
        week: body.week ? weekMonday(isoDate(body.week)) : isoDate(t.week),
        text: body.text ?? t.text,
        projectId: body.projectId !== undefined ? body.projectId : t.projectId,
        phaseId: body.phaseId !== undefined ? body.phaseId : body.projectId !== undefined && body.projectId !== t.projectId ? null : t.phaseId,
      };
      if (!c.emps.has(next.employeeId)) throw new HttpError(404, 'not_found', 'Mitarbeiter nicht gefunden.');
      if (!canPlan(req, c, next.employeeId, next.week, next.projectId)) throw new ForbiddenError('taskplan.edit');
      if (next.week !== isoDate(t.week) && next.week < weekMonday(req.auth.today)) throw new HttpError(409, 'past_week', 'In vergangene Wochen kann nicht verschoben werden.');
      if (next.employeeId !== t.employeeId || next.week !== isoDate(t.week)) await checkEmployed(tx, next.employeeId, next.week);
      if (next.projectId !== t.projectId || next.phaseId !== t.phaseId) await checkProject(tx, next.projectId, next.phaseId);
      await tx.update(schema.taskPlanItem).set({ ...next, updatedBy: req.auth.userId, updatedAt: new Date() }).where(eq(schema.taskPlanItem.id, id));
      return { ok: true };
    });
  });

  app.delete('/taskplan/tasks/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const c = await loadPlanContext(req, tx);
      const t = await loadTask(tx, id);
      if (!canPlan(req, c, t.employeeId, isoDate(t.week), t.projectId)) throw new ForbiddenError('taskplan.edit');
      if (t.status === 'approved') throw new HttpError(409, 'approved', 'Freigegebene Aufgaben bleiben als Nachweis erhalten.');
      await tx.delete(schema.taskPlanItem).where(eq(schema.taskPlanItem.id, id));
      return { ok: true };
    });
  });

  /** Fortschritt 0–100 % (Schieberegler); 100 % meldet fertig an den Freigebenden */
  app.post('/taskplan/tasks/:id/progress', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { pct } = z.object({ pct: z.number().int().min(0).max(100) }).parse(req.body);
    return req.auth.db(async (tx) => {
      const c = await loadPlanContext(req, tx);
      const t = await loadTask(tx, id);
      const own = !!c.me && c.me.id === t.employeeId;
      if (!own && !canPlan(req, c, t.employeeId, isoDate(t.week), t.projectId)) throw new ForbiddenError('taskplan.edit');
      if (t.status === 'approved') throw new HttpError(409, 'approved', 'Die Aufgabe ist bereits freigegeben.');
      const next = setProgress({ week: isoDate(t.week), progressPct: t.progressPct, status: t.status as TaskStatus, previousPct: t.previousPct }, pct);
      await tx
        .update(schema.taskPlanItem)
        .set({
          progressPct: next.progressPct,
          status: next.status,
          previousPct: next.previousPct,
          submittedAt: next.status === 'submitted' ? (t.submittedAt ?? new Date()) : null,
          updatedBy: req.auth.userId,
          updatedAt: new Date(),
        })
        .where(eq(schema.taskPlanItem.id, id));
      return { status: next.status, progressPct: next.progressPct, approver: next.status === 'submitted' ? approverOf(req, c, t).label : null };
    });
  });

  /** Freigeben oder ablehnen (Ablehnung mit Begründung → Vermerk für den Teamleiter) */
  app.post('/taskplan/tasks/:id/decision', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.object({ approve: z.boolean(), comment: z.string().trim().max(1000).optional() }).parse(req.body);
    if (!body.approve && !body.comment) throw new HttpError(400, 'validation', 'Bitte begründen Sie die Ablehnung.');
    return req.auth.db(async (tx) => {
      const c = await loadPlanContext(req, tx);
      const t = await loadTask(tx, id);
      if (t.status !== 'submitted') throw new HttpError(409, 'not_submitted', 'Die Aufgabe ist nicht fertig gemeldet.');
      if (!canDecide(req, c, t)) throw new ForbiddenError('taskplan.approve');
      const next = decideTask({ week: isoDate(t.week), progressPct: t.progressPct, status: 'submitted', previousPct: t.previousPct }, body.approve, req.auth.today);
      await tx
        .update(schema.taskPlanItem)
        .set({
          week: next.week,
          progressPct: next.progressPct,
          status: next.status,
          previousPct: null,
          submittedAt: null,
          decidedAt: new Date(),
          decidedBy: req.auth.userId,
          decisionComment: body.comment ?? null,
          updatedBy: req.auth.userId,
          updatedAt: new Date(),
        })
        .where(eq(schema.taskPlanItem.id, id));
      if (!body.approve) {
        await tx.insert(schema.taskPlanNote).values({
          tenantId: req.auth.tenantId,
          employeeId: t.employeeId,
          taskId: t.id,
          projectId: t.projectId,
          teamId: teamOf(c, t.employeeId, isoDate(t.week)),
          week: isoDate(t.week),
          kind: 'rejected',
          taskText: t.text,
          progressPct: t.progressPct,
          comment: body.comment ?? null,
          createdBy: req.auth.userId,
        });
      }
      return { status: next.status };
    });
  });

  /** Fertig gemeldete Aufgaben, die ich freigeben darf (Seite Freigaben, Zähler) */
  app.get('/taskplan/approvals', async (req) =>
    req.auth.db(async (tx) => {
      let c = await loadPlanContext(req, tx);
      await syncTaskCarryOver(tx, req.auth.tenantId, req.auth.today, c);
      c = await loadPlanContext(req, tx);
      const rows = await tx.select().from(schema.taskPlanItem).where(eq(schema.taskPlanItem.status, 'submitted')).orderBy(asc(schema.taskPlanItem.submittedAt));
      return describeTasks(req, tx, c, rows.filter((t) => canDecide(req, c, t)));
    }),
  );

  /** Vermerke (Datenbank aller Vermerke) im eigenen Geltungsbereich */
  async function visibleNotes(req: FastifyRequest, tx: Tx, c: PlanContext) {
    const rows = await tx.select().from(schema.taskPlanNote).orderBy(desc(schema.taskPlanNote.week), desc(schema.taskPlanNote.createdAt));
    return rows.filter((n) => canSeeNote(req, c, n));
  }

  app.get('/taskplan/notes', async (req) => {
    const q = NotesQuery.parse(req.query);
    return req.auth.db(async (tx) => {
      let c = await loadPlanContext(req, tx);
      await syncTaskCarryOver(tx, req.auth.tenantId, req.auth.today, c);
      c = await loadPlanContext(req, tx);
      const notes = (await visibleNotes(req, tx, c)).filter(
        (n) =>
          (!q.teamId || n.teamId === q.teamId) &&
          (!q.employeeId || n.employeeId === q.employeeId) &&
          (!q.kind || n.kind === q.kind) &&
          (!q.open || (q.open === '1') === !n.acknowledgedAt) &&
          (!q.from || n.week >= q.from) &&
          (!q.to || n.week <= q.to),
      );
      const projectIds = [...new Set(notes.map((n) => n.projectId).filter((x): x is string => !!x))];
      const projects = projectIds.length ? await tx.select().from(schema.project).where(inArray(schema.project.id, projectIds)) : [];
      const users = await tx.select({ id: schema.employee.id, userId: schema.employee.userId, firstName: schema.employee.firstName, lastName: schema.employee.lastName }).from(schema.employee);
      const byUser = (uid: string | null) => {
        const e = uid ? users.find((u) => u.userId === uid) : undefined;
        return e ? fullName(e) : null;
      };
      return notes.map((n) => {
        const e = c.emps.get(n.employeeId);
        const p = projects.find((x) => x.id === n.projectId);
        const week = isoDate(n.week);
        return {
          id: n.id,
          employeeId: n.employeeId,
          employeeName: e ? fullName(e) : '',
          teamId: n.teamId,
          teamName: c.scope.org.teams.find((t) => t.id === n.teamId)?.name ?? '–',
          week,
          weekNo: isoWeek(week).week,
          weekYear: isoWeek(week).year,
          kind: n.kind as TaskNoteKind,
          kindLabel: TASK_NOTE_LABELS[n.kind as TaskNoteKind],
          taskId: n.taskId,
          taskText: n.taskText,
          projectId: n.projectId,
          projectNumber: p?.number ?? null,
          progressPct: n.progressPct,
          comment: n.comment,
          createdAt: n.createdAt,
          createdByName: byUser(n.createdBy),
          acknowledgedAt: n.acknowledgedAt,
          acknowledgedByName: byUser(n.acknowledgedBy),
          acknowledgeComment: n.acknowledgeComment,
        };
      });
    });
  });

  /** Vermerk zur Kenntnis nehmen (optional mit Bemerkung) */
  app.post('/taskplan/notes/:id/acknowledge', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { comment } = z.object({ comment: z.string().trim().max(1000).optional() }).parse(req.body ?? {});
    return req.auth.db(async (tx) => {
      const c = await loadPlanContext(req, tx);
      const [n] = await tx.select().from(schema.taskPlanNote).where(eq(schema.taskPlanNote.id, id));
      if (!n || !canSeeNote(req, c, n)) throw new HttpError(404, 'not_found', 'Vermerk nicht gefunden.');
      if (n.acknowledgedAt) throw new HttpError(409, 'acknowledged', 'Der Vermerk ist bereits zur Kenntnis genommen.');
      await tx
        .update(schema.taskPlanNote)
        .set({ acknowledgedAt: new Date(), acknowledgedBy: req.auth.userId, acknowledgeComment: comment || null, updatedBy: req.auth.userId, updatedAt: new Date() })
        .where(eq(schema.taskPlanNote.id, id));
      return { ok: true };
    });
  });

  /** Zähler der Seitenleiste: Freigaben an mich und offene Vermerke */
  app.get('/taskplan/counters', async (req) =>
    req.auth.db(async (tx) => {
      let c = await loadPlanContext(req, tx);
      await syncTaskCarryOver(tx, req.auth.tenantId, req.auth.today, c);
      c = await loadPlanContext(req, tx);
      const [submitted, notes] = await inSeries(
        () => tx.select().from(schema.taskPlanItem).where(eq(schema.taskPlanItem.status, 'submitted')),
        () => tx.select().from(schema.taskPlanNote).where(isNull(schema.taskPlanNote.acknowledgedAt)),
      );
      return {
        approvals: submitted.filter((t) => canDecide(req, c, t)).length,
        notes: notes.filter((n) => canSeeNote(req, c, n)).length,
      };
    }),
  );

  /** Aufgaben eines Projekts (Projektreiter „Aufgaben“) */
  app.get('/projects/:id/tasks', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const c = await loadPlanContext(req, tx);
      req.auth.require('project.view', projectTarget(c.scope, id, req.auth.today));
      const [rows, notes] = await inSeries(
        () => tx.select().from(schema.taskPlanItem).where(eq(schema.taskPlanItem.projectId, id)).orderBy(desc(schema.taskPlanItem.week), asc(schema.taskPlanItem.sort)),
        () => tx.select().from(schema.taskPlanNote).where(eq(schema.taskPlanNote.projectId, id)),
      );
      return {
        tasks: await describeTasks(req, tx, c, rows),
        notes: { missed: notes.filter((n) => n.kind === 'missed').length, rejected: notes.filter((n) => n.kind === 'rejected').length },
        canPlan: req.auth.can('taskplan.edit', projectTarget(c.scope, id, req.auth.today)),
      };
    });
  });
}
