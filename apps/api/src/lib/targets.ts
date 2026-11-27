/**
 * Kap. 3 und 8.5 aus der Datenbank: FTE-Eingaben, Festhalten der Monatsziele (abgelaufene Monate unverändert, 3.2 Nr. 3)
 * mit Protokoll der automatischen Anpassungen (3.4), Ist- und Forecast-Werte je Team und Monat.
 *
 * Ist je Team (8.5): über das Projekt, also das Team des Projektleiters zum Datum des Ereignisses.
 * Umsatz = Rechnungen der App netto nach Rechnungsdatum, Zahlungseingang = Zahlungen nach Zahlungsdatum (Phase 7).
 * Forecast-Zahlungen: Rechnungsmonat + Zahlungsziel des Auftraggebers (Rechnung zum Monatsende angenommen).
 */
import { schema, inSeries, type Tx } from '@pulse/db';
import {
  addDays,
  adjustmentCauses,
  isoDate,
  monthEnd,
  monthFte,
  monthlyTargetCents,
  monthsOfYear,
  monthStart,
  quarterStart,
  TARGET_KPIS,
  versionAt,
  Decimal,
  type FteEmployee,
  type FteTeam,
  type IsoDate,
  type MonthFte,
  type TargetKpi,
  type WeekMinutes,
} from '@pulse/domain';
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { debtorByProject, paymentsByProject } from './billing';
import { loadProjectScope, projectPlacement, type ProjectScope } from './projects';

/* FTE ------------------------------------------------------------------------------------------------ */

export interface FteInputs {
  employees: FteEmployee[];
  teams: (FteTeam & { name: string; active: boolean })[];
  standardAt: (d: IsoDate) => number;
}

export async function loadFteInputs(tx: Tx): Promise<FteInputs> {
  const [periods, assignments, teams, standards] = await inSeries(
    () =>
      tx
        .select({ p: schema.employmentPeriod, countsAs: schema.employeeCategory.countsAs })
        .from(schema.employmentPeriod)
        .innerJoin(schema.employeeCategory, eq(schema.employeeCategory.id, schema.employmentPeriod.categoryId)),
    () => tx.select().from(schema.employeeTeamAssignment),
    () => tx.select().from(schema.team).orderBy(asc(schema.team.name)),
    () => tx.select().from(schema.workTimeStandard).orderBy(asc(schema.workTimeStandard.validFrom)),
  );
  const byEmp = new Map<string, FteEmployee>();
  const get = (id: string) => {
    let e = byEmp.get(id);
    if (!e) byEmp.set(id, (e = { employeeId: id, periods: [], teams: [] }));
    return e as { employeeId: string; periods: FteEmployee['periods'][number][]; teams: FteEmployee['teams'][number][] };
  };
  for (const { p, countsAs } of periods) {
    get(p.employeeId).periods.push({
      validFrom: isoDate(p.validFrom),
      validTo: p.validTo ? isoDate(p.validTo) : null,
      weekMinutes: [p.minutesMon, p.minutesTue, p.minutesWed, p.minutesThu, p.minutesFri, p.minutesSat, p.minutesSun] as WeekMinutes,
      countsAs: countsAs as 'operative' | 'overhead' | 'none',
    });
  }
  for (const a of assignments) get(a.employeeId).teams.push({ validFrom: isoDate(a.validFrom), teamId: a.teamId });
  const std = standards.map((s) => ({ validFrom: isoDate(s.validFrom), minutes: s.weeklyMinutes }));
  return {
    employees: [...byEmp.values()],
    teams: teams.map((t) => ({ id: t.id, orgUnitId: t.orgUnitId, isOverhead: t.isOverhead, name: t.name, active: t.active })),
    standardAt: (d) => [...std].reverse().find((s) => s.validFrom <= d)?.minutes ?? std[0]?.minutes ?? 2400,
  };
}

export function fteByMonth(inputs: FteInputs, months: readonly IsoDate[]): Map<string, MonthFte> {
  return new Map(months.map((m) => [m, monthFte(m, inputs.employees, inputs.teams, inputs.standardAt)]));
}

/* Zielversionen ------------------------------------------------------------------------------------ */

export async function targetSets(tx: Tx, year: number) {
  const sets = await tx.select().from(schema.targetSet).where(eq(schema.targetSet.year, year)).orderBy(asc(schema.targetSet.versionNo));
  const values = sets.length
    ? await tx.select().from(schema.targetPerFte).where(eq(schema.targetPerFte.tenantId, sets[0]!.tenantId))
    : [];
  return sets.map((s) => ({ ...s, values: values.filter((v) => v.targetSetId === s.id) }));
}

export type TargetSetWithValues = Awaited<ReturnType<typeof targetSets>>[number];

/** Freigegebene Version, die für den Monat gilt (letzte mit gültig ab ≤ Monat). */
export function releasedSetFor(sets: readonly TargetSetWithValues[], month: IsoDate) {
  return [...sets].reverse().find((s) => s.status === 'released' && s.validFrom <= month) ?? null;
}

/**
 * 3.2 Nr. 3 / 3.4: Monatsziele festhalten. Abgelaufene Monate mit festgehaltenem Wert bleiben unverändert; laufender
 * und künftige Monate werden aus den aktuellen FTE neu berechnet. Jede Änderung wird mit Ursache protokolliert.
 */
export async function syncTeamTargets(tx: Tx, tenantId: string, year: number, today: IsoDate, inputs?: FteInputs): Promise<void> {
  const sets = await targetSets(tx, year);
  if (!sets.some((s) => s.status === 'released')) return;
  const fteIn = inputs ?? (await loadFteInputs(tx));
  const existing = await tx
    .select()
    .from(schema.teamMonthTarget)
    .where(and(gte(schema.teamMonthTarget.month, `${year}-01-01`), lte(schema.teamMonthTarget.month, `${year}-12-01`)));
  const key = (teamId: string, month: string, kpi: string) => `${teamId}|${month}|${kpi}`;
  const byKey = new Map(existing.map((r) => [key(r.teamId, r.month, r.kpi), r]));
  const current = monthStart(today);
  const months = monthsOfYear(year).filter((m) => {
    const set = releasedSetFor(sets, m);
    if (!set) return false;
    // abgelaufen und schon festgehalten → unverändert
    return !(m < current && existing.some((r) => r.month === m));
  });
  const ftes = fteByMonth(fteIn, months);
  const inserts: (typeof schema.teamMonthTarget.$inferInsert)[] = [];
  const logs: (typeof schema.targetAdjustmentLog.$inferInsert)[] = [];
  for (const m of months) {
    const set = releasedSetFor(sets, m)!;
    const f = ftes.get(m)!;
    const beforeAll = new Set(existing.filter((r) => r.month === m && r.kpi === 'revenue').flatMap((r) => Object.keys(r.composition as Record<string, string>)));
    const afterAll = new Set(f.teams.flatMap((t) => Object.keys(t.composition)));
    for (const t of f.teams) {
      for (const kpi of TARGET_KPIS) {
        const v = set.values.find((x) => x.teamId === t.teamId && x.kpi === kpi);
        if (!v) continue;
        const fte = t.targetFte.toDecimalPlaces(4);
        const amount = monthlyTargetCents(v.amountPerFteCents, fte);
        const old = byKey.get(key(t.teamId, m, kpi));
        if (!old) {
          inserts.push({ tenantId, teamId: t.teamId, month: m, kpi, targetSetId: set.id, targetFte: fte.toString(), amountCents: amount, composition: t.composition });
          continue;
        }
        const sameFte = new Decimal(old.targetFte).equals(fte);
        if (sameFte && old.amountCents === amount && old.targetSetId === set.id) continue;
        await tx
          .update(schema.teamMonthTarget)
          .set({ targetSetId: set.id, targetFte: fte.toString(), amountCents: amount, composition: t.composition, computedAt: new Date() })
          .where(eq(schema.teamMonthTarget.id, old.id));
        const causes =
          old.targetSetId !== set.id
            ? [{ cause: 'target_version' as const, employeeId: null }]
            : adjustmentCauses(old.composition as Record<string, string>, t.composition, beforeAll, afterAll);
        for (const c of causes) {
          logs.push({
            tenantId,
            teamId: t.teamId,
            month: m,
            kpi,
            cause: c.cause,
            employeeId: c.employeeId,
            targetSetId: set.id,
            oldFte: old.targetFte,
            newFte: fte.toString(),
            oldAmountCents: old.amountCents,
            newAmountCents: amount,
          });
        }
      }
    }
  }
  if (inserts.length) await tx.insert(schema.teamMonthTarget).values(inserts);
  if (logs.length) await tx.insert(schema.targetAdjustmentLog).values(logs);
}

/* Ist und Forecast je Team und Monat ---------------------------------------------------------------- */

export interface TeamMonthValues {
  /** team → kpi → month → Cent */
  actual: Map<string, Record<TargetKpi, Record<string, number>>>;
  /** aktuelle Fassung */
  forecast: Map<string, Record<'revenue' | 'payments', Record<string, number>>>;
  /** Fassung zum Quartalsbeginn des jeweiligen Monats */
  forecastAtQuarterStart: Map<string, Record<'revenue' | 'payments', Record<string, number>>>;
  /** Projekte je Team (für die Detailansicht) */
  byProject: Map<string, { orderIntake: Record<string, number>; forecast: Record<string, number> }>;
}

export async function loadForecasts(tx: Tx) {
  const [versions, lines] = await inSeries(
    () => tx.select().from(schema.forecastVersion).orderBy(asc(schema.forecastVersion.createdOn), asc(schema.forecastVersion.createdAt)),
    () => tx.select().from(schema.forecastLine),
  );
  const byProject = new Map<string, { id: string; createdOn: IsoDate; note: string | null; createdBy: string | null; lines: Record<string, number> }[]>();
  for (const v of versions) {
    const list = byProject.get(v.projectId) ?? [];
    list.push({
      id: v.id,
      createdOn: isoDate(v.createdOn),
      note: v.note,
      createdBy: v.createdBy,
      lines: Object.fromEntries(lines.filter((l) => l.versionId === v.id).map((l) => [l.month, l.amountCents])),
    });
    byProject.set(v.projectId, list);
  }
  return byProject;
}

export async function teamMonthValues(tx: Tx, year: number, today: IsoDate, scope?: ProjectScope): Promise<TeamMonthValues> {
  const sc = scope ?? (await loadProjectScope(tx));
  const [intakes, revenue, payments, projects, clients] = await inSeries(
    () => tx.select().from(schema.orderIntake).where(and(gte(schema.orderIntake.date, `${year}-01-01`), lte(schema.orderIntake.date, `${year}-12-31`))),
    // 8.5 Ist: Umsatz = Rechnungen der App netto nach Rechnungsdatum (Erlösbuchungen 7.2), Zahlungseingang nach Zahlungsdatum
    () =>
      tx
        .select({ projectId: schema.posting.projectId, date: schema.posting.date, cents: schema.posting.amountCents })
        .from(schema.posting)
        .where(and(eq(schema.posting.sourceType, 'invoice'), gte(schema.posting.date, `${year}-01-01`), lte(schema.posting.date, `${year}-12-31`))),
    () => paymentsByProject(tx, isoDate(`${year}-01-01`), isoDate(`${year}-12-31`)),
    () => debtorByProject(tx),
    () => tx.select({ id: schema.address.id, term: schema.address.paymentTermDays }).from(schema.address),
  );
  const forecasts = await loadForecasts(tx);
  const empty = () => ({ revenue: {}, payments: {}, order_intake: {} }) as Record<TargetKpi, Record<string, number>>;
  const emptyFc = () => ({ revenue: {}, payments: {} }) as Record<'revenue' | 'payments', Record<string, number>>;
  const actual = new Map<string, Record<TargetKpi, Record<string, number>>>();
  const forecast = new Map<string, Record<'revenue' | 'payments', Record<string, number>>>();
  const atQs = new Map<string, Record<'revenue' | 'payments', Record<string, number>>>();
  const byProject = new Map<string, { orderIntake: Record<string, number>; forecast: Record<string, number> }>();
  const add = (rec: Record<string, number>, m: string, v: number) => (rec[m] = (rec[m] ?? 0) + v);
  const teamOf = (projectId: string, d: IsoDate) => projectPlacement(sc, projectId, d).team?.id ?? null;
  const proj = (id: string) => {
    let p = byProject.get(id);
    if (!p) byProject.set(id, (p = { orderIntake: {}, forecast: {} }));
    return p;
  };

  for (const i of intakes) {
    const d = isoDate(i.date);
    const team = teamOf(i.projectId, d);
    if (!team) continue;
    const rec = actual.get(team) ?? empty();
    add(rec.order_intake, monthStart(d), i.amountCents);
    actual.set(team, rec);
    add(proj(i.projectId).orderIntake, monthStart(d), i.amountCents);
  }

  for (const r of revenue) {
    const d = isoDate(r.date);
    const team = teamOf(r.projectId!, d);
    if (!team) continue;
    const rec = actual.get(team) ?? empty();
    add(rec.revenue, monthStart(d), r.cents);
    actual.set(team, rec);
  }
  for (const p of payments) {
    const d = isoDate(p.date);
    const team = teamOf(p.projectId, d);
    if (!team) continue;
    const rec = actual.get(team) ?? empty();
    add(rec.payments, monthStart(d), p.amountCents);
    actual.set(team, rec);
  }

  const termOf = (projectId: string) => {
    const debtor = projects.get(projectId);
    return clients.find((c) => c.id === debtor)?.term ?? 30;
  };
  const yearStart = `${year}-01-01` as IsoDate;
  const yearEnd = `${year}-12-31` as IsoDate;
  const spread = (target: Map<string, Record<'revenue' | 'payments', Record<string, number>>>, projectId: string, lines: Record<string, number>, onlyMonths?: (m: IsoDate) => boolean) => {
    const term = termOf(projectId);
    for (const [m, amount] of Object.entries(lines)) {
      const month = isoDate(m);
      if (onlyMonths && !onlyMonths(month)) continue;
      const team = teamOf(projectId, month);
      if (!team) continue;
      const rec = target.get(team) ?? emptyFc();
      if (month >= yearStart && month <= yearEnd) add(rec.revenue, month, amount);
      const pay = monthStart(addDays(monthEnd(month), term));
      if (pay >= yearStart && pay <= yearEnd) add(rec.payments, pay, amount);
      target.set(team, rec);
    }
  };
  for (const [projectId, versions] of forecasts) {
    const latest = versionAt(versions, today);
    if (latest) {
      spread(forecast, projectId, latest.lines);
      for (const [m, a] of Object.entries(latest.lines)) if (m >= yearStart && m <= yearEnd) add(proj(projectId).forecast, m, a);
    }
    // Fassung zum Quartalsbeginn je Quartal des Jahres
    for (const qs of ['01', '04', '07', '10'].map((mm) => isoDate(`${year}-${mm}-01`))) {
      const v = versionAt(versions, qs);
      if (v) spread(atQs, projectId, v.lines, (m) => quarterStart(m) === qs);
    }
  }
  return { actual, forecast, forecastAtQuarterStart: atQs, byProject };
}
