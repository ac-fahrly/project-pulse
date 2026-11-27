/**
 * Kap. 10 Periodenabschluss (Phase 8 / Punkt 7a): Monatsabschluss mit Festschreiben der Überstunden (10.1) – einzeln oder
 * als Sammelabschluss, Voraussetzung freigegebener Stundenzettel, fehlende Freigaben je Team, erneuter Abschluss nach
 * Korrekturen –, Überstundenkonto mit manuellen Buchungen (Startsaldo, Auszahlung, Korrektur) und Schnellcheck des
 * Quartalszyklus (10.2). Die Prüfung des Lohnjournals entfällt bis zum Lohnjournal-Import (Entscheidung 26.11.2026).
 * Rechte: Abschlüsse und Kontobuchungen mit „Abschlüsse durchführen“; das eigene Konto sieht jeder, fremde mit „Zeiten sehen“.
 */
import { inSeries, schema, syncGeneratedEntries, type Db, type Tx } from '@pulse/db';
import {
  adjustmentMinutes,
  carryExpiryDate,
  FISCAL_CHECK_LABELS,
  settlementErrors,
  type FiscalYearCheck,
  AFTER_COMMISSION,
  canClose,
  CLOSE_STATE_LABELS,
  closeState,
  daysOfMonth,
  isoDate,
  monthBalance,
  monthOvertime,
  monthStart,
  nextQuarterMonths,
  OVERTIME_ADJUSTMENT_KINDS,
  OVERTIME_ADJUSTMENT_LABELS,
  overtimeLedger,
  periodAt,
  plannedBookingExpired,
  type CloseState,
  type IsoDate,
  type OvertimeAdjustmentKind,
  type OvertimeModel,
  type ProjectStatus,
  versionAt,
} from '@pulse/domain';
import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { employeeTarget, loadOrg, loadTeamAssignments, teamAt } from '../lib/org';
import { loadProjectScope, projectPlacement, projectTarget } from '../lib/projects';
import { loadForecasts } from '../lib/targets';
import { monthRange } from '../lib/time';
import { IdParams, zDate } from '../lib/validation';
import { vacationFigures } from './absences';

type Figures = { sollMinutes: number; istMinutes: number; rawMinutes: number; inclusiveMinutes: number; creditedMinutes: number };
interface StatusRow {
  employeeId: string;
  name: string;
  shortcode: string;
  teamId: string | null;
  teamName: string;
  timesheetStatus: string;
  current: Figures | null;
  closed: { sollMinutes: number; istMinutes: number; creditedMinutes: number; closedAt: Date } | null;
  state: CloseState;
  stateLabel: string;
  canClose: boolean;
}

/** Soll/Ist und Überstunden eines Mitarbeiters im Monat (wie die Monatsansicht der Zeiterfassung, 6.1/2.1.2). */
export async function monthFigures(tx: Tx, tenantId: string, employeeId: string, month: IsoDate): Promise<{ employed: boolean; freelancer: boolean; figures: Figures | null }> {
  const { from, to } = monthRange(month);
  const [periods, cats] = await inSeries(
    () => tx.select().from(schema.employmentPeriod).where(eq(schema.employmentPeriod.employeeId, employeeId)),
    () => tx.select().from(schema.employeeCategory),
  );
  const employed = periods.some((p) => isoDate(p.validFrom) <= to && (!p.validTo || isoDate(p.validTo) >= from));
  const current = periodAt(periods.map((p) => ({ ...p, validFrom: isoDate(p.validFrom), validTo: p.validTo ? isoDate(p.validTo) : null })), to) ?? periods.at(-1);
  const freelancer = cats.find((c) => c.id === current?.categoryId)?.isFreelancer ?? false;
  if (!employed || freelancer || !current) return { employed, freelancer, figures: null };
  await syncGeneratedEntries(tx, tenantId, employeeId, from);
  const [entries, kinds] = await inSeries(
    () =>
      tx
        .select({ date: schema.timeEntry.date, minutes: schema.timeEntry.durationMinutes, projectId: schema.timeEntry.projectId })
        .from(schema.timeEntry)
        .where(and(eq(schema.timeEntry.employeeId, employeeId), gte(schema.timeEntry.date, from), lte(schema.timeEntry.date, to))),
    () => tx.select({ id: schema.project.id, kind: schema.project.systemKind }).from(schema.project),
  );
  const kindOf = new Map(kinds.filter((k) => k.kind).map((k) => [k.id, k.kind!]));
  const schedule = periods.map((p) => ({
    validFrom: isoDate(p.validFrom),
    validTo: p.validTo ? isoDate(p.validTo) : null,
    weekMinutes: [p.minutesMon, p.minutesTue, p.minutesWed, p.minutesThu, p.minutesFri, p.minutesSat, p.minutesSun] as [number, number, number, number, number, number, number],
    isFreelancer: cats.find((c) => c.id === p.categoryId)?.isFreelancer ?? false,
  }));
  const balance = monthBalance(
    daysOfMonth(from),
    schedule,
    entries.map((e) => ({ date: isoDate(e.date), minutes: e.minutes, countsAsIst: kindOf.get(e.projectId) !== 'overtime_compensation' })),
  );
  const soll = balance.reduce((s, b) => s + b.soll, 0);
  const ist = balance.reduce((s, b) => s + b.ist, 0);
  const o = monthOvertime(soll, ist, { overtimeModel: current.overtimeModel as OvertimeModel, overtimeInclusiveValue: current.overtimeInclusiveValue, overtimeCapMinutes: current.overtimeCapMinutes });
  return { employed, freelancer, figures: { sollMinutes: soll, istMinutes: ist, rawMinutes: o.raw, inclusiveMinutes: o.inclusive, creditedMinutes: o.credited } };
}

const MonthQuery = z.object({ month: zDate });

export async function closingRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /** Stand des Monatsabschlusses je Team und Mitarbeiter (10.1) */
  async function monthStatus(req: FastifyRequest, tx: Tx, month: IsoDate) {
    const m = monthStart(month);
    const { to } = monthRange(m);
    const [emps, org, assignments, sheets, closed] = await inSeries(
      () => tx.select().from(schema.employee).orderBy(asc(schema.employee.lastName)),
      () => loadOrg(tx),
      () => loadTeamAssignments(tx),
      () => tx.select().from(schema.timesheetMonth).where(eq(schema.timesheetMonth.month, m)),
      () => tx.select().from(schema.overtimeMonth).where(eq(schema.overtimeMonth.month, m)),
    );
    const rows: StatusRow[] = [];
    for (const e of emps) {
      const target = employeeTarget(org, e, assignments.get(e.id), to);
      if (!req.auth.can('time.view', target) && e.userId !== req.auth.userId) continue;
      const f = await monthFigures(tx, req.auth.tenantId, e.id, m);
      if (!f.employed) continue;
      const sheet = sheets.find((s) => s.employeeId === e.id);
      const c = closed.find((x) => x.employeeId === e.id) ?? null;
      const state: CloseState = closeState({
        employed: f.employed,
        freelancer: f.freelancer,
        monthEnded: to < req.auth.today,
        timesheetApproved: sheet?.status === 'approved',
        closed: c,
        current: f.figures,
      });
      const teamId = teamAt(assignments.get(e.id), to);
      rows.push({
        employeeId: e.id,
        name: `${e.lastName}, ${e.firstName}`,
        shortcode: e.shortcode,
        teamId,
        teamName: org.teams.find((t) => t.id === teamId)?.name ?? '— ohne Team —',
        timesheetStatus: sheet?.status ?? 'open',
        current: f.figures,
        closed: c ? { sollMinutes: c.sollMinutes, istMinutes: c.istMinutes, creditedMinutes: c.creditedMinutes, closedAt: c.closedAt } : null,
        state,
        stateLabel: CLOSE_STATE_LABELS[state],
        canClose: canClose(state) && req.auth.can('closing.manage', target),
      });
    }
    const teams = [...new Set(rows.map((r) => r.teamName))].sort((a, b) => a.localeCompare(b, 'de')).map((name) => {
      const own = rows.filter((r) => r.teamName === name && r.state !== 'freelancer');
      return { name, employees: own.length, missingApprovals: own.filter((r) => r.state === 'timesheet_missing').length, closed: own.filter((r) => r.state === 'closed').length };
    });
    return { month: m, monthEnded: to < req.auth.today, payrollCheck: 'Lohnjournal-Import nicht eingerichtet – Prüfung entfällt (2.1.3).', teams, rows };
  }

  app.get('/closing/month', async (req) => {
    req.auth.requireAnywhere('time.view');
    const { month } = MonthQuery.parse(req.query);
    return req.auth.db((tx) => monthStatus(req, tx, isoDate(month)));
  });

  /** Abschluss einzeln (employeeIds) oder als Sammelabschluss (ohne Angabe: alle abschließbaren im Geltungsbereich) */
  app.post('/closing/month', async (req) => {
    req.auth.requireAnywhere('closing.manage');
    const body = z.object({ month: zDate, employeeIds: z.array(z.uuid()).max(1000).optional() }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const st = await monthStatus(req, tx, isoDate(body.month));
      const chosen = body.employeeIds ? st.rows.filter((r) => body.employeeIds!.includes(r.employeeId)) : st.rows.filter((r) => r.canClose);
      if (body.employeeIds) {
        if (chosen.length !== new Set(body.employeeIds).size) throw new HttpError(404, 'not_found', 'Mitarbeiter nicht gefunden.');
        const bad = chosen.find((r) => !r.canClose);
        if (bad) throw new HttpError(409, 'conflict', `${bad.name}: ${bad.stateLabel}.`);
      }
      for (const r of chosen) {
        const f = r.current!;
        await tx
          .insert(schema.overtimeMonth)
          .values({ tenantId: req.auth.tenantId, employeeId: r.employeeId, month: st.month, ...f, closedAt: new Date(), closedBy: req.auth.userId })
          .onConflictDoUpdate({ target: [schema.overtimeMonth.tenantId, schema.overtimeMonth.employeeId, schema.overtimeMonth.month], set: { ...f, closedAt: new Date(), closedBy: req.auth.userId } });
      }
      return { closed: chosen.length, skipped: st.rows.filter((r) => !chosen.includes(r) && r.state !== 'closed' && r.state !== 'freelancer').map((r) => ({ name: r.name, reason: r.stateLabel })) };
    });
  });

  /* Überstundenkonto */
  async function accountAccess(req: FastifyRequest, tx: Tx, employeeId: string, edit: boolean) {
    const [emp] = await tx.select().from(schema.employee).where(eq(schema.employee.id, employeeId));
    if (!emp) throw new HttpError(404, 'not_found', 'Mitarbeiter nicht gefunden.');
    const [org, assignments] = await inSeries(() => loadOrg(tx), () => loadTeamAssignments(tx));
    const target = employeeTarget(org, emp, assignments.get(emp.id), req.auth.today);
    if (emp.userId !== req.auth.userId && !req.auth.can('time.view', target)) throw new HttpError(404, 'not_found', 'Mitarbeiter nicht gefunden.');
    if (edit) req.auth.require('closing.manage', target);
    return { emp, canEdit: req.auth.can('closing.manage', target) };
  }

  app.get('/closing/overtime/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { emp, canEdit } = await accountAccess(req, tx, id, false);
      const [months, adj] = await inSeries(
        () => tx.select().from(schema.overtimeMonth).where(eq(schema.overtimeMonth.employeeId, id)),
        () => tx.select().from(schema.overtimeAdjustment).where(eq(schema.overtimeAdjustment.employeeId, id)),
      );
      const ledger = overtimeLedger(
        months.map((m) => ({ month: isoDate(m.month), creditedMinutes: m.creditedMinutes })),
        adj.map((a) => ({ date: isoDate(a.date), kind: a.kind as OvertimeAdjustmentKind, minutes: a.minutes, reason: a.reason })),
      );
      return {
        employee: { id: emp.id, name: `${emp.firstName} ${emp.lastName}`, shortcode: emp.shortcode },
        balanceMinutes: ledger.balance,
        lastClosedMonth: months.map((m) => m.month).sort().at(-1) ?? null,
        entries: ledger.entries,
        adjustments: adj.map((a) => ({ id: a.id, date: a.date, kind: a.kind, kindLabel: OVERTIME_ADJUSTMENT_LABELS[a.kind as OvertimeAdjustmentKind], minutes: a.minutes, reason: a.reason })),
        canEdit,
      };
    });
  });

  app.post('/closing/overtime/:id/adjustments', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z
      .object({ date: zDate, kind: z.enum(OVERTIME_ADJUSTMENT_KINDS), minutes: z.number().int().min(-600_000).max(600_000).refine((v) => v !== 0, 'Bitte Stunden angeben.'), reason: z.string().trim().min(1, 'Bitte einen Grund angeben.').max(500) })
      .strict()
      .parse(req.body);
    return req.auth.db(async (tx) => {
      await accountAccess(req, tx, id, true);
      if (body.kind === 'opening') {
        const [o] = await tx.select({ id: schema.overtimeAdjustment.id }).from(schema.overtimeAdjustment).where(and(eq(schema.overtimeAdjustment.employeeId, id), eq(schema.overtimeAdjustment.kind, 'opening')));
        if (o) throw new HttpError(409, 'conflict', 'Es gibt bereits einen Startsaldo; bitte eine Korrektur buchen.');
      }
      const [row] = await tx
        .insert(schema.overtimeAdjustment)
        .values({ tenantId: req.auth.tenantId, employeeId: id, date: body.date, kind: body.kind, minutes: adjustmentMinutes(body.kind, body.minutes), reason: body.reason, createdBy: req.auth.userId })
        .returning({ id: schema.overtimeAdjustment.id });
      return row;
    });
  });

  app.delete('/closing/overtime/:id/adjustments/:adjId', async (req) => {
    const { id, adjId } = z.object({ id: z.uuid(), adjId: z.uuid() }).parse(req.params);
    return req.auth.db(async (tx) => {
      await accountAccess(req, tx, id, true);
      await tx.delete(schema.overtimeAdjustment).where(and(eq(schema.overtimeAdjustment.id, adjId), eq(schema.overtimeAdjustment.employeeId, id)));
      return { ok: true };
    });
  });

  /** 10.2 Schnellcheck: Projekte ohne Forecast für das nächste Quartal, abgelaufene Planbuchungen */
  app.get('/closing/quarter-check', async (req) => {
    req.auth.requireAnywhere('closing.manage');
    return req.auth.db(async (tx) => {
      const [projects, scope, forecasts, planned] = await inSeries(
        () => tx.select().from(schema.project),
        () => loadProjectScope(tx),
        () => loadForecasts(tx),
        () => tx.select().from(schema.costBooking).where(eq(schema.costBooking.isPlanned, true)),
      );
      const today = req.auth.today;
      const nextQ = nextQuarterMonths(today);
      const running = projects.filter((p) => !p.systemKind && !p.isOverheadProject && AFTER_COMMISSION.includes(p.status as ProjectStatus) && p.status !== 'completed' && p.status !== 'paused');
      const withoutForecast = running
        .filter((p) => req.auth.can('project.view', projectTarget(scope, p.id, today)))
        .filter((p) => {
          const latest = versionAt(forecasts.get(p.id) ?? [], today);
          return !latest || !nextQ.some((mm) => latest.lines[mm] !== undefined);
        })
        .map((p) => {
          const place = projectPlacement(scope, p.id, today);
          return { id: p.id, number: p.number, name: p.name, teamName: place.team?.name ?? null };
        });
      const expired = planned
        .filter((b) => plannedBookingExpired({ mode: b.mode, documentDate: isoDate(b.documentDate), periodTo: b.periodTo ? isoDate(b.periodTo) : null, recurrenceUntil: b.recurrenceUntil ? isoDate(b.recurrenceUntil) : null }, today))
        .map((b) => ({ id: b.id, text: b.text, documentDate: b.documentDate, periodTo: b.periodTo, recurrenceUntil: b.recurrenceUntil, mode: b.mode, amountCents: b.amountCents }));
      return { today, nextQuarter: nextQ, withoutForecast, expiredPlanned: expired };
    });
  });

  /* 10.3 Jahresabschluss (Punkt 7b): Urlaubsabrechnung, Zielfreigabe als Schritt, Wirtschaftsjahr sperren */

  /** Offene Punkte vor dem Sperren (Hinweise, Entscheidung 26.11.2026) */
  async function fiscalChecks(tx: Tx, year: number): Promise<FiscalYearCheck[]> {
    const from = `${year}-01-01`;
    const to = `${year}-12-31`;
    const [emps, periods, cats, sheets, closedMonths, settlements, invoices, travel, incoming] = await inSeries(
      () => tx.select({ id: schema.employee.id }).from(schema.employee),
      () => tx.select().from(schema.employmentPeriod),
      () => tx.select().from(schema.employeeCategory),
      () => tx.select({ employeeId: schema.timesheetMonth.employeeId, month: schema.timesheetMonth.month, status: schema.timesheetMonth.status }).from(schema.timesheetMonth).where(and(gte(schema.timesheetMonth.month, from), lte(schema.timesheetMonth.month, to))),
      () => tx.select({ employeeId: schema.overtimeMonth.employeeId, month: schema.overtimeMonth.month }).from(schema.overtimeMonth).where(and(gte(schema.overtimeMonth.month, from), lte(schema.overtimeMonth.month, to))),
      () => tx.select({ employeeId: schema.vacationSettlement.employeeId }).from(schema.vacationSettlement).where(eq(schema.vacationSettlement.year, year)),
      () => tx.select({ id: schema.invoice.id }).from(schema.invoice).where(and(inArray(schema.invoice.status, ['draft', 'submitted']), gte(schema.invoice.invoiceDate, from), lte(schema.invoice.invoiceDate, to))),
      () => tx.select().from(schema.travelReport).where(inArray(schema.travelReport.status, ['draft', 'submitted'])),
      () => tx.select({ id: schema.incomingInvoice.id }).from(schema.incomingInvoice).where(and(inArray(schema.incomingInvoice.status, ['received', 'checked']), gte(schema.incomingInvoice.invoiceDate, from), lte(schema.incomingInvoice.invoiceDate, to))),
    );
    const free = new Set(cats.filter((c) => c.isFreelancer).map((c) => c.id));
    let timesheets = 0;
    let overtime = 0;
    let vacation = 0;
    for (const e of emps) {
      const own = periods.filter((p) => p.employeeId === e.id);
      let employedInYear = false;
      for (let m = 1; m <= 12; m++) {
        const ms = `${year}-${String(m).padStart(2, '0')}-01`;
        const me = monthRange(isoDate(ms)).to;
        const p = own.find((x) => x.validFrom <= me && (!x.validTo || x.validTo >= ms));
        if (!p || free.has(p.categoryId)) continue;
        employedInYear = true;
        if (!sheets.some((x) => x.employeeId === e.id && x.month === ms && x.status === 'approved')) timesheets++;
        if (!closedMonths.some((x) => x.employeeId === e.id && x.month === ms)) overtime++;
      }
      if (employedInYear && !settlements.some((x) => x.employeeId === e.id)) vacation++;
    }
    const travelOpen = travel.filter((r) => (r.kind === 'month' ? r.month! : r.departureAt!.slice(0, 10)).startsWith(String(year))).length;
    const list: [FiscalYearCheck['key'], number][] = [
      ['timesheets_open', timesheets],
      ['overtime_open', overtime],
      ['vacation_open', vacation],
      ['invoice_drafts', invoices.length],
      ['travel_open', travelOpen],
      ['incoming_open', incoming.length],
    ];
    return list.map(([key, count]) => ({ key, label: FISCAL_CHECK_LABELS[key], count }));
  }

  async function yearState(req: FastifyRequest, tx: Tx, year: number) {
    const [fys, [tenant], [opt]] = await inSeries(
      () => tx.select().from(schema.fiscalYear).orderBy(asc(schema.fiscalYear.year)),
      () => tx.select({ first: schema.tenant.firstFiscalYear }).from(schema.tenant).where(eq(schema.tenant.id, req.auth.tenantId)),
      () => tx.select({ expiry: schema.tenantOptions.vacationCarryExpiry }).from(schema.tenantOptions),
    );
    const fy = fys.find((f) => f.year === year) ?? null;
    const locked = fys.filter((f) => f.lockedAt).map((f) => f.year);
    const lastLocked = locked.length ? Math.max(...locked) : null;
    const first = tenant?.first ?? fys[0]?.year ?? year;
    return { fy, lastLocked, first, expiry: opt ? opt.expiry : '03-31', previousLocked: year <= first || locked.includes(year - 1) };
  }

  app.get('/closing/year', async (req) => {
    req.auth.requireAnywhere('closing.manage');
    const { year } = z.object({ year: z.coerce.number().int().min(2000).max(2100) }).parse(req.query);
    return req.auth.db(async (tx) => {
      const st = await yearState(req, tx, year);
      const yearEnd = isoDate(`${year}-12-31`);
      const [emps, settlements, targets] = await inSeries(
        () => tx.select().from(schema.employee).orderBy(asc(schema.employee.lastName)),
        () => tx.select().from(schema.vacationSettlement).where(eq(schema.vacationSettlement.year, year)),
        () => tx.select().from(schema.targetSet).where(eq(schema.targetSet.year, year + 1)),
      );
      const vacation = [];
      for (const e of emps) {
        const f = await vacationFigures(tx, req.auth.tenantId, e.id, year, yearEnd);
        const s = settlements.find((x) => x.employeeId === e.id) ?? null;
        if (!f.employed && !s) continue;
        vacation.push({
          employeeId: e.id,
          name: `${e.lastName}, ${e.firstName}`,
          shortcode: e.shortcode,
          entitlement: f.entitlement,
          carriedIn: f.carriedIn,
          expiredCarry: f.expiredCarry,
          taken: f.taken,
          requested: f.requested,
          specialDays: f.specialDays,
          remaining: f.remaining,
          proposal: f.proposal,
          settlement: s
            ? { carriedOut: Number(s.carriedOutDays), expired: Number(s.expiredDays), paid: Number(s.paidDays), remaining: Number(s.remainingDays), closedAt: s.closedAt, note: s.note, changed: Number(s.remainingDays) !== f.remaining }
            : null,
        });
      }
      const released = targets.filter((t) => t.status === 'released').sort((a, b) => b.versionNo - a.versionNo)[0];
      return {
        year,
        yearEnded: yearEnd < req.auth.today,
        carryExpiry: st.expiry,
        carriedExpiresOn: carryExpiryDate(year, st.expiry),
        vacation,
        targets: { year: year + 1, status: released ? 'released' : targets.some((t) => t.status === 'draft') ? 'draft' : 'none', releasedAt: released?.releasedAt ?? null },
        fiscal: {
          locked: !!st.fy?.lockedAt,
          lockedAt: st.fy?.lockedAt ?? null,
          lockReason: st.fy?.lockReason ?? null,
          unlockedAt: st.fy?.unlockedAt ?? null,
          unlockReason: st.fy?.unlockReason ?? null,
          previousLocked: st.previousLocked,
          lastLocked: st.lastLocked,
          canLock: !st.fy?.lockedAt && st.previousLocked && yearEnd < req.auth.today && req.auth.can('closing.manage', {}),
          canUnlock: !!st.fy?.lockedAt && st.lastLocked === year && req.auth.can('closing.unlock', {}),
          checks: await fiscalChecks(tx, year),
        },
      };
    });
  });

  app.put('/closing/vacation-expiry', async (req) => {
    req.auth.require('closing.manage', {});
    const body = z.object({ expiry: z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'Datum als MM-TT').nullable() }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      await tx
        .insert(schema.tenantOptions)
        .values({ tenantId: req.auth.tenantId, vacationCarryExpiry: body.expiry })
        .onConflictDoUpdate({ target: schema.tenantOptions.tenantId, set: { vacationCarryExpiry: body.expiry } });
      return { ok: true };
    });
  });

  /** Urlaubsabrechnung festschreiben: je Mitarbeiter mit Aufteilung, ohne Angabe der Vorschlag (voller Übertrag) */
  app.post('/closing/year/vacation', async (req) => {
    req.auth.require('closing.manage', {});
    const body = z
      .object({
        year: z.number().int().min(2000).max(2100),
        rows: z
          .array(z.object({ employeeId: z.uuid(), carriedOut: z.number(), expired: z.number(), paid: z.number(), note: z.string().max(500).nullable().optional() }).strict())
          .max(1000)
          .optional(),
      })
      .strict()
      .parse(req.body);
    return req.auth.db(async (tx) => {
      const yearEnd = isoDate(`${body.year}-12-31`);
      if (yearEnd >= req.auth.today) throw new HttpError(409, 'conflict', 'Die Urlaubsabrechnung folgt nach Jahresende.');
      const st = await yearState(req, tx, body.year);
      if (st.fy?.lockedAt) throw new HttpError(409, 'conflict', `Das Wirtschaftsjahr ${body.year} ist gesperrt.`);
      const emps = await tx.select().from(schema.employee);
      const targets = body.rows ?? [];
      const ids = body.rows ? targets.map((r) => r.employeeId) : emps.map((e) => e.id);
      let count = 0;
      for (const id of ids) {
        const e = emps.find((x) => x.id === id);
        if (!e) throw new HttpError(404, 'not_found', 'Mitarbeiter nicht gefunden.');
        const f = await vacationFigures(tx, req.auth.tenantId, id, body.year, yearEnd);
        if (!f.employed) {
          if (body.rows) throw new HttpError(409, 'conflict', `${e.firstName} ${e.lastName} war ${body.year} nicht (angestellt) beschäftigt.`);
          continue;
        }
        const given = targets.find((r) => r.employeeId === id);
        const split = given ? { carriedOut: given.carriedOut, expired: given.expired, paid: given.paid } : f.proposal;
        const errors = settlementErrors(f.remaining, split);
        if (errors.length) throw new HttpError(400, 'validation', `${e.firstName} ${e.lastName}: ${errors.join(' ')}`);
        const values = {
          entitlementDays: String(f.entitlement),
          carriedInDays: String(f.carriedIn),
          expiredCarryDays: String(f.expiredCarry),
          takenDays: String(f.taken),
          specialDays: String(f.specialDays),
          remainingDays: String(f.remaining),
          carriedOutDays: String(split.carriedOut),
          expiredDays: String(split.expired),
          paidDays: String(split.paid),
          carriedExpiresOn: carryExpiryDate(body.year, st.expiry),
          note: given?.note ?? null,
          closedAt: new Date(),
          closedBy: req.auth.userId,
        };
        await tx
          .insert(schema.vacationSettlement)
          .values({ tenantId: req.auth.tenantId, employeeId: id, year: body.year, ...values })
          .onConflictDoUpdate({ target: [schema.vacationSettlement.tenantId, schema.vacationSettlement.employeeId, schema.vacationSettlement.year], set: values });
        count++;
      }
      return { settled: count };
    });
  });

  /** Wirtschaftsjahr sperren: der Reihe nach; offene Punkte nur mit Begründung */
  app.post('/closing/year/lock', async (req) => {
    req.auth.require('closing.manage', {});
    const body = z.object({ year: z.number().int().min(2000).max(2100), reason: z.string().trim().max(1000).optional() }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const st = await yearState(req, tx, body.year);
      if (st.fy?.lockedAt) throw new HttpError(409, 'conflict', `Das Wirtschaftsjahr ${body.year} ist bereits gesperrt.`);
      if (isoDate(`${body.year}-12-31`) >= req.auth.today) throw new HttpError(409, 'conflict', 'Gesperrt wird erst nach Ende des Wirtschaftsjahres.');
      if (!st.previousLocked) throw new HttpError(409, 'conflict', `Bitte zuerst das Wirtschaftsjahr ${body.year - 1} sperren.`);
      const checks = await fiscalChecks(tx, body.year);
      const open = checks.filter((c) => c.count > 0);
      if (open.length && !body.reason) throw new HttpError(409, 'reason_required', `Offene Punkte: ${open.map((c) => `${c.label} (${c.count})`).join(', ')}. Sperren nur mit Begründung.`);
      const values = { lockedAt: new Date(), lockedBy: req.auth.userId, lockReason: body.reason || null };
      await tx
        .insert(schema.fiscalYear)
        .values({ tenantId: req.auth.tenantId, year: body.year, ...values })
        .onConflictDoUpdate({ target: [schema.fiscalYear.tenantId, schema.fiscalYear.year], set: values });
      return { ok: true, openChecks: open.length };
    });
  });

  /** Entsperren: nur Geschäftsführung („Wirtschaftsjahr entsperren“), nur das zuletzt gesperrte Jahr, mit Begründung */
  app.post('/closing/year/unlock', async (req) => {
    req.auth.require('closing.unlock', {});
    const body = z.object({ year: z.number().int().min(2000).max(2100), reason: z.string().trim().min(1, 'Bitte eine Begründung angeben.').max(1000) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const st = await yearState(req, tx, body.year);
      if (!st.fy?.lockedAt) throw new HttpError(409, 'conflict', `Das Wirtschaftsjahr ${body.year} ist nicht gesperrt.`);
      if (st.lastLocked !== body.year) throw new HttpError(409, 'conflict', `Entsperren nur für das zuletzt gesperrte Jahr (${st.lastLocked}).`);
      await tx
        .update(schema.fiscalYear)
        .set({ lockedAt: null, unlockedAt: new Date(), unlockedBy: req.auth.userId, unlockReason: body.reason })
        .where(eq(schema.fiscalYear.id, st.fy.id));
      return { ok: true };
    });
  });
}
