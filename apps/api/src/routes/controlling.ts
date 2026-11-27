/**
 * Phase 5 – Rechenkern und Projektstände (8.1–8.3, 9.3):
 * Projektstände, Kostenstellendetails mit Einzelbuchungen und Nachkalkulation, kalkulierte vs. geleistete Stunden,
 * Meldungsliste der aktiven Warnungen, Abschlussprüfung, Herleitung der Sätze je Mitarbeiter, Optionen.
 * Rechte: Projekte sehen im Geltungsbereich; Honorare nur mit „Honorare sehen“, Kosten und Ergebnisse nur mit
 * „Auswertungen sehen“; interne Sätze nur mit „Stammdaten pflegen“ (Entscheidung Phase 2).
 */
import { schema, inSeries, type Db, type Tx } from '@pulse/db';
import {
  addDays,
  closingChecks,
  Decimal,
  isoDate,
  monthStart,
  subcontractorsSettled,
  windowMonths,
  WARNING_LABELS,
  type IncomingStatus,
  type ProjectKpis,
  type SubcontractStatus,
  type Target,
  type WarningKind,
} from '@pulse/domain';
import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { loadInvoiceStates } from '../lib/billing';
import { loadCore } from '../lib/core';
import { employeeTarget } from '../lib/org';
import { controllingOptions, loadPortfolio, syncWarnings, type PhaseFigures, type ProjectFigures } from '../lib/portfolio';
import { loadProjectRow, loadProjectScope, projectPlacement, projectTarget, teamLeaderAt, type ProjectScope } from '../lib/projects';
import { conflictFrom, IdParams, zDate } from '../lib/validation';

/* Sichtbarkeit der Beträge ------------------------------------------------------------------------- */

const FEE_KPIS = ['earnedValueCents', 'billedCents', 'billingPct', 'billableCents', 'orderReserveCents'] as const;
const COST_KPIS = ['personnelCostCents', 'directCostCents', 'costSumCents', 'costForecastCents'] as const;
const RESULT_KPIS = ['resultForecastCents', 'resultCurrentCents', 'costReserveCents', 'progressResultCents', 'profitabilityCurrentPct', 'profitabilityForecastPct'] as const;

interface Visibility {
  fees: boolean;
  costs: boolean;
}

function maskKpis(k: ProjectKpis, v: Visibility): Record<keyof ProjectKpis, unknown> {
  const out: Record<string, unknown> = { ...k };
  if (!v.fees) for (const key of FEE_KPIS) out[key] = null;
  if (!v.costs) for (const key of COST_KPIS) out[key] = null;
  if (!v.fees || !v.costs) for (const key of RESULT_KPIS) out[key] = null;
  return out as Record<keyof ProjectKpis, unknown>;
}

function maskRow<T extends Omit<PhaseFigures, 'id' | 'parentId' | 'code' | 'name' | 'depth' | 'isLeaf'>>(r: T, v: Visibility) {
  return {
    ...r,
    agreedFeeCents: v.fees ? r.agreedFeeCents : null,
    personnelCents: v.costs ? r.personnelCents : null,
    directCents: v.costs ? r.directCents : null,
    subcontractorCents: v.costs ? r.subcontractorCents : null,
    otherExternalCents: v.costs ? r.otherExternalCents : null,
    marginCents: v.fees && v.costs ? r.marginCents : null,
    budgetRateCents: v.costs ? r.budgetRateCents : null,
    kpis: maskKpis(r.kpis, v),
  };
}

function visibility(req: FastifyRequest, target: Target): Visibility {
  return { fees: req.auth.can('fee.view', target), costs: req.auth.can('reports.view', target) };
}

/* Abschlussprüfung --------------------------------------------------------------------------------- */

/** 9.3: offene Stundenzettel = Monate mit Stunden auf dem Projekt, deren Stundenzettel nicht freigegeben ist. */
export async function projectClosingChecks(tx: Tx, projectId: string, progressPct: string | null) {
  const rows = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from (
      select distinct te.employee_id, date_trunc('month', te.date)::date as month
      from time_entry te
      where te.project_id = ${projectId}
    ) m
    left join timesheet_month tm on tm.employee_id = m.employee_id and tm.month = m.month
    where tm.status is distinct from 'approved'`);
  const open = Number(rows.rows[0]?.n ?? 0);
  // 9.3 seit Phase 7: Schlussrechnung und offene Posten prüfbar
  const invoices = await loadInvoiceStates(tx, isoDate(new Date().toISOString().slice(0, 10)), [projectId]);
  // 9.3 seit Punkt 4: Nachunternehmer abgerechnet (kein Auftrag mehr „beauftragt“, keine Eingangsrechnung in Prüfung)
  const orders = await tx.select({ id: schema.subcontractOrder.id, status: schema.subcontractOrder.status }).from(schema.subcontractOrder).where(eq(schema.subcontractOrder.projectId, projectId));
  const incoming = orders.length
    ? await tx.select({ status: schema.incomingInvoice.status }).from(schema.incomingInvoice).where(inArray(schema.incomingInvoice.orderId, orders.map((o) => o.id)))
    : [];
  return closingChecks({
    finalInvoiceIssued: invoices.some((i) => i.kind === 'final' && i.status === 'released'),
    openItems: invoices.filter((i) => i.isOpenItem).length,
    subcontractorsSettled: subcontractorsSettled(
      orders.map((o) => ({ status: o.status as SubcontractStatus })),
      incoming.map((i) => ({ status: i.status as IncomingStatus })),
    ),
    progressPct: progressPct === null ? null : new Decimal(progressPct),
    openTimesheets: open,
  });
}

/* Meldungsliste ------------------------------------------------------------------------------------ */

async function warningsFor(req: FastifyRequest, tx: Tx, scope: ProjectScope, all: boolean) {
  const today = req.auth.today;
  const [open, projects, phases, employees] = await inSeries(
    () => tx.select().from(schema.projectWarning).where(sql`${schema.projectWarning.resolvedOn} is null`).orderBy(asc(schema.projectWarning.detectedOn)),
    () => tx.select({ id: schema.project.id, number: schema.project.number, name: schema.project.name }).from(schema.project),
    () => tx.select({ id: schema.phase.id, code: schema.phase.code, name: schema.phase.name }).from(schema.phase),
    () => tx.select({ id: schema.employee.id, userId: schema.employee.userId, shortcode: schema.employee.shortcode }).from(schema.employee),
  );
  const me = employees.find((e) => e.userId === req.auth.userId)?.id ?? null;
  const leaderCache = new Map<string, string | null>();
  const leaderOf = async (teamId: string) => {
    if (!leaderCache.has(teamId)) leaderCache.set(teamId, await teamLeaderAt(tx, teamId, today));
    return leaderCache.get(teamId)!;
  };
  const weekAgo = addDays(today, -7);
  const out = [];
  for (const w of open) {
    const target = projectTarget(scope, w.projectId, today);
    if (!req.auth.can('project.view', target)) continue;
    const place = projectPlacement(scope, w.projectId, today);
    const leaderId = place.team ? await leaderOf(place.team.id) : null;
    const escalated = w.acknowledgedAt === null && w.detectedOn <= weekAgo;
    const recipient = me && place.managerId === me ? 'project_lead' : me && leaderId === me && escalated ? 'team_lead' : null;
    if (!all && !recipient) continue;
    const p = projects.find((x) => x.id === w.projectId)!;
    const ph = w.phaseId ? phases.find((x) => x.id === w.phaseId) : null;
    out.push({
      id: w.id,
      projectId: w.projectId,
      projectNumber: p.number,
      projectName: p.name,
      phaseId: w.phaseId,
      phaseName: ph ? [ph.code, ph.name].filter(Boolean).join(' ') : null,
      kind: w.kind,
      label: WARNING_LABELS[w.kind as WarningKind],
      detail: w.detail,
      detectedOn: w.detectedOn,
      acknowledgedAt: w.acknowledgedAt,
      escalated,
      recipient,
      manager: employees.find((e) => e.id === place.managerId)?.shortcode ?? null,
      canAcknowledge: req.auth.can('project.edit', target),
    });
  }
  return out;
}

/** Erkennung für alle Projekte auffrischen (beim Lesen, wie die automatisch gebuchten Zeiten in Phase 4). */
async function refreshWarnings(req: FastifyRequest, tx: Tx) {
  const { figures } = await loadPortfolio(tx, req.auth.today);
  await syncWarnings(tx, req.auth.tenantId, req.auth.today, figures);
  return figures;
}

/* Routen ------------------------------------------------------------------------------------------- */

const SettingsBody = z
  .object({
    rateWindowMonths: z.number().int().min(1).max(24),
    warnBudgetHoursPct: z.number().int().min(1).max(1000),
    warnBudgetProgressPct: z.number().int().min(1).max(100),
    warnProgressStaleDays: z.number().int().min(1).max(366),
    trafficYellowPct: z.number().int().min(1).max(1000),
    trafficRedPct: z.number().int().min(1).max(1000),
    targetGreenPct: z.number().int().min(-100).max(100),
    targetRedPct: z.number().int().min(-100).max(100),
    offerProbPreparation: z.number().int().min(0).max(100),
    offerProbSubmitted: z.number().int().min(0).max(100),
  })
  .partial()
  .strict();

const PeriodQuery = z.object({ from: zDate.optional(), to: zDate.optional() });

function projectSummary(req: FastifyRequest, scope: ProjectScope, f: ProjectFigures, extra: { clients: Map<string, string>; employees: Map<string, string>; markers: Map<string, string[]>; favorites: Set<string> }) {
  const target = projectTarget(scope, f.project.id, req.auth.today);
  const v = visibility(req, target);
  const place = projectPlacement(scope, f.project.id, req.auth.today);
  return {
    id: f.project.id,
    number: f.project.number,
    name: f.project.name,
    status: f.project.status,
    isOverheadProject: f.project.isOverheadProject,
    progressMode: f.project.progressMode,
    clientName: f.project.clientAddressId ? (extra.clients.get(f.project.clientAddressId) ?? null) : null,
    manager: place.managerId ? (extra.employees.get(place.managerId) ?? null) : null,
    teamId: place.team?.id ?? null,
    teamName: place.team?.name ?? null,
    orgUnitName: place.orgUnit?.name ?? null,
    markerIds: extra.markers.get(f.project.id) ?? [],
    favorite: extra.favorites.has(f.project.id),
    canEdit: req.auth.can('project.edit', target),
    canSeeFees: v.fees,
    canSeeCosts: v.costs,
    offerSumCents: v.fees ? f.offerSumCents : null,
    orderSumCents: v.fees ? f.orderSumCents : null,
    mainOrderCents: v.fees ? f.mainOrderCents : null,
    addendaOrderCents: v.fees ? f.addendaOrderCents : null,
    openAddendaCents: v.fees ? f.openAddendaCents : null,
    openAddendaCount: f.openAddendaCount,
    totals: maskRow(f.totals, v),
    phases: f.phases.map((p) => ({ ...maskRow(p, v), id: p.id, parentId: p.parentId, code: p.code, name: p.name, depth: p.depth, isLeaf: p.isLeaf })),
    warnings: f.warnings.map((w) => ({ ...w, label: WARNING_LABELS[w.kind] })),
  };
}

export async function controllingRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /** 9.3 Projektstände: alle sichtbaren Projekte mit Phasen, Kennzahlen, Ampel und Warnungen. */
  app.get('/controlling/projects', async (req) => {
    req.auth.requireAnywhere('project.view');
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      const figures = await refreshWarnings(req, tx);
      const [clients, employees, markers, favorites] = await inSeries(
        () => tx.select({ id: schema.address.id, name: schema.address.name }).from(schema.address),
        () => tx.select({ id: schema.employee.id, shortcode: schema.employee.shortcode, firstName: schema.employee.firstName, lastName: schema.employee.lastName }).from(schema.employee),
        () => tx.select().from(schema.projectMarker),
        () => tx.select().from(schema.personalProjectFilter).where(eq(schema.personalProjectFilter.userId, req.auth.userId)),
      );
      const markerMap = new Map<string, string[]>();
      for (const m of markers) markerMap.set(m.projectId, [...(markerMap.get(m.projectId) ?? []), m.markerId]);
      const extra = {
        clients: new Map(clients.map((c) => [c.id, c.name])),
        employees: new Map(employees.map((e) => [e.id, `${e.shortcode} – ${e.firstName} ${e.lastName}`])),
        markers: markerMap,
        favorites: new Set(favorites.map((f) => f.projectId)),
      };
      const options = await controllingOptions(tx);
      const rows = figures
        .filter((f) => req.auth.can('project.view', projectTarget(scope, f.project.id, req.auth.today)))
        .sort((a, b) => (a.project.number < b.project.number ? 1 : -1))
        .map((f) => projectSummary(req, scope, f, extra));
      return { options: { trafficYellowPct: options.trafficYellowPct, trafficRedPct: options.trafficRedPct }, rows };
    });
  });

  /**
   * 9.3 Kostenstellendetails eines Projekts: Soll/Ist je Phase, Einzelbuchungen im Zeitraum, Prognosen,
   * Budget (Nachunternehmer, Marge), kalkulierte vs. geleistete Stunden je Mitarbeiter und Phase, Nachkalkulation.
   */
  app.get('/projects/:id/controlling', async (req) => {
    const { id } = IdParams.parse(req.params);
    const q = PeriodQuery.parse(req.query);
    return req.auth.db(async (tx) => {
      const project = await loadProjectRow(tx, id);
      const scope = await loadProjectScope(tx);
      const target = projectTarget(scope, id, req.auth.today);
      if (!req.auth.can('project.view', target)) throw new HttpError(404, 'not_found', 'Projekt nicht gefunden.');
      const v = visibility(req, target);
      const { figures, core, options } = await loadPortfolio(tx, req.auth.today, { projectIds: [id] });
      await syncWarnings(tx, req.auth.tenantId, req.auth.today, figures);
      const f = figures[0]!;
      const from = q.from ? isoDate(q.from) : null;
      const to = q.to ? isoDate(q.to) : null;
      
      const [employees, postings, measures, measureTypes, warnings] = await inSeries(
        () => tx.select({ id: schema.employee.id, shortcode: schema.employee.shortcode, firstName: schema.employee.firstName, lastName: schema.employee.lastName }).from(schema.employee),
        () =>
          tx
            .select({
              id: schema.posting.id,
              date: schema.posting.date,
              phaseId: schema.posting.phaseId,
              amountCents: schema.posting.amountCents,
              isImputed: schema.posting.isImputed,
              sourceId: schema.posting.sourceId,
              text: schema.costBooking.text,
              documentNo: schema.costBooking.documentNo,
              costTypeNumber: schema.costType.number,
              costTypeName: schema.costType.name,
            })
            .from(schema.posting)
            .innerJoin(schema.costType, eq(schema.costType.id, schema.posting.costTypeId))
            .leftJoin(schema.costBooking, eq(schema.costBooking.id, schema.posting.sourceId))
            .where(and(eq(schema.posting.projectId, id), eq(schema.posting.isPlanned, false), from ? gte(schema.posting.date, from) : sql`true`, to ? lte(schema.posting.date, to) : sql`true`))
            .orderBy(asc(schema.posting.date)),
        () => tx.select().from(schema.projectMeasure).where(eq(schema.projectMeasure.projectId, id)),
        () => tx.select().from(schema.measureTypeTemplate),
        () => tx.select().from(schema.projectWarning).where(and(eq(schema.projectWarning.projectId, id), sql`${schema.projectWarning.resolvedOn} is null`)),
      );
      const empName = (eid: string) => {
        const e = employees.find((x) => x.id === eid);
        return e ? `${e.shortcode} – ${e.firstName} ${e.lastName}` : '?';
      };
      const known = new Set(f.phases.map((p) => p.id));
      const phaseKey = (pid: string | null) => (pid && known.has(pid) ? pid : null);

      // Stunden im Zeitraum, je Mitarbeiter/Monat/Phase (Rundungspunkt der Bewertung)
      const valued = core.valued.filter((g) => g.projectId === id);
      const periodHours = valued
        .filter((g) => (!from || g.month >= monthStart(from)) && (!to || g.month <= to))
        .sort((a, b) => (a.month === b.month ? empName(a.employeeId).localeCompare(empName(b.employeeId)) : a.month < b.month ? -1 : 1))
        .map((g) => ({
          employeeId: g.employeeId,
          employee: empName(g.employeeId),
          month: g.month,
          phaseId: phaseKey(g.phaseId),
          minutes: g.minutes,
          rateCents: v.costs ? g.rateCents : null,
          rateKind: g.rateKind,
          rateSource: g.source,
          amountCents: v.costs ? g.amountCents : null,
        }));

      // 9.3 kalkulierte vs. geleistete Stunden: Planstunden je Phase, Ist je Mitarbeiter und Phase
      const byEmployee = new Map<string, Map<string, number>>();
      for (const g of valued) {
        const m = byEmployee.get(g.employeeId) ?? new Map<string, number>();
        const k = phaseKey(g.phaseId) ?? '';
        m.set(k, (m.get(k) ?? 0) + g.minutes);
        byEmployee.set(g.employeeId, m);
      }
      const hoursMatrix = [...byEmployee.entries()]
        .map(([eid, m]) => ({ employeeId: eid, employee: empName(eid), byPhase: Object.fromEntries(m), total: [...m.values()].reduce((s, x) => s + x, 0) }))
        .sort((a, b) => a.employee.localeCompare(b.employee));

      // Nachkalkulation: Stunden je Messgröße
      const measureRows = measures.map((m) => {
        const t = measureTypes.find((x) => x.key === m.measureKey);
        const value = new Decimal(m.value);
        const per = (minutes: number) => (value.isZero() ? null : new Decimal(minutes).dividedBy(60).dividedBy(value).toDecimalPlaces(3).toString());
        return { key: m.measureKey, label: t?.name ?? m.measureKey, unit: t?.unit ?? '', value: m.value, planHoursPer: per(f.totals.planMinutes), actualHoursPer: per(f.totals.actualMinutes) };
      });

      const place = projectPlacement(scope, id, req.auth.today);
      const openInvoices = (await loadInvoiceStates(tx, req.auth.today, [id])).filter((i) => i.isOpenItem);
      const closing = await projectClosingChecks(tx, id, f.totals.progressPct);
      return {
        project: {
          id,
          number: project.number,
          name: project.name,
          status: project.status,
          progressMode: project.progressMode,
          isOverheadProject: project.isOverheadProject,
          profitMarginPct: v.fees && v.costs ? project.profitMarginPct : null,
          teamName: place.team?.name ?? null,
        },
        canSeeFees: v.fees,
        canSeeCosts: v.costs,
        canEdit: req.auth.can('project.edit', target),
        options: { trafficYellowPct: options.trafficYellowPct, trafficRedPct: options.trafficRedPct, rateWindowMonths: options.rateWindowMonths },
        offerSumCents: v.fees ? f.offerSumCents : null,
        orderSumCents: v.fees ? f.orderSumCents : null,
        mainOrderCents: v.fees ? f.mainOrderCents : null,
        addendaOrderCents: v.fees ? f.addendaOrderCents : null,
        openAddendaCents: v.fees ? f.openAddendaCents : null,
        openAddendaCount: f.openAddendaCount,
        totals: maskRow(f.totals, v),
        phases: f.phases.map((p) => ({ ...maskRow(p, v), id: p.id, parentId: p.parentId, code: p.code, name: p.name, depth: p.depth, isLeaf: p.isLeaf })),
        period: {
          from,
          to,
          hours: periodHours,
          postings: v.costs
            ? postings.map((p) => ({ ...p, phaseId: phaseKey(p.phaseId), costType: `${p.costTypeNumber} ${p.costTypeName}` }))
            : [],
          totals: {
            minutes: periodHours.reduce((s, h) => s + h.minutes, 0),
            personnelCents: v.costs ? periodHours.reduce((s, h) => s + (h.amountCents ?? 0), 0) : null,
            directCents: v.costs ? postings.reduce((s, p) => s + Number(p.amountCents), 0) : null,
          },
        },
        hoursMatrix,
        measures: measureRows,
        /** 7.3 offene Forderungen und Mahnstand */
        openReceivablesCents: v.fees ? openInvoices.reduce((s, i) => s + i.openCents, 0) : null,
        invoices: v.fees
          ? openInvoices.map((i) => ({ id: i.id, number: i.number, invoiceDate: i.invoiceDate, dueDate: i.dueDate, grossCents: i.grossCents, openCents: i.openCents, overdue: i.overdue, dunningLevel: i.dunningLevel }))
          : [],
        closing,
        warnings: warnings.map((w) => ({ id: w.id, phaseId: w.phaseId, kind: w.kind, label: WARNING_LABELS[w.kind as WarningKind], detail: w.detail, detectedOn: w.detectedOn, acknowledgedAt: w.acknowledgedAt })),
      };
    });
  });

  app.get('/projects/:id/closing-check', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      if (!req.auth.can('project.view', projectTarget(scope, id, req.auth.today))) throw new HttpError(404, 'not_found', 'Projekt nicht gefunden.');
      const { figures } = await loadPortfolio(tx, req.auth.today, { projectIds: [id] });
      if (!figures[0]) throw new HttpError(404, 'not_found', 'Projekt nicht gefunden.');
      return { checks: await projectClosingChecks(tx, id, figures[0].totals.progressPct) };
    });
  });

  /** 9.3 Meldungsliste: eigene Meldungen (Projektleiter; Teamleiter nach einer Woche ohne Reaktion) oder alle sichtbaren. */
  app.get('/warnings', async (req) => {
    req.auth.requireAnywhere('project.view');
    const { scope: which } = z.object({ scope: z.enum(['mine', 'all']).default('mine') }).parse(req.query);
    return req.auth.db(async (tx) => {
      await refreshWarnings(req, tx);
      const scope = await loadProjectScope(tx);
      return { warnings: await warningsFor(req, tx, scope, which === 'all') };
    });
  });

  app.get('/warnings/count', async (req) => {
    if (!req.auth.subject.grants.some((g) => g.permission === 'project.view')) return { mine: 0 };
    return req.auth.db(async (tx) => {
      await refreshWarnings(req, tx);
      const scope = await loadProjectScope(tx);
      const list = await warningsFor(req, tx, scope, false);
      return { mine: list.filter((w) => !w.acknowledgedAt).length };
    });
  });

  /** Reaktion auf eine Meldung: Projektleiter oder wer das Projekt pflegen darf. */
  app.post('/warnings/:id/acknowledge', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const [w] = await tx.select().from(schema.projectWarning).where(eq(schema.projectWarning.id, id));
      if (!w) throw new HttpError(404, 'not_found', 'Meldung nicht gefunden.');
      const scope = await loadProjectScope(tx);
      req.auth.require('project.edit', projectTarget(scope, w.projectId, req.auth.today));
      await tx.update(schema.projectWarning).set({ acknowledgedAt: new Date(), acknowledgedBy: req.auth.userId }).where(eq(schema.projectWarning.id, id));
      return { ok: true };
    });
  });

  /** 2.1.4/8.1 Herleitung der internen Sätze eines Mitarbeiters über die letzten Monate. */
  app.get('/employees/:id/rates', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { months } = z.object({ months: z.coerce.number().int().min(1).max(24).default(6) }).parse(req.query);
    return req.auth.db(async (tx) => {
      const [emp] = await tx.select().from(schema.employee).where(eq(schema.employee.id, id));
      if (!emp) throw new HttpError(404, 'not_found', 'Mitarbeiter nicht gefunden.');
      const scope = await loadProjectScope(tx);
      req.auth.require('master.edit', employeeTarget(scope.org, emp, scope.teamAssignments.get(id), req.auth.today));
      const core = await loadCore(tx, { projectIds: [] });
      // aktueller Monat und die Vormonate
      const list = [...windowMonths(monthStart(addDays(req.auth.today, 31)), months)].reverse();
      const profile = core.book.profile(id);
      return {
        windowMonths: core.windowSize,
        months: list.map((month) => {
          const d = core.book.derivation(id, month);
          return {
            month,
            window: windowMonths(month, core.windowSize),
            kind: profile?.kindAt(month) ?? 'none',
            derivation: d,
            project: core.book.effective(id, 'project', month),
            employeeCost: core.book.effective(id, 'employee_cost', month),
            officeShareCents: core.book.officeShare(month),
          };
        }),
      };
    });
  });

  /** 8.1/9.3 Optionen: Fenster für den Stundensatz, Schwellen der Warnungen und der Ampel. */
  app.get('/settings/controlling', async (req) => {
    req.auth.require('settings.edit', {});
    return req.auth.db(async (tx) => {
      const o = await controllingOptions(tx);
      const [t] = await tx.select().from(schema.tenantOptions);
      return {
        rateWindowMonths: o.rateWindowMonths,
        warnBudgetHoursPct: o.warn.budgetConsumedHoursPct,
        warnBudgetProgressPct: o.warn.budgetConsumedProgressPct,
        warnProgressStaleDays: o.warn.progressStaleDays,
        trafficYellowPct: o.trafficYellowPct,
        trafficRedPct: o.trafficRedPct,
        targetGreenPct: t?.targetGreenPct ?? 0,
        targetRedPct: t?.targetRedPct ?? -10,
        offerProbPreparation: t?.offerProbPreparation ?? 10,
        offerProbSubmitted: t?.offerProbSubmitted ?? 30,
      };
    });
  });

  app.put('/settings/controlling', async (req) => {
    req.auth.require('settings.edit', {});
    const body = SettingsBody.parse(req.body);
    return req.auth.db(async (tx) => {
      try {
        await tx.update(schema.tenantOptions).set(body).where(eq(schema.tenantOptions.tenantId, req.auth.tenantId));
      } catch (e) {
        conflictFrom(e, {
          tenant_options_warnings_ck: 'Die Schwellen passen nicht zusammen (Ampel: Gelb ≤ Rot).',
          tenant_options_targets_ck: 'Die Schwellen der Zielkontrolle passen nicht zusammen (Rot ≤ Grün).',
        });
      }
      return { ok: true };
    });
  });
}

