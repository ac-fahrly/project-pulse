/**
 * 6.1 Zeiterfassung: Monatsansicht (Soll/Ist/Differenz), Einträge, Stechuhr, Vortag übernehmen,
 * Monatssummen nachtragen, Umbuchen, Export; Monatsfreigabe (einreichen, freigeben, zurückgeben,
 * wiedereröffnen) und Arbeitszeitverstöße.
 */
import { inSeries, schema, syncGeneratedEntries, type Db, type Tx } from '@pulse/db';
import {
  addDays,
  daysOfMonth,
  effectiveActivities,
  findGaps,
  isoDate,
  monthBalance,
  monthEnd,
  monthOvertime,
  monthStart,
  periodAt,
  RULE_LABELS,
  type IsoDate,
  type OvertimeModel,
} from '@pulse/domain';
import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { employeeTarget, loadOrg, loadTeamAssignments } from '../lib/org';
import { loadProjectScope, projectPlacement, projectTarget } from '../lib/projects';
import {
  assertBookable,
  assertMonthsOpen,
  BOOKABLE_STATUSES,
  durationOf,
  editRule,
  employeeAccess,
  findingsFor,
  hhmm,
  monthRange,
  monthRow,
  timeOptions,
  type EmployeeAccess,
  type MonthStatus,
} from '../lib/time';
import { IdParams, zDate, zText } from '../lib/validation';

const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Uhrzeit hh:mm').nullable().default(null);
const zMonth = z.string().regex(/^\d{4}-\d{2}(-01)?$/).transform((v) => isoDate(`${v.slice(0, 7)}-01`));

const EntryBody = z
  .object({
    employeeId: z.uuid().optional(),
    date: zDate,
    projectId: z.uuid(),
    phaseId: z.uuid().nullable().default(null),
    activityId: z.uuid().nullable().default(null),
    startTime: zTime,
    endTime: zTime,
    breakMinutes: z.number().int().min(0).max(600).default(0),
    durationMinutes: z.number().int().min(1).max(1440).nullable().default(null),
    isAdditionalService: z.boolean().default(false),
    remark: zText(500),
  })
  .strict();

async function systemKinds(tx: Tx): Promise<Map<string, string>> {
  const rows = await tx.select({ id: schema.project.id, kind: schema.project.systemKind }).from(schema.project);
  return new Map(rows.filter((r) => r.kind).map((r) => [r.id, r.kind!]));
}

async function entryDtos(tx: Tx, rows: (typeof schema.timeEntry.$inferSelect)[]) {
  const projectIds = [...new Set(rows.map((r) => r.projectId))];
  const phaseIds = [...new Set(rows.map((r) => r.phaseId).filter((x): x is string => !!x))];
  const activityIds = [...new Set(rows.map((r) => r.activityId).filter((x): x is string => !!x))];
  const absenceIds = [...new Set(rows.map((r) => r.absenceId).filter((x): x is string => !!x))];
  const none = ['00000000-0000-0000-0000-000000000000'];
  const [projects, phases, activities, absences] = await inSeries(
    () => tx.select({ id: schema.project.id, number: schema.project.number, name: schema.project.name, systemKind: schema.project.systemKind }).from(schema.project).where(inArray(schema.project.id, projectIds.length ? projectIds : none)),
    () => tx.select({ id: schema.phase.id, code: schema.phase.code, name: schema.phase.name }).from(schema.phase).where(inArray(schema.phase.id, phaseIds.length ? phaseIds : none)),
    () => tx.select({ id: schema.activity.id, name: schema.activity.name }).from(schema.activity).where(inArray(schema.activity.id, activityIds.length ? activityIds : none)),
    () =>
      tx
        .select({ id: schema.absence.id, type: schema.absenceType.name })
        .from(schema.absence)
        .innerJoin(schema.absenceType, eq(schema.absenceType.id, schema.absence.absenceTypeId))
        .where(inArray(schema.absence.id, absenceIds.length ? absenceIds : none)),
  );
  return rows.map((r) => {
    const p = projects.find((x) => x.id === r.projectId);
    const ph = phases.find((x) => x.id === r.phaseId);
    return {
      id: r.id,
      date: r.date,
      projectId: r.projectId,
      projectNumber: p?.number ?? '',
      projectName: p?.name ?? '',
      systemKind: p?.systemKind ?? null,
      phaseId: r.phaseId,
      phaseName: ph ? `${ph.code ? `${ph.code} ` : ''}${ph.name}` : null,
      activityId: r.activityId,
      activityName: activities.find((x) => x.id === r.activityId)?.name ?? null,
      startTime: hhmm(r.startTime),
      endTime: hhmm(r.endTime),
      breakMinutes: r.breakMinutes,
      durationMinutes: r.durationMinutes,
      isAdditionalService: r.isAdditionalService,
      remark: r.source === 'absence' ? (absences.find((a) => a.id === r.absenceId)?.type ?? r.remark) : r.remark,
      source: r.source,
      absenceId: r.absenceId,
    };
  });
}

/** Monatsansicht: Soll/Ist je Tag, Einträge, Prüfungen, Lücken, Überstunden, Status und Rechte. */
async function monthView(req: FastifyRequest, tx: Tx, a: EmployeeAccess, month: IsoDate) {
  const { from, to } = monthRange(month);
  await syncGeneratedEntries(tx, req.auth.tenantId, a.emp.id, from);
  const opts = await timeOptions(tx);
  const row = await monthRow(tx, a.emp.id, from);
  const status = (row?.status ?? 'open') as MonthStatus;
  const [entries, periods, cats, kinds, events] = await inSeries(
    () =>
      tx
        .select()
        .from(schema.timeEntry)
        .where(and(eq(schema.timeEntry.employeeId, a.emp.id), gte(schema.timeEntry.date, from), lte(schema.timeEntry.date, to)))
        .orderBy(asc(schema.timeEntry.date), asc(schema.timeEntry.startTime), asc(schema.timeEntry.createdAt)),
    () => tx.select().from(schema.employmentPeriod).where(eq(schema.employmentPeriod.employeeId, a.emp.id)),
    () => tx.select().from(schema.employeeCategory),
    () => systemKinds(tx),
    () =>
      row
        ? tx.select().from(schema.timesheetEvent).where(eq(schema.timesheetEvent.timesheetMonthId, row.id)).orderBy(asc(schema.timesheetEvent.createdAt))
        : Promise.resolve([]),
  );
  const schedule = periods.map((p) => ({
    validFrom: isoDate(p.validFrom),
    validTo: p.validTo ? isoDate(p.validTo) : null,
    weekMinutes: [p.minutesMon, p.minutesTue, p.minutesWed, p.minutesThu, p.minutesFri, p.minutesSat, p.minutesSun] as [number, number, number, number, number, number, number],
    isFreelancer: cats.find((c) => c.id === p.categoryId)?.isFreelancer ?? false,
  }));
  const days = daysOfMonth(from);
  const balance = monthBalance(
    days,
    schedule,
    entries.map((e) => ({ date: isoDate(e.date), minutes: e.durationMinutes, countsAsIst: kinds.get(e.projectId) !== 'overtime_compensation' })),
  );
  const holidays = entries.filter((e) => e.source === 'holiday');
  const current = periodAt(periods.map((p) => ({ ...p, validFrom: isoDate(p.validFrom), validTo: p.validTo ? isoDate(p.validTo) : null })), to) ?? periods.at(-1);
  const isFreelancer = cats.find((c) => c.id === current?.categoryId)?.isFreelancer ?? false;
  const totals = {
    soll: balance.reduce((s, b) => s + b.soll, 0),
    ist: balance.reduce((s, b) => s + b.ist, 0),
  };
  // laufender Monat: Vergleich bis heute; Überstunden erst für abgelaufene Monate (Abschluss 10.1)
  const upTo = balance.filter((b) => b.date <= req.auth.today);
  const toDate = { soll: upTo.reduce((s, b) => s + b.soll, 0), ist: upTo.reduce((s, b) => s + b.ist, 0) };
  const monthComplete = to < req.auth.today;
  const { findings } = await findingsFor(tx, req.auth.tenantId, a.emp.id, from, to);
  const rule = editRule(req, a, status, opts.ownEntryEditDays);
  const canApprove = !a.own && req.auth.can('timesheet.approve', a.target);
  const gapsUntil = to < req.auth.today ? to : addDays(req.auth.today, -1);
  return {
    employee: { id: a.emp.id, shortcode: a.emp.shortcode, name: `${a.emp.firstName} ${a.emp.lastName}`, isFreelancer },
    month: from,
    status,
    statusComment: row?.comment ?? null,
    snapshot: row?.checkSnapshot ?? null,
    days: balance.map((b) => ({ ...b, holiday: holidays.find((h) => h.date === b.date)?.remark ?? null, weekday: new Date(`${b.date}T00:00:00Z`).getUTCDay() })),
    entries: (await entryDtos(tx, entries)).map((e) => ({
      ...e,
      editable: e.source === 'manual' || e.source === 'monthly_total' ? editable(rule, isoDate(e.date)) : false,
    })),
    findings: findings.map((f) => ({ ...f, ruleLabel: RULE_LABELS[f.rule] })),
    gaps: isFreelancer ? { missing: [], short: [] } : findGaps(balance, gapsUntil),
    totals: {
      ...totals,
      diff: totals.ist - totals.soll,
      sollToDate: toDate.soll,
      istToDate: toDate.ist,
      diffToDate: toDate.ist - toDate.soll,
      monthComplete,
      overtime: current && monthComplete
        ? monthOvertime(totals.soll, totals.ist, {
            overtimeModel: current.overtimeModel as OvertimeModel,
            overtimeInclusiveValue: current.overtimeInclusiveValue,
            overtimeCapMinutes: current.overtimeCapMinutes,
          })
        : null,
    },
    events: events.map((e) => ({ action: e.action, reason: e.reason, at: e.createdAt })),
    access: {
      editableFrom: rule.canCorrect ? null : rule.editableFrom,
      canCorrect: rule.canCorrect,
      canEditOwn: a.own && ['open', 'returned', 'reopened'].includes(status),
      canSubmit: (a.own || req.auth.can('time.correct', a.target)) && ['open', 'returned', 'reopened'].includes(status),
      canApprove: canApprove && status === 'submitted',
      canReopen: canApprove && status === 'approved',
      own: a.own,
    },
  };
}

function editable(rule: ReturnType<typeof editRule>, date: IsoDate): boolean {
  try {
    rule.check(date);
    return true;
  } catch {
    return false;
  }
}

async function ensureMonthRow(tx: Tx, tenantId: string, employeeId: string, month: IsoDate) {
  const existing = await monthRow(tx, employeeId, month);
  if (existing) return existing;
  const [row] = await tx.insert(schema.timesheetMonth).values({ tenantId, employeeId, month: monthStart(month) }).returning();
  return row!;
}

async function guardEntry(req: FastifyRequest, tx: Tx, a: EmployeeAccess, date: IsoDate) {
  const opts = await timeOptions(tx);
  const row = await monthRow(tx, a.emp.id, date);
  editRule(req, a, (row?.status ?? 'open') as MonthStatus, opts.ownEntryEditDays).check(date);
}

/** Speichern mit Prüfung: Verstöße mit Stufe „Speichern verhindern“ blockieren, sonst Hinweise zurück. */
async function saveWithChecks(
  req: FastifyRequest,
  tx: Tx,
  a: EmployeeAccess,
  date: IsoDate,
  values: typeof schema.timeEntry.$inferInsert,
  replaceId: string | null,
) {
  const dayRows = (await tx.select().from(schema.timeEntry).where(and(eq(schema.timeEntry.employeeId, a.emp.id), eq(schema.timeEntry.date, date), eq(schema.timeEntry.source, 'manual'))))
    .filter((r) => r.id !== replaceId);
  const preview = [...dayRows, { ...values, id: 'neu' } as unknown as typeof schema.timeEntry.$inferSelect];
  const { findings, blocking } = await findingsFor(tx, req.auth.tenantId, a.emp.id, date, addDays(date, 1), {
    date,
    rows: preview.map((r) => ({ date: r.date, startTime: r.startTime ?? null, endTime: r.endTime ?? null, breakMinutes: r.breakMinutes ?? 0, durationMinutes: r.durationMinutes })),
  });
  if (blocking.length > 0) {
    throw Object.assign(new HttpError(409, 'blocked_by_check', blocking.map((f) => f.message).join(' ')), { findings: blocking });
  }
  let id = replaceId;
  if (replaceId) await tx.update(schema.timeEntry).set(values).where(eq(schema.timeEntry.id, replaceId));
  else [{ id }] = (await tx.insert(schema.timeEntry).values(values).returning({ id: schema.timeEntry.id })) as [{ id: string }];
  return { id, findings: findings.filter((f) => f.date === date || f.date === addDays(date, 1)) };
}

async function orgUnitOf(tx: Tx, employeeId: string, date: IsoDate): Promise<string | null> {
  const [org, assignments] = await inSeries(() => loadOrg(tx), () => loadTeamAssignments(tx));
  const t = employeeTarget(org, { id: employeeId, userId: null }, assignments.get(employeeId), date);
  return t.orgUnitIds?.[0] ?? null;
}

async function entryValues(req: FastifyRequest, tx: Tx, a: EmployeeAccess, body: z.infer<typeof EntryBody>) {
  const date = isoDate(body.date);
  const remark = body.remark ?? null;
  const p = await assertBookable(tx, { projectId: body.projectId, phaseId: body.phaseId, activityId: body.activityId, remark });
  if (body.activityId) {
    const acts = await projectActivities(tx, p.id, date);
    if (!acts.some((x) => x.id === body.activityId)) throw new HttpError(400, 'validation', 'Die Tätigkeit ist für dieses Projekt nicht vorgesehen (2.4).');
  }
  const duration = durationOf({ startTime: body.startTime, endTime: body.endTime, breakMinutes: body.breakMinutes, durationMinutes: body.durationMinutes });
  return {
    tenantId: req.auth.tenantId,
    employeeId: a.emp.id,
    date,
    orgUnitId: await orgUnitOf(tx, a.emp.id, date),
    projectId: body.projectId,
    phaseId: body.phaseId,
    activityId: body.activityId,
    startTime: body.startTime,
    endTime: body.endTime,
    breakMinutes: body.startTime ? body.breakMinutes : 0,
    durationMinutes: duration,
    isAdditionalService: body.isAdditionalService,
    remark,
    source: 'manual' as const,
  };
}

/** 2.4 Tätigkeiten eines Projekts: global → OE-Kette → Projekt. */
async function projectActivities(tx: Tx, projectId: string, date: IsoDate) {
  const scope = await loadProjectScope(tx);
  const place = projectPlacement(scope, projectId, date);
  const rows = await tx.select().from(schema.activity);
  const chain = [...place.orgUnitPath].reverse();
  return effectiveActivities([
    rows.filter((r) => r.orgUnitId === null && r.projectId === null),
    ...chain.map((ou) => rows.filter((r) => r.orgUnitId === ou)),
    rows.filter((r) => r.projectId === projectId),
  ]);
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const hours = (m: number) => (m / 60).toFixed(2).replace('.', ',');

export async function timeRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  app.get('/time/month', async (req) => {
    const q = z.object({ employeeId: z.uuid().optional(), month: zMonth }).parse(req.query);
    return req.auth.db(async (tx) => monthView(req, tx, await employeeAccess(req, tx, q.employeeId), q.month));
  });

  /** Mitarbeiter, deren Zeiten der Nutzer sehen darf (Auswahl für Teamleiter/GF). */
  app.get('/time/employees', async (req) =>
    req.auth.db(async (tx) => {
      const [emps, org, assignments] = await inSeries(() => tx.select().from(schema.employee).orderBy(asc(schema.employee.lastName)), () => loadOrg(tx), () => loadTeamAssignments(tx));
      return emps
        .filter((e) => e.userId === req.auth.userId || req.auth.can('time.view', employeeTarget(org, e, assignments.get(e.id), req.auth.today)))
        .map((e) => ({ id: e.id, shortcode: e.shortcode, name: `${e.firstName} ${e.lastName}`, own: e.userId === req.auth.userId }));
    }),
  );

  /** Buchbare Projekte mit Phasen, Tätigkeiten und – wenn berechtigt – Plan-/Ist-Stunden je Phase (6.1). */
  app.get('/time/projects', async (req) => {
    const q = z.object({ date: zDate.optional() }).parse(req.query);
    const date = q.date ? isoDate(q.date) : req.auth.today;
    return req.auth.db(async (tx) => {
      const [projects, phases, favorites, scope, actRows] = await inSeries(
        () => tx.select().from(schema.project).where(inArray(schema.project.status, BOOKABLE_STATUSES)).orderBy(asc(schema.project.number)),
        () => tx.select().from(schema.phase).orderBy(asc(schema.phase.sort)),
        () => tx.select().from(schema.personalProjectFilter).where(eq(schema.personalProjectFilter.userId, req.auth.userId)),
        () => loadProjectScope(tx),
        () => tx.select().from(schema.activity),
      );
      const bookable = projects.filter((p) => p.systemKind !== null || p.timeBookingRule !== 'locked');
      const visibleIds = bookable.filter((p) => req.auth.can('project.view', projectTarget(scope, p.id, date))).map((p) => p.id);
      const ist = visibleIds.length
        ? await tx
            .select({ phaseId: schema.timeEntry.phaseId, minutes: schema.timeEntry.durationMinutes })
            .from(schema.timeEntry)
            .where(inArray(schema.timeEntry.projectId, visibleIds))
        : [];
      const parents = new Set(phases.map((p) => p.parentId).filter(Boolean));
      return bookable
        .map((p) => {
          const place = projectPlacement(scope, p.id, date);
          const chain = [...place.orgUnitPath].reverse();
          const canSee = visibleIds.includes(p.id);
          return {
            id: p.id,
            number: p.number,
            name: p.name,
            systemKind: p.systemKind,
            favorite: favorites.some((f) => f.projectId === p.id),
            rule: p.timeBookingRule,
            remarkRequired: p.remarkRequired,
            phases: phases
              .filter((ph) => ph.projectId === p.id && !parents.has(ph.id) && (ph.activeMode === 'all' || ph.activeMode === 'time_only'))
              .map((ph) => ({
                id: ph.id,
                name: `${ph.code ? `${ph.code} ` : ''}${ph.name}`,
                planMinutes: canSee && ph.inPlanning && ph.planMinutes > 0 ? ph.planMinutes : null,
                istMinutes: canSee ? ist.filter((x) => x.phaseId === ph.id).reduce((s, x) => s + x.minutes, 0) : null,
              })),
            activities: effectiveActivities([
              actRows.filter((r) => r.orgUnitId === null && r.projectId === null),
              ...chain.map((ou) => actRows.filter((r) => r.orgUnitId === ou)),
              actRows.filter((r) => r.projectId === p.id),
            ]),
          };
        })
        .sort((a, b) => Number(b.favorite) - Number(a.favorite) || Number(a.systemKind !== null) - Number(b.systemKind !== null) || b.number.localeCompare(a.number, 'de', { numeric: true }));
    });
  });

  app.post('/time/entries', async (req) => {
    const body = EntryBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await employeeAccess(req, tx, body.employeeId);
      await guardEntry(req, tx, a, isoDate(body.date));
      const values = await entryValues(req, tx, a, body);
      await ensureMonthRow(tx, req.auth.tenantId, a.emp.id, values.date);
      return saveWithChecks(req, tx, a, values.date, values, null);
    });
  });

  app.put('/time/entries/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = EntryBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const [existing] = await tx.select().from(schema.timeEntry).where(eq(schema.timeEntry.id, id));
      if (!existing) throw new HttpError(404, 'not_found', 'Eintrag nicht gefunden.');
      if (existing.source !== 'manual') throw new HttpError(409, 'generated', 'Feiertage, Abwesenheiten und Monatssummen werden nicht hier geändert (6.2).');
      const a = await employeeAccess(req, tx, existing.employeeId);
      await guardEntry(req, tx, a, isoDate(existing.date));
      await guardEntry(req, tx, a, isoDate(body.date));
      const values = await entryValues(req, tx, a, body);
      return saveWithChecks(req, tx, a, values.date, values, id);
    });
  });

  app.delete('/time/entries/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const [existing] = await tx.select().from(schema.timeEntry).where(eq(schema.timeEntry.id, id));
      if (!existing) throw new HttpError(404, 'not_found', 'Eintrag nicht gefunden.');
      if (existing.source === 'holiday' || existing.source === 'absence') throw new HttpError(409, 'generated', 'Feiertage und Abwesenheiten bucht das Programm; ändern über „Abwesenheiten“ (6.2).');
      const a = await employeeAccess(req, tx, existing.employeeId);
      if (existing.source === 'monthly_total') {
        if (!req.auth.can('time.correct', a.target)) throw new HttpError(403, 'forbidden', 'Monatssummen korrigiert der Teamleiter.');
        await assertMonthsOpen(tx, a.emp.id, [isoDate(existing.date)]);
      } else await guardEntry(req, tx, a, isoDate(existing.date));
      await tx.delete(schema.timeEntry).where(eq(schema.timeEntry.id, id));
      return { ok: true };
    });
  });

  /** Einträge vom letzten erfassten Arbeitstag übernehmen (6.1 Komfort). */
  app.post('/time/copy-previous', async (req) => {
    const body = z.object({ employeeId: z.uuid().optional(), date: zDate }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await employeeAccess(req, tx, body.employeeId);
      const date = isoDate(body.date);
      await guardEntry(req, tx, a, date);
      const recent = await tx
        .select()
        .from(schema.timeEntry)
        .where(and(eq(schema.timeEntry.employeeId, a.emp.id), eq(schema.timeEntry.source, 'manual'), gte(schema.timeEntry.date, addDays(date, -14)), lte(schema.timeEntry.date, addDays(date, -1))))
        .orderBy(desc(schema.timeEntry.date));
      const last = recent[0]?.date;
      if (!last) throw new HttpError(404, 'not_found', 'In den letzten 14 Tagen gibt es keine Einträge zum Übernehmen.');
      const source = recent.filter((r) => r.date === last);
      await ensureMonthRow(tx, req.auth.tenantId, a.emp.id, date);
      const results = [];
      for (const r of source) {
        const { id: _id, createdAt: _c, createdBy: _cb, updatedAt: _u, updatedBy: _ub, ...rest } = r;
        await assertBookable(tx, { projectId: r.projectId, phaseId: r.phaseId, activityId: r.activityId, remark: r.remark });
        results.push(await saveWithChecks(req, tx, a, date, { ...rest, date, orgUnitId: await orgUnitOf(tx, a.emp.id, date) }, null));
      }
      return { copiedFrom: last, count: results.length, findings: results.flatMap((r) => r.findings) };
    });
  });

  /** Stechuhr (6.1 mobile Erfassung) */
  app.get('/time/clock', async (req) =>
    req.auth.db(async (tx) => {
      const a = await employeeAccess(req, tx, undefined);
      const [c] = await tx.select().from(schema.timeClock).where(eq(schema.timeClock.employeeId, a.emp.id));
      return { running: c ?? null };
    }),
  );

  app.post('/time/clock/start', async (req) => {
    const body = z.object({ projectId: z.uuid(), phaseId: z.uuid().nullable().default(null), activityId: z.uuid().nullable().default(null), remark: zText(500) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await employeeAccess(req, tx, undefined);
      await assertBookable(tx, { ...body, remark: body.remark ?? 'Stechuhr' });
      await tx.delete(schema.timeClock).where(eq(schema.timeClock.employeeId, a.emp.id));
      await tx.insert(schema.timeClock).values({ tenantId: req.auth.tenantId, employeeId: a.emp.id, startedAt: new Date(), ...body, remark: body.remark ?? null });
      return { ok: true };
    });
  });

  app.post('/time/clock/stop', async (req) =>
    req.auth.db(async (tx) => {
      const a = await employeeAccess(req, tx, undefined);
      const [c] = await tx.select().from(schema.timeClock).where(eq(schema.timeClock.employeeId, a.emp.id));
      if (!c) throw new HttpError(409, 'not_running', 'Die Stechuhr läuft nicht.');
      const fmt = (d: Date) => {
        const parts = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
        const get = (t: string) => parts.find((p) => p.type === t)!.value;
        return { date: isoDate(`${get('year')}-${get('month')}-${get('day')}`), time: `${get('hour')}:${get('minute')}` };
      };
      const start = fmt(c.startedAt);
      const now = fmt(new Date());
      const end = now.date === start.date ? now.time : '23:59';
      await tx.delete(schema.timeClock).where(eq(schema.timeClock.employeeId, a.emp.id));
      if (end <= start.time) return { ok: true, discarded: true };
      await guardEntry(req, tx, a, start.date);
      const values = await entryValues(req, tx, a, EntryBody.parse({ date: start.date, projectId: c.projectId, phaseId: c.phaseId, activityId: c.activityId, startTime: start.time, endTime: end, remark: c.remark ?? undefined }));
      await ensureMonthRow(tx, req.auth.tenantId, a.emp.id, start.date);
      return saveWithChecks(req, tx, a, start.date, values, null);
    }),
  );

  /** Projektstunden als Monatssumme nachtragen (6.1, z. B. bei der Einführung) – Teamleiter/GF. */
  app.post('/time/monthly-total', async (req) => {
    const body = z
      .object({ employeeId: z.uuid(), month: zMonth, projectId: z.uuid(), phaseId: z.uuid().nullable().default(null), minutes: z.number().int().min(1).max(744 * 60), remark: zText(500) })
      .strict()
      .parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await employeeAccess(req, tx, body.employeeId);
      req.auth.require('time.correct', a.target);
      await assertMonthsOpen(tx, a.emp.id, [body.month]);
      await assertBookable(tx, { projectId: body.projectId, phaseId: body.phaseId, activityId: null, remark: body.remark ?? 'Monatssumme' });
      await ensureMonthRow(tx, req.auth.tenantId, a.emp.id, body.month);
      const date = monthEnd(body.month);
      const [row] = await tx
        .insert(schema.timeEntry)
        .values({
          tenantId: req.auth.tenantId,
          employeeId: a.emp.id,
          date,
          orgUnitId: await orgUnitOf(tx, a.emp.id, date),
          projectId: body.projectId,
          phaseId: body.phaseId,
          durationMinutes: body.minutes,
          source: 'monthly_total',
          remark: body.remark ?? 'Monatssumme nachgetragen',
        })
        .returning({ id: schema.timeEntry.id });
      return row;
    });
  });

  /** Umbuchen vieler Einträge (6.1) – Teamleiter/GF. */
  app.post('/time/rebook', async (req) => {
    const body = z
      .object({
        entryIds: z.array(z.uuid()).min(1).max(1000),
        projectId: z.uuid().optional(),
        phaseId: z.uuid().nullable().optional(),
        activityId: z.uuid().nullable().optional(),
        employeeId: z.uuid().optional(),
        date: zDate.optional(),
      })
      .strict()
      .parse(req.body);
    return req.auth.db(async (tx) => {
      const rows = await tx.select().from(schema.timeEntry).where(inArray(schema.timeEntry.id, body.entryIds));
      if (rows.length !== body.entryIds.length) throw new HttpError(404, 'not_found', 'Einträge nicht gefunden.');
      for (const r of rows) {
        if (r.source === 'holiday' || r.source === 'absence') throw new HttpError(409, 'generated', 'Feiertage und Abwesenheiten werden nicht umgebucht.');
        const from = await employeeAccess(req, tx, r.employeeId);
        req.auth.require('time.correct', from.target);
        await assertMonthsOpen(tx, r.employeeId, [isoDate(r.date)]);
        const targetEmp = body.employeeId ? await employeeAccess(req, tx, body.employeeId) : from;
        req.auth.require('time.correct', targetEmp.target);
        const date = body.date ? isoDate(body.date) : isoDate(r.date);
        await assertMonthsOpen(tx, targetEmp.emp.id, [date]);
        const projectId = body.projectId ?? r.projectId;
        const phaseId = body.phaseId !== undefined ? body.phaseId : body.projectId ? null : r.phaseId;
        const activityId = body.activityId !== undefined ? body.activityId : r.activityId;
        await assertBookable(tx, { projectId, phaseId, activityId, remark: r.remark });
        await ensureMonthRow(tx, req.auth.tenantId, targetEmp.emp.id, date);
        await tx
          .update(schema.timeEntry)
          .set({ employeeId: targetEmp.emp.id, date, projectId, phaseId, activityId, orgUnitId: await orgUnitOf(tx, targetEmp.emp.id, date) })
          .where(eq(schema.timeEntry.id, r.id));
      }
      return { ok: true, count: rows.length };
    });
  });

  /** Export nach Excel (CSV mit Semikolon und BOM). */
  app.get('/time/export.csv', async (req, reply) => {
    const q = z.object({ employeeId: z.uuid().optional(), month: zMonth }).parse(req.query);
    const csv = await req.auth.db(async (tx) => {
      const a = await employeeAccess(req, tx, q.employeeId);
      const { from, to } = monthRange(q.month);
      const rows = await tx
        .select()
        .from(schema.timeEntry)
        .where(and(eq(schema.timeEntry.employeeId, a.emp.id), gte(schema.timeEntry.date, from), lte(schema.timeEntry.date, to)))
        .orderBy(asc(schema.timeEntry.date), asc(schema.timeEntry.startTime));
      const dtos = await entryDtos(tx, rows);
      const head = ['Datum', 'Mitarbeiter', 'Projekt', 'Projektname', 'Phase', 'Tätigkeit', 'Beginn', 'Ende', 'Pause (min)', 'Stunden', 'Zusatzleistung', 'Bemerkung', 'Art'];
      const lines = dtos.map((e) =>
        [e.date, a.emp.shortcode, e.projectNumber, e.projectName, e.phaseName, e.activityName, e.startTime, e.endTime, e.breakMinutes, hours(e.durationMinutes), e.isAdditionalService ? 'ja' : '', e.remark, e.source].map(csvCell).join(';'),
      );
      return `\uFEFF${[head.join(';'), ...lines].join('\r\n')}`;
    });
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="zeiten-${q.month.slice(0, 7)}.csv"`);
    return csv;
  });

  /* Monatsfreigabe ------------------------------------------------------------------------------- */

  app.post('/time/months/submit', async (req) => {
    const body = z.object({ employeeId: z.uuid().optional(), month: zMonth, acknowledge: z.boolean().default(false) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await employeeAccess(req, tx, body.employeeId);
      if (!a.own) req.auth.require('time.correct', a.target);
      const view = await monthView(req, tx, a, body.month);
      if (!['open', 'returned', 'reopened'].includes(view.status)) throw new HttpError(409, 'conflict', 'Der Monat ist bereits eingereicht oder freigegeben.');
      const opts = await timeOptions(tx);
      const blocking = view.findings.filter((f) => f.severity === 'violation' && (f.rule.startsWith('break') ? opts.levels.breaks : opts.levels.workTime) === 'block');
      if (blocking.length > 0) throw Object.assign(new HttpError(409, 'blocked_by_check', 'Offene Verstöße mit Stufe „Speichern verhindern“ müssen erst behoben werden.'), { findings: blocking });
      const hasHints = view.gaps.missing.length + view.gaps.short.length + view.findings.filter((f) => f.severity !== 'notice').length > 0;
      if (hasHints && !body.acknowledge) {
        // Entscheidung Phase 4: Hinweis mit Bestätigung
        return { needsConfirmation: true, gaps: view.gaps, findings: view.findings };
      }
      const row = await ensureMonthRow(tx, req.auth.tenantId, a.emp.id, body.month);
      await tx
        .update(schema.timesheetMonth)
        .set({ status: 'submitted', submittedAt: new Date(), comment: null, checkSnapshot: { gaps: view.gaps, findings: view.findings, totals: view.totals } })
        .where(eq(schema.timesheetMonth.id, row.id));
      await tx.insert(schema.timesheetEvent).values({ tenantId: req.auth.tenantId, timesheetMonthId: row.id, action: 'submit' });
      return { ok: true };
    });
  });

  const decide = (action: 'approve' | 'return' | 'reopen') =>
    async function (req: FastifyRequest) {
      const body = z.object({ employeeId: z.uuid(), month: zMonth, reason: zText(1000) }).strict().parse(req.body);
      return req.auth.db(
        async (tx) => {
          const a = await employeeAccess(req, tx, body.employeeId);
          if (a.own) throw new HttpError(403, 'forbidden', 'Den eigenen Stundenzettel gibt eine andere Person frei.');
          req.auth.require('timesheet.approve', a.target);
          const row = await monthRow(tx, a.emp.id, body.month);
          const expected = action === 'reopen' ? 'approved' : 'submitted';
          if (row?.status !== expected) throw new HttpError(409, 'conflict', action === 'reopen' ? 'Nur freigegebene Monate lassen sich wiedereröffnen.' : 'Der Monat ist nicht eingereicht.');
          if ((action === 'return' || action === 'reopen') && !body.reason) {
            throw new HttpError(400, 'validation', action === 'return' ? 'Bitte einen Kommentar zur Rückgabe angeben.' : 'Wiedereröffnen nur mit Begründung (6.1).');
          }
          const status = action === 'approve' ? 'approved' : action === 'return' ? 'returned' : 'reopened';
          if (action === 'approve') await syncGeneratedEntries(tx, req.auth.tenantId, a.emp.id, body.month);
          await tx
            .update(schema.timesheetMonth)
            .set({ status, decidedAt: new Date(), decidedBy: req.auth.userId, comment: body.reason ?? null })
            .where(eq(schema.timesheetMonth.id, row.id));
          await tx.insert(schema.timesheetEvent).values({ tenantId: req.auth.tenantId, timesheetMonthId: row.id, action, reason: body.reason ?? null });
          return { ok: true };
        },
        action === 'reopen' ? `Monat wiedereröffnet: ${body.reason}` : undefined,
      );
    };
  app.post('/time/months/approve', decide('approve'));
  app.post('/time/months/return', decide('return'));
  app.post('/time/months/reopen', decide('reopen'));

  /** Offene Freigaben im Geltungsbereich: Stundenzettel und Urlaubsanträge (Zähler der Seitenleiste). */
  app.get('/approvals', async (req) =>
    req.auth.db(async (tx) => {
      const [months, requests, emps, org, assignments, types] = await inSeries(
        () => tx.select().from(schema.timesheetMonth).where(eq(schema.timesheetMonth.status, 'submitted')).orderBy(asc(schema.timesheetMonth.month)),
        () => tx.select().from(schema.absence).where(eq(schema.absence.status, 'requested')).orderBy(asc(schema.absence.dateFrom)),
        () => tx.select().from(schema.employee),
        () => loadOrg(tx),
        () => loadTeamAssignments(tx),
        () => tx.select().from(schema.absenceType),
      );
      const info = (id: string) => {
        const e = emps.find((x) => x.id === id)!;
        return { e, target: employeeTarget(org, e, assignments.get(id), req.auth.today), name: `${e.shortcode} – ${e.firstName} ${e.lastName}` };
      };
      return {
        timesheets: months
          .map((m) => ({ m, ...info(m.employeeId) }))
          .filter((x) => x.e.userId !== req.auth.userId && req.auth.can('timesheet.approve', x.target))
          .map((x) => {
            const snap = x.m.checkSnapshot as { gaps?: { missing: string[]; short: string[] }; findings?: unknown[]; totals?: { soll: number; ist: number } } | null;
            return {
              employeeId: x.e.id,
              employee: x.name,
              month: x.m.month,
              submittedAt: x.m.submittedAt,
              gaps: (snap?.gaps?.missing.length ?? 0) + (snap?.gaps?.short.length ?? 0),
              findings: snap?.findings?.length ?? 0,
              totals: snap?.totals ?? null,
            };
          }),
        absences: requests
          .map((r) => ({ r, ...info(r.employeeId) }))
          .filter((x) => (x.e.userId !== req.auth.userId && req.auth.can('absence.approve', x.target)) || (x.e.userId === req.auth.userId && req.auth.can('absence.self_approve', x.target)))
          .map((x) => ({
            id: x.r.id,
            employeeId: x.e.id,
            employee: x.name,
            type: types.find((t) => t.id === x.r.absenceTypeId)?.name,
            dateFrom: x.r.dateFrom,
            dateTo: x.r.dateTo,
            halfDayStart: x.r.halfDayStart,
            halfDayEnd: x.r.halfDayEnd,
            comment: x.r.comment,
          })),
      };
    }),
  );

  /** 6.1 Arbeitszeitverstöße je Mitarbeiter und Monat; Export als prüffähige Dokumentation. */
  app.get('/time/violations', async (req, reply) => {
    const q = z.object({ month: zMonth, format: z.enum(['json', 'csv']).default('json') }).parse(req.query);
    const rows = await req.auth.db(async (tx) => {
      const [emps, org, assignments] = await inSeries(() => tx.select().from(schema.employee).orderBy(asc(schema.employee.lastName)), () => loadOrg(tx), () => loadTeamAssignments(tx));
      const out: { employeeId: string; employee: string; team: string | null; date: string; rule: string; ruleLabel: string; severity: string; message: string }[] = [];
      const { from, to } = monthRange(q.month);
      for (const e of emps) {
        const target = employeeTarget(org, e, assignments.get(e.id), req.auth.today);
        if (e.userId !== req.auth.userId && !req.auth.can('time.view', target)) continue;
        const { findings } = await findingsFor(tx, req.auth.tenantId, e.id, from, to);
        const team = org.teams.find((t) => t.id === target.teamId)?.name ?? null;
        for (const f of findings) out.push({ employeeId: e.id, employee: `${e.shortcode} – ${e.firstName} ${e.lastName}`, team, date: f.date, rule: f.rule, ruleLabel: RULE_LABELS[f.rule], severity: f.severity, message: f.message });
      }
      return out;
    });
    if (q.format === 'json') return rows;
    const sev = { notice: 'Hinweis', warning: 'Warnung', violation: 'Verstoß' } as Record<string, string>;
    const head = ['Mitarbeiter', 'Team', 'Datum', 'Prüfung', 'Stufe', 'Beschreibung'];
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="arbeitszeitverstoesse-${q.month.slice(0, 7)}.csv"`);
    return `\uFEFF${[head.join(';'), ...rows.map((r) => [r.employee, r.team, r.date, r.ruleLabel, sev[r.severity], r.message].map(csvCell).join(';'))].join('\r\n')}`;
  });

  app.get('/counters', async (req) =>
    req.auth.db(async (tx) => {
      const [months, requests, emps, org, assignments] = await inSeries(
        () => tx.select({ employeeId: schema.timesheetMonth.employeeId }).from(schema.timesheetMonth).where(eq(schema.timesheetMonth.status, 'submitted')),
        () => tx.select({ employeeId: schema.absence.employeeId }).from(schema.absence).where(eq(schema.absence.status, 'requested')),
        () => tx.select().from(schema.employee),
        () => loadOrg(tx),
        () => loadTeamAssignments(tx),
      );
      const target = (id: string) => {
        const e = emps.find((x) => x.id === id)!;
        return { e, t: employeeTarget(org, e, assignments.get(id), req.auth.today) };
      };
      const ts = months.filter((m) => {
        const { e, t } = target(m.employeeId);
        return e.userId !== req.auth.userId && req.auth.can('timesheet.approve', t);
      }).length;
      const ab = requests.filter((r) => {
        const { e, t } = target(r.employeeId);
        return e.userId !== req.auth.userId ? req.auth.can('absence.approve', t) : req.auth.can('absence.self_approve', t);
      }).length;
      // 6.4 eingereichte Reisekosten im Geltungsbereich (nie die eigenen)
      const travel = (await tx.select({ employeeId: schema.travelReport.employeeId }).from(schema.travelReport).where(eq(schema.travelReport.status, 'submitted'))).filter((r) => {
        const { e, t } = target(r.employeeId);
        return e.userId !== req.auth.userId && req.auth.can('travel.approve', t);
      }).length;
      return { freigaben: ts + ab + travel };
    }),
  );

}
