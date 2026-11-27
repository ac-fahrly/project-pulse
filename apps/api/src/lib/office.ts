/**
 * 8.4 Bürokennzahlen: Basisgrößen je Ebene (Mandant, Organisationseinheit, Team) für einen Zeitraum.
 *
 * - Kosten: tatsächliche Buchungen im Hauptbuch (nicht geplant), ohne durchlaufende Posten und ohne Erlöse;
 *   Kostenstelle OE direkt, Projekt über das Team des Projektleiters zum Buchungsmonat. Nur ab OE (Gemeinkosten
 *   werden nicht auf Teams umgelegt).
 * - Einzelkosten: direkte Projektkosten + Gehaltsanteil der Projektstunden = Projektstunden × Mitarbeiterkostensatz,
 *   freie Mitarbeiter mit vereinbartem Satz ohne Zuschlag (Entscheidung Phase 6).
 * - Stunden: nach dem Team des Mitarbeiters; Gesamtstunden = Projekt- + Gemeinstunden (ohne Überstundenausgleich und
 *   „Kind krank“, wie 8.1).
 * - FTE: Durchschnitt der Monate im Zeitraum; Team = Ziel-FTE, OE = operative + Overhead-FTE der OE.
 * - Umsatz: Rechnungen der App netto nach Rechnungsdatum; Zahlungseingang nach Zahlungsdatum (brutto); Auszahlungen:
 *   tatsächliche, nicht kalkulatorische Kosten (netto, ohne Umsatzsteuer-Zahllast); Cashflow erst ab OE.
 */
import { schema, inSeries, type Tx } from '@pulse/db';
import {
  addMonths,
  Decimal,
  isoDate,
  monthEnd,
  monthStart,
  officeKpis,
  type DecimalValue,
  type IsoDate,
  type OfficeBase,
  type ProgressMode,
} from '@pulse/domain';
import { and, eq, gte, isNotNull, lte, sql } from 'drizzle-orm';
import { loadCore, type CoreData } from './core';
import { paymentsByProject } from './billing';
import { teamAt } from './org';
import { buildPhaseView, loadProjectScope, projectPlacement, type ProjectScope } from './projects';
import { fteByMonth, loadFteInputs, type FteInputs } from './targets';

export type Level = 'tenant' | 'org_unit' | 'team';

export interface OfficeRow {
  level: Level;
  id: string;
  name: string;
  base: Omit<OfficeBase, 'fte'> & { fte: string };
  kpis: ReturnType<typeof officeKpis>;
  measures: { key: string; name: string; unit: string; hoursPerUnit: string }[];
}

export function monthsBetween(from: IsoDate, to: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  for (let m = monthStart(from); m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

export async function officeFigures(
  tx: Tx,
  from: IsoDate,
  to: IsoDate,
  opts: { scope?: ProjectScope; core?: CoreData; fte?: FteInputs } = {},
): Promise<OfficeRow[]> {
  const scope = opts.scope ?? (await loadProjectScope(tx));
  const core = opts.core ?? (await loadCore(tx));
  const fteIn = opts.fte ?? (await loadFteInputs(tx));
  const org = scope.org;
  const ps = schema.posting;
  const monthExpr = sql<string>`to_char(${ps.month}, 'YYYY-MM-DD')`;
  const [postings, intakes, history, projects, phases, progress, measures, measureTypes] = await inSeries(
    () =>
      tx
        .select({
          orgUnitId: ps.orgUnitId,
          projectId: ps.projectId,
          month: monthExpr,
          kpi: schema.costType.kpiType,
          imputed: ps.isImputed,
          cents: sql<number>`sum(${ps.amountCents})::bigint`,
        })
        .from(ps)
        .innerJoin(schema.costType, eq(schema.costType.id, ps.costTypeId))
        .where(and(eq(ps.isPlanned, false), eq(schema.costType.isPassThrough, false), gte(ps.date, from), lte(ps.date, to)))
        .groupBy(ps.orgUnitId, ps.projectId, monthExpr, schema.costType.kpiType, ps.isImputed),
    () => tx.select().from(schema.orderIntake).where(and(gte(schema.orderIntake.date, from), lte(schema.orderIntake.date, to))),
    () => tx.select().from(schema.projectStatusHistory).where(and(gte(schema.projectStatusHistory.effectiveDate, from), lte(schema.projectStatusHistory.effectiveDate, to))),
    () => tx.select().from(schema.project).where(sql`${schema.project.systemKind} is null`),
    () => tx.select().from(schema.phase),
    () =>
      tx
        .select({ projectId: schema.progressEntry.projectId, phaseId: schema.progressEntry.phaseId, progressPct: schema.progressEntry.progressPct, date: schema.progressEntry.date })
        .from(schema.progressEntry)
        .orderBy(sql`${schema.progressEntry.date} desc, ${schema.progressEntry.createdAt} desc`),
    () => tx.select().from(schema.projectMeasure).where(isNotNull(schema.projectMeasure.value)),
    () => tx.select().from(schema.measureTypeTemplate),
  );

  const months = monthsBetween(from, to);
  const ftes = fteByMonth(fteIn, months);
  const teamById = new Map(org.teams.map((t) => [t.id, t]));
  const ouOfTeam = (teamId: string | null) => (teamId ? (teamById.get(teamId)?.orgUnitId ?? null) : null);
  const projectTeam = (projectId: string, d: IsoDate) => projectPlacement(scope, projectId, d).team?.id ?? null;
  const empTeam = (employeeId: string, d: IsoDate) => teamAt(scope.teamAssignments.get(employeeId), d);

  // Akkus je Ebene
  type Acc = {
    orderIntake: number;
    revenue: number;
    payments: number;
    payouts: number;
    totalCosts: number;
    laborCosts: number;
    directCosts: number;
    subcontractor: number;
    earned: number;
    projectMinutes: number;
    totalMinutes: number;
    fte: DecimalValue;
    decided: number;
    won: number;
  };
  const accs = new Map<string, Acc>();
  const acc = (k: string) => {
    let a = accs.get(k);
    if (!a) accs.set(k, (a = { orderIntake: 0, revenue: 0, payments: 0, payouts: 0, totalCosts: 0, laborCosts: 0, directCosts: 0, subcontractor: 0, earned: 0, projectMinutes: 0, totalMinutes: 0, fte: new Decimal(0), decided: 0, won: 0 }));
    return a;
  };
  /** Wert auf Team, OE und Mandant buchen (Team nur, wenn bekannt) */
  const book = (teamId: string | null, orgUnitId: string | null, f: (a: Acc) => void) => {
    f(acc('tenant'));
    if (orgUnitId) f(acc(`ou:${orgUnitId}`));
    if (teamId) f(acc(`team:${teamId}`));
  };

  for (const p of postings) {
    const cents = Number(p.cents);
    const team = p.projectId ? projectTeam(p.projectId, monthEnd(isoDate(p.month))) : null;
    const ou = p.orgUnitId ?? ouOfTeam(team);
    if (p.kpi === 'revenue') {
      // 8.4 Umsatz: Rechnungen der App netto (Erlösbuchungen 7.2), über das Team des Projektleiters
      book(team, ou, (a) => (a.revenue += cents));
      continue;
    }
    book(null, ou, (a) => {
      // Auszahlungen (Cashflow): tatsächliche, nicht kalkulatorische Kosten, netto
      if (!p.imputed) a.payouts += cents;
      a.totalCosts += cents;
      if (p.kpi === 'personnel') a.laborCosts += cents;
      if (p.kpi === 'subcontractor') a.subcontractor += cents;
      if (p.projectId) a.directCosts += cents;
    });
  }

  // Stunden und Gehaltsanteil der Projektstunden
  for (const g of core.valued) {
    if (g.month < monthStart(from) || g.month > to) continue;
    if (g.projectKind === 'unvalued') continue;
    const d = monthEnd(g.month);
    const et = empTeam(g.employeeId, d);
    book(et, ouOfTeam(et), (a) => {
      a.totalMinutes += g.minutes;
      if (g.projectKind === 'project') a.projectMinutes += g.minutes;
    });
    if (g.projectKind === 'project') {
      const rate = core.book.effective(g.employeeId, 'employee_cost', g.month).rateCents ?? 0;
      const cents = -Math.round((rate * g.minutes) / 60);
      book(null, ouOfTeam(projectTeam(g.projectId, d)), (a) => (a.directCosts += cents));
    }
  }

  for (const pay of await paymentsByProject(tx, from, to)) {
    const t = projectTeam(pay.projectId, isoDate(pay.date));
    book(t, ouOfTeam(t), (a) => (a.payments += pay.amountCents));
  }

  for (const i of intakes) {
    const t = projectTeam(i.projectId, isoDate(i.date));
    book(t, ouOfTeam(t), (a) => (a.orderIntake += i.amountCents));
  }
  const overheadProjects = new Set(projects.filter((p) => p.isOverheadProject).map((p) => p.id));
  for (const h of history) {
    if (overheadProjects.has(h.projectId) || (h.status !== 'commissioned' && h.status !== 'rejected')) continue;
    const t = projectTeam(h.projectId, isoDate(h.effectiveDate));
    book(t, ouOfTeam(t), (a) => {
      a.decided += 1;
      if (h.status === 'commissioned') a.won += 1;
    });
  }

  // Veränderung der erbrachten Leistung im Zeitraum
  const before = isoDate(new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10));
  for (const p of projects) {
    if (p.isOverheadProject) continue;
    const ph = phases.filter((x) => x.projectId === p.id);
    if (ph.length === 0) continue;
    const prog = progress.filter((x) => x.projectId === p.id);
    const earnedAt = (d: IsoDate) => buildPhaseView(ph, prog.filter((x) => x.date <= d), [], p.progressMode as ProgressMode).totals.earnedValueCents ?? 0;
    const change = earnedAt(to) - earnedAt(before);
    if (change === 0) continue;
    const t = projectTeam(p.id, to);
    book(t, ouOfTeam(t), (a) => (a.earned += change));
  }

  // FTE: Durchschnitt der Monate
  const n = months.length || 1;
  for (const f of ftes.values()) {
    for (const t of f.teams) if (!teamById.get(t.teamId)?.isOverhead) acc(`team:${t.teamId}`).fte = acc(`team:${t.teamId}`).fte.plus(t.targetFte.dividedBy(n));
    for (const o of f.orgUnits) {
      const v = o.operativeFte.plus(o.overheadFte).dividedBy(n);
      acc(`ou:${o.orgUnitId}`).fte = acc(`ou:${o.orgUnitId}`).fte.plus(v);
      acc('tenant').fte = acc('tenant').fte.plus(v);
    }
  }

  // Aufwand je Messgröße: alle Projektstunden der Projekte mit Messgröße / Σ Einheiten
  const projectMinutesAll = new Map<string, number>();
  for (const g of core.valued) if (g.projectKind === 'project') projectMinutesAll.set(g.projectId, (projectMinutesAll.get(g.projectId) ?? 0) + g.minutes);
  const measureFor = (filter: (projectId: string) => boolean) =>
    measureTypes
      .map((mt) => {
        const ms = measures.filter((m) => m.measureKey === mt.key && filter(m.projectId) && (projectMinutesAll.get(m.projectId) ?? 0) > 0);
        const units = ms.reduce((s, m) => s.plus(m.value), new Decimal(0));
        const minutes = ms.reduce((s, m) => s + (projectMinutesAll.get(m.projectId) ?? 0), 0);
        return units.isZero() ? null : { key: mt.key, name: mt.name, unit: mt.unit, hoursPerUnit: new Decimal(minutes).dividedBy(60).dividedBy(units).toDecimalPlaces(3).toString() };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

  const toRow = (level: Level, id: string, name: string, k: string, measureFilter: (projectId: string) => boolean): OfficeRow => {
    const a = acc(k);
    const teamLevel = level === 'team';
    const base: OfficeBase = {
      orderIntakeCents: a.orderIntake,
      revenueCents: a.revenue,
      paymentsCents: a.payments,
      payoutsCents: teamLevel ? null : a.payouts,
      totalCostsCents: teamLevel ? null : a.totalCosts,
      laborCostsCents: teamLevel ? null : a.laborCosts,
      directCostsCents: teamLevel ? null : a.directCosts,
      subcontractorCostsCents: teamLevel ? null : a.subcontractor,
      earnedValueChangeCents: a.earned,
      projectMinutes: a.projectMinutes,
      totalMinutes: a.totalMinutes,
      fte: a.fte,
      decidedOffers: a.decided,
      wonOffers: a.won,
    };
    return { level, id, name, base: { ...base, fte: a.fte.toDecimalPlaces(2).toString() }, kpis: officeKpis(base), measures: teamLevel ? [] : measureFor(measureFilter) };
  };

  const projOu = (projectId: string) => ouOfTeam(projectTeam(projectId, to));
  const rows: OfficeRow[] = [toRow('tenant', 'tenant', 'Mandant gesamt', 'tenant', () => true)];
  for (const u of org.units) {
    if (!fteIn.teams.some((t) => t.orgUnitId === u.id)) continue;
    rows.push(toRow('org_unit', u.id, u.name, `ou:${u.id}`, (pid) => projOu(pid) === u.id));
  }
  for (const t of org.teams) if (!t.isOverhead && t.active) rows.push(toRow('team', t.id, t.name, `team:${t.id}`, () => false));
  return rows;
}

