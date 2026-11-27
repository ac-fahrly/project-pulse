/**
 * Phase 6 – Ziele, Forecast, Zielkontrolle, Dashboard (Kap. 3, 5.6, 8.4, 8.5, 9.1, 9.2) und Angebotsverfolgung (4.2.3).
 * Rechte: Ziele festlegen/freigeben „Ziele festlegen und freigeben“ (GF), Zielkontrolle „Zielkontrolle sehen“
 * (Teamleiter für ihr Team, GF alle), Forecast „Forecast pflegen“ (Projektleiter für ihr Projekt, GF),
 * Dashboard „Auswertungen sehen“ je Ebene.
 */
import { schema, inSeries, type Db, type Tx } from '@pulse/db';
import {
  acquisitionNeed,
  ADJUSTMENT_CAUSE_LABELS,
  Decimal,
  defaultProbability,
  forecastHorizon,
  forecastMissing,
  isoDate,
  monthlyTargetCents,
  monthsOfYear,
  monthStart,
  nextQuarterMonths,
  planActual,
  plannedFeeInYear,
  quarterStart,
  TARGET_KPI_LABELS,
  TARGET_KPIS,
  targetLight,
  versionAt,
  weightedOfferVolume,
  type AdjustmentCause,
  type IsoDate,
  type PlanActualMonth,
  type ProjectStatus,
  type TargetKpi,
} from '@pulse/domain';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { billedByProject } from '../lib/billing';
import { loadCore } from '../lib/core';
import { officeFigures } from '../lib/office';
import { orgUnitTarget, teamTarget } from '../lib/org';
import { loadPortfolio } from '../lib/portfolio';
import { loadProjectRow, loadProjectScope, projectPlacement, projectTarget, type ProjectScope } from '../lib/projects';
import { fteByMonth, loadFteInputs, loadForecasts, releasedSetFor, syncTeamTargets, targetSets, teamMonthValues } from '../lib/targets';
import { conflictFrom, IdParams, zDate, zText } from '../lib/validation';
import { loadCalculations } from './fees';

const YearParams = z.object({ year: z.coerce.number().int().min(2000).max(2100) });
const zMonth = z.string().regex(/^\d{4}-\d{2}-01$/);
const OFFER_STATUSES = ['offer_preparation', 'offer_submitted'];
/** Für Forecast und Akquisebedarf: beauftragte, nicht abgeschlossene Projekte */
const RUNNING: readonly ProjectStatus[] = ['commissioned', 'in_progress', 'warranty', 'paused'];

async function options(tx: Tx) {
  const [o] = await tx.select().from(schema.tenantOptions);
  return {
    green: o?.targetGreenPct ?? 0,
    red: o?.targetRedPct ?? -10,
    probPreparation: o?.offerProbPreparation ?? 10,
    probSubmitted: o?.offerProbSubmitted ?? 30,
  };
}

/** Stichtag eines Jahres: heute im laufenden Jahr, sonst Jahresende bzw. Jahresbeginn. */
function stichtagOf(year: number, today: IsoDate): IsoDate {
  if (year < Number(today.slice(0, 4))) return isoDate(`${year}-12-31`);
  if (year > Number(today.slice(0, 4))) return isoDate(`${year}-01-01`);
  return today;
}

/* 4.2.3 Angebote ---------------------------------------------------------------------------------- */

async function loadOffers(tx: Tx, scope: ProjectScope, today: IsoDate) {
  const [projects, tracking, phases, employees, o] = await inSeries(
    () => tx.select().from(schema.project).where(sql`${schema.project.status} in ('offer_preparation','offer_submitted') and ${schema.project.systemKind} is null and not ${schema.project.isOverheadProject}`),
    () => tx.select().from(schema.offerTracking),
    () => tx.select({ projectId: schema.phase.projectId, id: schema.phase.id, parentId: schema.phase.parentId, fee: schema.phase.agreedFeeCents }).from(schema.phase),
    () => tx.select({ id: schema.employee.id, shortcode: schema.employee.shortcode, userId: schema.employee.userId }).from(schema.employee),
    () => options(tx),
  );
  const parents = new Set(phases.map((p) => p.parentId).filter(Boolean));
  // 4.2.3 Angebotssumme aus der Honorarberechnung (Summe der Ansätze), sonst Honorar der Phasen
  const calcs = await loadCalculations(tx, projects.map((p) => p.id));
  return projects.map((p) => {
    const t = tracking.find((x) => x.projectId === p.id);
    // Angebotssumme des Hauptvertrags (Nachträge haben ein eigenes Angebot, 4.3)
    const own = calcs.filter((c) => c.calc.projectId === p.id && c.calc.kind === 'main');
    const amount = own.length ? own.reduce((s, c) => s + c.result.netCents, 0) : phases.filter((x) => x.projectId === p.id && !parents.has(x.id)).reduce((s, x) => s + x.fee, 0);
    const proposal = defaultProbability(p.status, { preparation: o.probPreparation, submitted: o.probSubmitted });
    const probability = t?.probabilityPct ?? String(proposal);
    const place = projectPlacement(scope, p.id, today);
    const responsible = employees.find((e) => e.id === (t?.responsibleEmployeeId ?? place.managerId));
    return {
      projectId: p.id,
      number: p.number,
      name: p.name,
      status: p.status,
      teamId: place.team?.id ?? null,
      teamName: place.team?.name ?? null,
      managerId: place.managerId,
      amountCents: amount,
      probabilityPct: probability,
      probabilityIsProposal: t?.probabilityPct == null,
      weightedCents: weightedOfferVolume([{ amountCents: amount, probabilityPct: probability }]),
      followUpDate: t?.followUpDate ?? null,
      followUpDue: t?.followUpDate ? t.followUpDate <= today : false,
      responsibleEmployeeId: t?.responsibleEmployeeId ?? null,
      responsible: responsible?.shortcode ?? null,
      responsibleUserId: responsible?.userId ?? null,
      expectedDecisionMonth: t?.expectedDecisionMonth ?? null,
      note: t?.note ?? null,
    };
  });
}

/* 9.2 Zielkontrolle -------------------------------------------------------------------------------- */

async function targetControl(req: FastifyRequest, tx: Tx, year: number) {
  const today = req.auth.today;
  const scope = await loadProjectScope(tx);
  const fteIn = await loadFteInputs(tx);
  await syncTeamTargets(tx, req.auth.tenantId, year, today, fteIn);
  const [rows, sets, values, offers, history, o] = await inSeries(
    () => tx.select().from(schema.teamMonthTarget).where(and(gte(schema.teamMonthTarget.month, `${year}-01-01`), lte(schema.teamMonthTarget.month, `${year}-12-01`))),
    () => targetSets(tx, year),
    () => teamMonthValues(tx, year, today, scope),
    () => loadOffers(tx, scope, today),
    () =>
      tx
        .select()
        .from(schema.projectStatusHistory)
        .where(and(gte(schema.projectStatusHistory.effectiveDate, `${year}-01-01`), lte(schema.projectStatusHistory.effectiveDate, `${year}-12-31`))),
    () => options(tx),
  );
  const stichtag = stichtagOf(year, today);
  const cur = monthStart(stichtag);
  const months = monthsOfYear(year);
  const org = scope.org;
  const teams = org.teams.filter((t) => !t.isOverhead && req.auth.can('targets.view', teamTarget(org, t.id)));
  const overheadProjects = new Set((await tx.select({ id: schema.project.id }).from(schema.project).where(eq(schema.project.isOverheadProject, true))).map((p) => p.id));

  const teamRows = teams.map((t) => {
    const fteRows = rows.filter((r) => r.teamId === t.id && r.kpi === 'revenue');
    const fteOf = (m: string) => fteRows.find((r) => r.month === m)?.targetFte ?? null;
    const ytdFte = fteRows.filter((r) => r.month <= cur);
    const avg = (list: typeof fteRows) => (list.length ? list.reduce((s, r) => s.plus(r.targetFte), new Decimal(0)).dividedBy(list.length) : null);
    const avgYtd = avg(ytdFte);
    const perFte = (v: number) => (avgYtd && !avgYtd.isZero() ? Math.round(v / avgYtd.toNumber()) : null);
    const kpis = Object.fromEntries(
      TARGET_KPIS.map((kpi) => {
        // seit Phase 7 für alle Kennzahlen echte Ist-Werte
        const actualAvailable = true;
        const pm: PlanActualMonth[] = months.map((m) => ({
          month: m,
          targetCents: rows.find((r) => r.teamId === t.id && r.kpi === kpi && r.month === m)?.amountCents ?? 0,
          actualCents: values.actual.get(t.id)?.[kpi]?.[m] ?? 0,
          forecastCents: kpi === 'order_intake' ? null : (values.forecast.get(t.id)?.[kpi]?.[m] ?? null),
          forecastAtQuarterStartCents: kpi === 'order_intake' ? null : (values.forecastAtQuarterStart.get(t.id)?.[kpi]?.[m] ?? null),
        }));
        const r = planActual(pm, stichtag, { withForecast: kpi !== 'order_intake' });
        return [
          kpi,
          {
            label: TARGET_KPI_LABELS[kpi],
            actualAvailable,
            months: pm.map((m) => ({ ...m, targetFte: fteOf(m.month) })),
            ...r,
            // ohne Ist (Umsatz/Zahlung bis Phase 7) sind Abweichungen und Hochrechnung nicht aussagekräftig
            ...(actualAvailable ? {} : { forecastDeviation: null }),
            targetPerFte: perFte(r.targetToDate),
            actualPerFte: actualAvailable ? perFte(r.actualToDate) : null,
            light: actualAvailable ? targetLight(r.targetDeviation, o.green, o.red) : 'none',
            expectationLight: actualAvailable ? targetLight(r.expectation, o.green, o.red) : 'none',
          },
        ];
      }),
    ) as Record<TargetKpi, unknown>;
    const teamOffers = offers.filter((x) => x.teamId === t.id);
    const decided = history.filter((h) => {
      if (overheadProjects.has(h.projectId) || (h.status !== 'commissioned' && h.status !== 'rejected') || h.effectiveDate > stichtag) return false;
      return projectPlacement(scope, h.projectId, isoDate(h.effectiveDate)).team?.id === t.id;
    });
    const won = decided.filter((h) => h.status === 'commissioned').length;
    return {
      teamId: t.id,
      teamName: t.name,
      orgUnitId: t.orgUnitId,
      avgTargetFteYtd: avgYtd?.toDecimalPlaces(2).toString() ?? null,
      avgTargetFteYear: avg(fteRows)?.toDecimalPlaces(2).toString() ?? null,
      hasTargets: fteRows.length > 0,
      kpis,
      acquisition: {
        openOffersCents: teamOffers.reduce((s, x) => s + x.amountCents, 0),
        weightedOffersCents: teamOffers.reduce((s, x) => s + x.weightedCents, 0),
        offers: teamOffers.length,
        dueFollowUps: teamOffers.filter((x) => x.followUpDue).length,
        decided: decided.length,
        won,
        hitRatePct: decided.length ? new Decimal(won).times(100).dividedBy(decided.length).toDecimalPlaces(1).toString() : null,
      },
    };
  });

  // 3.2 Nr. 4: Summe der Teamziele = Ziel der OE und des Mandanten (nur mit entsprechender Geltung)
  const sumFor = (list: typeof teamRows) =>
    Object.fromEntries(
      TARGET_KPIS.map((kpi) => {
        const pm: PlanActualMonth[] = months.map((m) => {
          const ms = list.map((tr) => (tr.kpis[kpi] as { months: PlanActualMonth[] }).months.find((x) => x.month === m)!);
          const sumOrNull = (f: (x: PlanActualMonth) => number | null) => (ms.some((x) => f(x) !== null) ? ms.reduce((s, x) => s + (f(x) ?? 0), 0) : null);
          return {
            month: m,
            targetCents: ms.reduce((s, x) => s + x.targetCents, 0),
            actualCents: ms.reduce((s, x) => s + x.actualCents, 0),
            forecastCents: sumOrNull((x) => x.forecastCents),
            forecastAtQuarterStartCents: sumOrNull((x) => x.forecastAtQuarterStartCents),
          };
        });
        const r = planActual(pm, stichtag, { withForecast: kpi !== 'order_intake' });
        const available = true;
        return [
          kpi,
          {
            ...r,
            actualAvailable: available,
            ...(available ? {} : { forecastDeviation: null }),
            light: available ? targetLight(r.targetDeviation, o.green, o.red) : 'none',
            expectationLight: available ? targetLight(r.expectation, o.green, o.red) : 'none',
          },
        ];
      }),
    );
  const totals = [];
  if (req.auth.can('targets.view', {})) totals.push({ level: 'tenant', id: 'tenant', name: 'Mandant gesamt', kpis: sumFor(teamRows) });
  for (const u of org.units) {
    const list = teamRows.filter((tr) => tr.orgUnitId === u.id);
    if (list.length && req.auth.can('targets.view', orgUnitTarget(org, u.id))) totals.push({ level: 'org_unit', id: u.id, name: u.name, kpis: sumFor(list) });
  }

  const released = sets.filter((s) => s.status === 'released');
  return {
    year,
    stichtag,
    options: { greenPct: o.green, redPct: o.red },
    released: released.length > 0,
    version: released.at(-1) ? { versionNo: released.at(-1)!.versionNo, releasedAt: released.at(-1)!.releasedAt } : null,
    teams: teamRows,
    totals,
    offers: offers.filter((x) => teams.some((t) => t.id === x.teamId)),
  };
}

/* Routen ------------------------------------------------------------------------------------------- */

const DraftBody = z
  .object({
    validFrom: zMonth.optional(),
    reason: zText(500),
    values: z.array(z.object({ teamId: z.uuid(), kpi: z.enum(TARGET_KPIS), amountPerFteCents: z.number().int().min(0).max(100_000_000_00) })).max(500),
  })
  .strict();

const ForecastBody = z
  .object({ lines: z.array(z.object({ month: zMonth, amountCents: z.number().int().min(0).max(100_000_000_00) })).max(24), note: zText(500) })
  .strict();

const OfferBody = z
  .object({
    probabilityPct: z.union([z.number().min(0).max(100), z.null()]),
    followUpDate: zDate.nullable(),
    responsibleEmployeeId: z.uuid().nullable(),
    expectedDecisionMonth: zMonth.nullable(),
    note: zText(1000),
  })
  .partial()
  .strict();

export async function targetRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /* 3 Jahresziele ---------------------------------------------------------------------------------- */

  app.get('/targets/:year', async (req) => {
    req.auth.requireAnywhere('targets.view');
    const { year } = YearParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const today = req.auth.today;
      const scope = await loadProjectScope(tx);
      const fteIn = await loadFteInputs(tx);
      await syncTeamTargets(tx, req.auth.tenantId, year, today, fteIn);
      const sets = await targetSets(tx, year);
      const draft = sets.find((s) => s.status === 'draft') ?? null;
      const latest = [...sets].reverse().find((s) => s.status === 'released') ?? null;
      const shown = draft ?? latest;
      const org = scope.org;
      const teams = org.teams.filter((t) => !t.isOverhead && t.active && req.auth.can('targets.view', teamTarget(org, t.id)));
      const months = monthsOfYear(year);
      const ftes = fteByMonth(fteIn, months);
      const stored = await tx.select().from(schema.teamMonthTarget).where(and(gte(schema.teamMonthTarget.month, `${year}-01-01`), lte(schema.teamMonthTarget.month, `${year}-12-01`)));

      // 3.3 Akquisebedarf: Umsatzziel − geplanter Honoraranteil der beauftragten Projekte des Teams
      const [projects, phases, forecasts] = await inSeries(
        () => tx.select().from(schema.project).where(sql`${schema.project.systemKind} is null`),
        () => tx.select({ projectId: schema.phase.projectId, id: schema.phase.id, parentId: schema.phase.parentId, fee: schema.phase.agreedFeeCents }).from(schema.phase),
        () => loadForecasts(tx),
      );
      const parents = new Set(phases.map((p) => p.parentId).filter(Boolean));
      const billed = await billedByProject(tx);
      const from = monthStart(today > `${year}-01-01` ? today : isoDate(`${year}-01-01`));
      const planned = new Map<string, number>();
      for (const p of projects) {
        if (!RUNNING.includes(p.status as ProjectStatus)) continue;
        const team = projectPlacement(scope, p.id, from).team?.id;
        if (!team) continue;
        const fee = phases.filter((x) => x.projectId === p.id && !parents.has(x.id)).reduce((s, x) => s + x.fee, 0) - [...(billed.get(p.id)?.values() ?? [])].reduce((a, b) => a + b, 0);
        const latestFc = versionAt(forecasts.get(p.id) ?? [], today);
        planned.set(team, (planned.get(team) ?? 0) + plannedFeeInYear({ reserveCents: fee, endDate: p.endDate ? isoDate(p.endDate) : null, forecast: latestFc?.lines ?? {} }, year, from));
      }

      const log = await tx
        .select()
        .from(schema.targetAdjustmentLog)
        .where(and(gte(schema.targetAdjustmentLog.month, `${year}-01-01`), lte(schema.targetAdjustmentLog.month, `${year}-12-01`), eq(schema.targetAdjustmentLog.kpi, 'revenue')))
        .orderBy(desc(schema.targetAdjustmentLog.at))
        .limit(200);
      const employees = await tx.select({ id: schema.employee.id, shortcode: schema.employee.shortcode }).from(schema.employee);

      return {
        year,
        canEdit: req.auth.can('targets.edit', {}),
        currentMonth: monthStart(today),
        sets: sets.map((s) => ({ id: s.id, versionNo: s.versionNo, status: s.status, validFrom: s.validFrom, reason: s.reason, releasedAt: s.releasedAt })),
        shownSetId: shown?.id ?? null,
        teams: teams.map((t) => {
          const fteMonths = months.map((m) => {
            const f = ftes.get(m)!.teams.find((x) => x.teamId === t.id)!;
            const s = stored.find((r) => r.teamId === t.id && r.month === m && r.kpi === 'revenue');
            return {
              month: m,
              operativeFte: f.operativeFte.toDecimalPlaces(2).toString(),
              overheadShare: f.overheadShare.toDecimalPlaces(2).toString(),
              targetFte: f.targetFte.toDecimalPlaces(4).toString(),
              storedFte: s?.targetFte ?? null,
              frozen: m < monthStart(today) && !!s,
            };
          });
          // für die Vorschau: festgehaltener Wert, sonst aktueller
          const fteFor = (m: (typeof fteMonths)[number]) => new Decimal(m.frozen && m.storedFte ? m.storedFte : m.targetFte);
          const avgFte = fteMonths.reduce((s, m) => s.plus(fteFor(m)), new Decimal(0)).dividedBy(12);
          const values = Object.fromEntries(
            TARGET_KPIS.map((kpi) => {
              const v = shown?.values.find((x) => x.teamId === t.id && x.kpi === kpi);
              const perFte = v?.amountPerFteCents ?? null;
              const monthly = fteMonths.map((m) => {
                const s = stored.find((r) => r.teamId === t.id && r.month === m.month && r.kpi === kpi);
                if (m.frozen && s && !draft) return s.amountCents;
                const setForMonth = draft && m.month >= draft.validFrom ? draft : releasedSetFor(sets, m.month);
                const pf = setForMonth?.values.find((x) => x.teamId === t.id && x.kpi === kpi)?.amountPerFteCents;
                return m.frozen && s ? s.amountCents : pf === undefined ? 0 : monthlyTargetCents(pf, fteFor(m).toDecimalPlaces(4));
              });
              return [kpi, { perFteCents: perFte, yearCents: monthly.reduce((a, b) => a + b, 0), monthly }];
            }),
          ) as Record<TargetKpi, { perFteCents: number | null; yearCents: number; monthly: number[] }>;
          const plan = planned.get(t.id) ?? 0;
          const need = acquisitionNeed(values.revenue.yearCents, plan, avgFte);
          return {
            teamId: t.id,
            teamName: t.name,
            orgUnitId: t.orgUnitId,
            avgTargetFte: avgFte.toDecimalPlaces(2).toString(),
            fteMonths,
            values,
            acquisition: { revenueTargetCents: values.revenue.yearCents, plannedFeeCents: plan, needCents: need.needCents, proposalPerFteCents: need.perFteCents },
          };
        }),
        log: log
          .filter((l) => teams.some((t) => t.id === l.teamId))
          .map((l) => ({
            at: l.at,
            month: l.month,
            teamName: org.teams.find((t) => t.id === l.teamId)?.name ?? '',
            cause: l.cause,
            causeLabel: ADJUSTMENT_CAUSE_LABELS[l.cause as AdjustmentCause],
            employee: employees.find((e) => e.id === l.employeeId)?.shortcode ?? null,
            oldFte: l.oldFte,
            newFte: l.newFte,
            oldAmountCents: l.oldAmountCents,
            newAmountCents: l.newAmountCents,
          })),
      };
    });
  });

  /** Entwurf anlegen/ändern; ab Version 2 gilt er ab einem Monat (frühestens dem laufenden) und braucht eine Begründung. */
  app.put('/targets/:year/draft', async (req) => {
    req.auth.require('targets.edit', {});
    const { year } = YearParams.parse(req.params);
    const body = DraftBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const sets = await targetSets(tx, year);
      let draft = sets.find((s) => s.status === 'draft');
      const current = monthStart(req.auth.today);
      const yearStart = `${year}-01-01`;
      if (!draft) {
        const versionNo = (sets.at(-1)?.versionNo ?? 0) + 1;
        const validFrom = body.validFrom ?? (versionNo === 1 ? yearStart : current > yearStart ? current : yearStart);
        const [row] = await tx.insert(schema.targetSet).values({ tenantId: req.auth.tenantId, year, versionNo, validFrom, reason: body.reason ?? null }).returning();
        const prev = [...sets].reverse().find((s) => s.status === 'released');
        if (prev?.values.length) {
          await tx.insert(schema.targetPerFte).values(prev.values.map((v) => ({ tenantId: req.auth.tenantId, targetSetId: row!.id, teamId: v.teamId, kpi: v.kpi, amountPerFteCents: v.amountPerFteCents })));
        }
        draft = { ...row!, values: [] };
      } else if (body.validFrom || body.reason !== undefined) {
        await tx.update(schema.targetSet).set({ ...(body.validFrom ? { validFrom: body.validFrom } : {}), ...(body.reason !== undefined ? { reason: body.reason } : {}) }).where(eq(schema.targetSet.id, draft.id));
      }
      const validFrom = body.validFrom ?? draft.validFrom;
      if (draft.versionNo > 1 && validFrom < current) throw new HttpError(409, 'conflict', 'Eine neue Zielversion gilt frühestens ab dem laufenden Monat; abgelaufene Monate bleiben unverändert (3.2).');
      if (validFrom.slice(0, 4) !== String(year)) throw new HttpError(400, 'validation', 'Der Monat muss im Zieljahr liegen.');
      for (const v of body.values) {
        await tx
          .insert(schema.targetPerFte)
          .values({ tenantId: req.auth.tenantId, targetSetId: draft.id, teamId: v.teamId, kpi: v.kpi, amountPerFteCents: v.amountPerFteCents })
          .onConflictDoUpdate({ target: [schema.targetPerFte.tenantId, schema.targetPerFte.targetSetId, schema.targetPerFte.teamId, schema.targetPerFte.kpi], set: { amountPerFteCents: v.amountPerFteCents } });
      }
      return { ok: true, id: draft.id };
    });
  });

  app.delete('/targets/:year/draft', async (req) => {
    req.auth.require('targets.edit', {});
    const { year } = YearParams.parse(req.params);
    return req.auth.db(async (tx) => {
      await tx.delete(schema.targetSet).where(and(eq(schema.targetSet.year, year), eq(schema.targetSet.status, 'draft')));
      return { ok: true };
    });
  });

  /** 3.4 Freigabe: danach gesperrt; Monatsziele werden festgehalten. */
  app.post('/targets/:year/release', async (req) => {
    req.auth.require('targets.edit', {});
    const { year } = YearParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const sets = await targetSets(tx, year);
      const draft = sets.find((s) => s.status === 'draft');
      if (!draft) throw new HttpError(409, 'conflict', 'Kein Entwurf vorhanden.');
      if (draft.values.length === 0) throw new HttpError(409, 'conflict', 'Bitte zuerst Ziele je FTE festlegen.');
      if (draft.versionNo > 1 && !draft.reason) throw new HttpError(409, 'conflict', 'Eine neue Zielversion braucht eine Begründung (3.4).');
      if (draft.versionNo > 1 && draft.validFrom < monthStart(req.auth.today)) throw new HttpError(409, 'conflict', 'Eine neue Zielversion gilt frühestens ab dem laufenden Monat.');
      try {
        await tx.update(schema.targetSet).set({ status: 'released', releasedAt: new Date(), releasedBy: req.auth.userId }).where(eq(schema.targetSet.id, draft.id));
      } catch (e) {
        conflictFrom(e, { target_set_reason_ck: 'Eine neue Zielversion braucht eine Begründung (3.4).' });
      }
      await syncTeamTargets(tx, req.auth.tenantId, year, req.auth.today);
      return { ok: true };
    });
  });

  /* 5.6 Forecast ----------------------------------------------------------------------------------- */

  app.get('/forecast', async (req) => {
    req.auth.requireAnywhere('project.view');
    return req.auth.db(async (tx) => {
      const today = req.auth.today;
      const scope = await loadProjectScope(tx);
      const horizon = forecastHorizon(today);
      const next = nextQuarterMonths(today);
      const forecasts = await loadForecasts(tx);
      const { figures } = await loadPortfolio(tx, today);
      const rows = figures
        .filter((f) => RUNNING.includes(f.project.status as ProjectStatus) && !f.project.isOverheadProject)
        .map((f) => {
          const target = projectTarget(scope, f.project.id, today);
          return { f, target };
        })
        .filter(({ target }) => req.auth.can('forecast.edit', target) || req.auth.can('reports.view', target))
        .map(({ f, target }) => {
          const versions = forecasts.get(f.project.id) ?? [];
          const latest = versionAt(versions, today);
          const place = projectPlacement(scope, f.project.id, today);
          const hasNext = !!latest && next.some((m) => latest.lines[m] !== undefined);
          const canSeeFees = req.auth.can('fee.view', target);
          return {
            projectId: f.project.id,
            number: f.project.number,
            name: f.project.name,
            status: f.project.status,
            teamName: place.team?.name ?? null,
            manager: place.managerId,
            canEdit: req.auth.can('forecast.edit', target),
            orderReserveCents: canSeeFees ? f.totals.kpis.orderReserveCents : null,
            billableCents: canSeeFees ? f.totals.kpis.billableCents : null,
            latest: latest ? { createdOn: latest.createdOn, lines: latest.lines, note: latest.note } : null,
            versions: versions.length,
            hasNextQuarter: hasNext,
            missing: forecastMissing(today, hasNext),
          };
        })
        .sort((a, b) => (a.number < b.number ? -1 : 1));
      return { today, horizon, nextQuarter: next, quarterStart: quarterStart(today), rows };
    });
  });

  app.get('/projects/:id/forecast', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      if (!req.auth.can('project.view', projectTarget(scope, id, req.auth.today))) throw new HttpError(404, 'not_found', 'Projekt nicht gefunden.');
      const versions = (await loadForecasts(tx)).get(id) ?? [];
      return { versions: [...versions].reverse() };
    });
  });

  /** 5.6: neue Fassung (je Tag eine; eine zweite am selben Tag ersetzt die erste). Nur Monate im Horizont. */
  app.put('/projects/:id/forecast', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = ForecastBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const project = await loadProjectRow(tx, id);
      const scope = await loadProjectScope(tx);
      req.auth.require('forecast.edit', projectTarget(scope, id, req.auth.today));
      if (!RUNNING.includes(project.status as ProjectStatus) || project.isOverheadProject) throw new HttpError(409, 'conflict', 'Forecasts gibt es für beauftragte, laufende Kundenprojekte.');
      const horizon = forecastHorizon(req.auth.today);
      for (const l of body.lines) if (!horizon.includes(isoDate(l.month))) throw new HttpError(400, 'validation', `Der Monat ${l.month.slice(5, 7)}/${l.month.slice(0, 4)} liegt außerhalb des Forecast-Zeitraums.`);
      const today = req.auth.today;
      const [existing] = await tx.select().from(schema.forecastVersion).where(and(eq(schema.forecastVersion.projectId, id), eq(schema.forecastVersion.createdOn, today)));
      let versionId = existing?.id;
      if (versionId) {
        await tx.delete(schema.forecastLine).where(eq(schema.forecastLine.versionId, versionId));
        await tx.update(schema.forecastVersion).set({ note: body.note ?? null }).where(eq(schema.forecastVersion.id, versionId));
      } else {
        const [row] = await tx.insert(schema.forecastVersion).values({ tenantId: req.auth.tenantId, projectId: id, createdOn: today, note: body.note ?? null }).returning({ id: schema.forecastVersion.id });
        versionId = row!.id;
      }
      if (body.lines.length) await tx.insert(schema.forecastLine).values(body.lines.map((l) => ({ tenantId: req.auth.tenantId, versionId: versionId!, month: l.month, amountCents: l.amountCents })));
      return { ok: true };
    });
  });

  /* 4.2.3 Angebotsverfolgung ----------------------------------------------------------------------- */

  app.get('/offers', async (req) => {
    req.auth.requireAnywhere('project.view');
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      const offers = await loadOffers(tx, scope, req.auth.today);
      const me = (await tx.select({ id: schema.employee.id }).from(schema.employee).where(eq(schema.employee.userId, req.auth.userId)))[0]?.id ?? null;
      return {
        offers: offers
          .filter((o) => req.auth.can('project.view', projectTarget(scope, o.projectId, req.auth.today)))
          .map((o) => ({
            ...o,
            amountCents: req.auth.can('fee.view', projectTarget(scope, o.projectId, req.auth.today)) ? o.amountCents : null,
            weightedCents: req.auth.can('fee.view', projectTarget(scope, o.projectId, req.auth.today)) ? o.weightedCents : null,
            mine: !!me && (o.responsibleEmployeeId ? o.responsibleEmployeeId === me : o.managerId === me),
            canEdit: req.auth.can('project.edit', projectTarget(scope, o.projectId, req.auth.today)),
          })),
      };
    });
  });

  app.put('/projects/:id/offer-tracking', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = OfferBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const project = await loadProjectRow(tx, id);
      const scope = await loadProjectScope(tx);
      req.auth.require('project.edit', projectTarget(scope, id, req.auth.today));
      if (!OFFER_STATUSES.includes(project.status)) throw new HttpError(409, 'conflict', 'Angebotsverfolgung gibt es für Projekte im Angebotsstatus.');
      const values = {
        ...(body.probabilityPct !== undefined ? { probabilityPct: body.probabilityPct === null ? null : String(body.probabilityPct) } : {}),
        ...(body.followUpDate !== undefined ? { followUpDate: body.followUpDate } : {}),
        ...(body.responsibleEmployeeId !== undefined ? { responsibleEmployeeId: body.responsibleEmployeeId } : {}),
        ...(body.expectedDecisionMonth !== undefined ? { expectedDecisionMonth: body.expectedDecisionMonth } : {}),
        ...(body.note !== undefined ? { note: body.note } : {}),
      };
      await tx
        .insert(schema.offerTracking)
        .values({ tenantId: req.auth.tenantId, projectId: id, ...values })
        .onConflictDoUpdate({ target: [schema.offerTracking.tenantId, schema.offerTracking.projectId], set: values });
      return { ok: true };
    });
  });

  /* 9.2 Zielkontrolle, 9.1 Dashboard --------------------------------------------------------------- */

  app.get('/target-control/:year', async (req) => {
    req.auth.requireAnywhere('targets.view');
    const { year } = YearParams.parse(req.params);
    return req.auth.db((tx) => targetControl(req, tx, year));
  });

  /** 9.2 Detail je Team bis auf Projektebene: Auftragseingang und Forecast je Projekt und Monat. */
  app.get('/target-control/:year/teams/:teamId', async (req) => {
    const { year } = YearParams.parse(req.params);
    const { teamId } = z.object({ teamId: z.uuid() }).parse(req.params);
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      req.auth.require('targets.view', teamTarget(scope.org, teamId));
      const values = await teamMonthValues(tx, year, req.auth.today, scope);
      const projects = await tx.select({ id: schema.project.id, number: schema.project.number, name: schema.project.name, status: schema.project.status }).from(schema.project);
      const months = monthsOfYear(year);
      const rows = [...values.byProject.entries()]
        .filter(([pid]) => months.some((m) => projectPlacement(scope, pid, m).team?.id === teamId))
        .map(([pid, v]) => {
          const p = projects.find((x) => x.id === pid)!;
          const own = (rec: Record<string, number>) => Object.fromEntries(Object.entries(rec).filter(([m]) => projectPlacement(scope, pid, isoDate(m)).team?.id === teamId));
          const oi = own(v.orderIntake);
          const fc = own(v.forecast);
          return { projectId: pid, number: p.number, name: p.name, status: p.status, orderIntake: oi, forecast: fc, orderIntakeSum: Object.values(oi).reduce((a, b) => a + b, 0), forecastSum: Object.values(fc).reduce((a, b) => a + b, 0) };
        })
        .filter((r) => r.orderIntakeSum > 0 || r.forecastSum > 0)
        .sort((a, b) => (a.number < b.number ? -1 : 1));
      return { months, rows };
    });
  });

  app.get('/dashboard', async (req) => {
    const q = z.object({ from: zDate, to: zDate }).parse(req.query);
    if (q.to < q.from) throw new HttpError(400, 'validation', 'Das Ende liegt vor dem Beginn.');
    const anyReports = req.auth.subject.grants.some((g) => g.permission === 'reports.view' || g.permission === 'targets.view');
    if (!anyReports) req.auth.requireAnywhere('reports.view');
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      const fte = await loadFteInputs(tx);
      const core = await loadCore(tx);
      const all = await officeFigures(tx, isoDate(q.from), isoDate(q.to), { scope, core, fte });
      const org = scope.org;
      const office = all.filter((r) =>
        r.level === 'tenant' ? req.auth.can('reports.view', {}) : r.level === 'org_unit' ? req.auth.can('reports.view', orgUnitTarget(org, r.id)) : req.auth.can('reports.view', teamTarget(org, r.id)),
      );
      const year = Number(q.to.slice(0, 4));
      const control = req.auth.subject.grants.some((g) => g.permission === 'targets.view') ? await targetControl(req, tx, year) : null;
      return {
        from: q.from,
        to: q.to,
        office,
        control: control
          ? {
              year: control.year,
              stichtag: control.stichtag,
              released: control.released,
              teams: control.teams.map((t) => ({
                teamId: t.teamId,
                teamName: t.teamName,
                avgTargetFteYtd: t.avgTargetFteYtd,
                kpis: Object.fromEntries(
                  Object.entries(t.kpis).map(([k, v]) => {
                    const x = v as { label: string; actualAvailable: boolean; targetToDate: number; actualToDate: number; targetDeviation: unknown; yearTarget: number; projection: number; expectation: unknown; light: string; expectationLight: string };
                    return [k, { label: x.label, actualAvailable: x.actualAvailable, targetToDate: x.targetToDate, actualToDate: x.actualToDate, targetDeviation: x.targetDeviation, yearTarget: x.yearTarget, projection: x.projection, expectation: x.expectation, light: x.light, expectationLight: x.expectationLight }];
                  }),
                ),
                acquisition: t.acquisition,
              })),
              totals: control.totals,
            }
          : null,
      };
    });
  });
}

