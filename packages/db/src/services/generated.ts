/**
 * Datendienste, die API und Seed gemeinsam nutzen: automatisch gebuchte Feiertage und Abwesenheiten (2.4, 6.2),
 * Lohnkosten (2.1.3) und Kostenbuchungen (6.3) ins Hauptbuch. Abgeglichen wird nur, was sich geändert hat;
 * freigegebene Monate (6.1) und gesperrte Wirtschaftsjahre bleiben unberührt (Grundregel 2).
 */
import {
  addDays,
  assignmentAt,
  daysOfMonth,
  generatedEntries,
  holidaysFor,
  isoDate,
  monthEnd,
  monthStart,
  recurrenceDates,
  resolveHolidayRegion,
  salaryPostings,
  splitByPercent,
  spreadOverPeriod,
  type AbsenceKind,
  type IsoDate,
  type WeekMinutes,
} from '@pulse/domain';
import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { inSeries, type Tx } from '../client';
import {
  absence,
  absenceType,
  costBooking,
  costBookingSplit,
  costType,
  employee,
  employeeCategory,
  employeeTeamAssignment,
  employmentPeriod,
  orgUnit,
  posting,
  project,
  salaryPeriod,
  team,
  tenant,
  tenantOptions,
  timeEntry,
  timesheetMonth,
} from '../schema/index';

type Db = Tx;

export const SYSTEM_PROJECTS = [
  { kind: 'general_time', number: 'GZ', name: 'Gemeinzeit' },
  { kind: 'overtime_compensation', number: 'ÜA', name: 'Abwesend – Überstundenausgleich' },
  { kind: 'child_sick', number: 'KK', name: 'Abwesend – Kind krank' },
] as const;

/** Projekt, auf das eine Abwesenheitsart gebucht wird (6.1 Sonderprojekte). */
export function systemKindFor(kind: AbsenceKind): (typeof SYSTEM_PROJECTS)[number]['kind'] {
  if (kind === 'overtime_compensation') return 'overtime_compensation';
  if (kind === 'child_sick') return 'child_sick';
  return 'general_time';
}

export async function employeeSchedule(db: Db, tenantId: string, employeeId: string) {
  const periods = await db
    .select({ p: employmentPeriod, isFreelancer: employeeCategory.isFreelancer })
    .from(employmentPeriod)
    .innerJoin(employeeCategory, eq(employeeCategory.id, employmentPeriod.categoryId))
    .where(and(eq(employmentPeriod.tenantId, tenantId), eq(employmentPeriod.employeeId, employeeId)));
  return periods.map(({ p, isFreelancer }) => ({
    ...p,
    validFrom: isoDate(p.validFrom),
    validTo: p.validTo ? isoDate(p.validTo) : null,
    weekMinutes: [p.minutesMon, p.minutesTue, p.minutesWed, p.minutesThu, p.minutesFri, p.minutesSat, p.minutesSun] as WeekMinutes,
    isFreelancer,
  }));
}

/** Organisationseinheit des Mitarbeiters am Tag (über das Team, Entscheidung Phase 2). */
export async function orgUnitResolver(db: Db, tenantId: string, employeeId: string) {
  const assignments = await db
    .select({ validFrom: employeeTeamAssignment.validFrom, orgUnitId: team.orgUnitId })
    .from(employeeTeamAssignment)
    .innerJoin(team, eq(team.id, employeeTeamAssignment.teamId))
    .where(and(eq(employeeTeamAssignment.tenantId, tenantId), eq(employeeTeamAssignment.employeeId, employeeId)));
  const list = assignments.map((a) => ({ validFrom: isoDate(a.validFrom), orgUnitId: a.orgUnitId })).sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1));
  return (date: IsoDate): string | null => (assignmentAt(list, date) ?? list[0])?.orgUnitId ?? null;
}

/** Feiertagsregel am Tag: Mitarbeiter-Abweichung → OE (aufwärts) → Mandant (1.2, 2.1.2). */
export async function holidayRegionResolver(db: Db, tenantId: string) {
  const units = await db.select().from(orgUnit).where(eq(orgUnit.tenantId, tenantId));
  const [t] = await db.select().from(tenant).where(eq(tenant.id, tenantId));
  const byId = new Map(units.map((u) => [u.id, u]));
  return (orgUnitId: string | null, override: { country: string | null; region: string | null }) => {
    const chain: { country: string | null; region: string | null }[] = [override];
    let cur = orgUnitId ? byId.get(orgUnitId) : undefined;
    while (cur) {
      chain.push({ country: cur.holidayCountry, region: cur.holidayRegion });
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    chain.push({ country: t!.country, region: t!.region });
    return resolveHolidayRegion(chain);
  };
}

export async function systemProjectIds(db: Db, tenantId: string): Promise<Record<string, string>> {
  const rows = await db
    .select({ id: project.id, kind: project.systemKind })
    .from(project)
    .where(and(eq(project.tenantId, tenantId), sql`${project.systemKind} is not null`));
  return Object.fromEntries(rows.map((r) => [r.kind!, r.id]));
}

export async function isMonthApproved(db: Db, tenantId: string, employeeId: string, month: IsoDate): Promise<boolean> {
  const [row] = await db
    .select({ status: timesheetMonth.status })
    .from(timesheetMonth)
    .where(and(eq(timesheetMonth.tenantId, tenantId), eq(timesheetMonth.employeeId, employeeId), eq(timesheetMonth.month, monthStart(month))));
  return row?.status === 'approved';
}

/**
 * Feiertage und genehmigte Abwesenheiten eines Monats als Zeiteinträge abgleichen (2.4, 6.2).
 * Freigegebene Monate werden nicht verändert.
 */
export async function syncGeneratedEntries(db: Db, tenantId: string, employeeId: string, month: IsoDate): Promise<void> {
  const first = monthStart(month);
  if (await isMonthApproved(db, tenantId, employeeId, first)) return;
  const last = monthEnd(first);
  const [periods, ouAt, regionAt, systemIds, options, absences, existing] = await inSeries(
    () => employeeSchedule(db, tenantId, employeeId),
    () => orgUnitResolver(db, tenantId, employeeId),
    () => holidayRegionResolver(db, tenantId),
    () => systemProjectIds(db, tenantId),
    () => db.select().from(tenantOptions).where(eq(tenantOptions.tenantId, tenantId)),
    () => db
      .select({ a: absence, kind: absenceType.kind })
      .from(absence)
      .innerJoin(absenceType, eq(absenceType.id, absence.absenceTypeId))
      .where(and(eq(absence.tenantId, tenantId), eq(absence.employeeId, employeeId), eq(absence.status, 'approved'), lte(absence.dateFrom, last), gte(absence.dateTo, first))),
    () => db
      .select()
      .from(timeEntry)
      .where(and(eq(timeEntry.tenantId, tenantId), eq(timeEntry.employeeId, employeeId), gte(timeEntry.date, first), lte(timeEntry.date, last), inArray(timeEntry.source, ['holiday', 'absence']))));
  const opt = options[0];
  const days = daysOfMonth(first);
  // Feiertage je Tag nach der dann gültigen Regel
  const holidays = days.flatMap((d) => {
    const p = periods.find((x) => x.validFrom <= d && (x.validTo === null || d <= x.validTo));
    const region = regionAt(ouAt(d), { country: p?.holidayCountry ?? null, region: p?.holidayRegion ?? null });
    return holidaysFor(region.country, region.region, Number(d.slice(0, 4)), { halfDayDec24: opt?.halfDayDec24, halfDayDec31: opt?.halfDayDec31 }).filter((h) => h.date === d);
  });
  const desired = generatedEntries({
    days,
    periods,
    holidays,
    absences: absences.map(({ a, kind }) => ({
      id: a.id,
      kind: kind as AbsenceKind,
      dateFrom: isoDate(a.dateFrom),
      dateTo: isoDate(a.dateTo),
      halfDayStart: a.halfDayStart,
      halfDayEnd: a.halfDayEnd,
    })),
  }).map((g) => ({
    ...g,
    projectId: systemIds[g.source === 'holiday' ? 'general_time' : systemKindFor(g.absenceKind!)]!,
    remark: g.source === 'holiday' ? g.label : null,
  }));
  const key = (e: { date: string; source: string; absenceId: string | null; projectId: string; minutes: number }) =>
    `${e.date}|${e.source}|${e.absenceId ?? ''}|${e.projectId}|${e.minutes}`;
  const want = new Map(desired.map((e) => [key(e), e]));
  const have = new Map(existing.map((e) => [key({ ...e, minutes: e.durationMinutes }), e]));
  const toDelete = existing.filter((e) => !want.has(key({ ...e, minutes: e.durationMinutes }))).map((e) => e.id);
  if (toDelete.length) await db.delete(timeEntry).where(inArray(timeEntry.id, toDelete));
  const toInsert = desired.filter((e) => !have.has(key(e)));
  if (toInsert.length) {
    await db.insert(timeEntry).values(
      toInsert.map((e) => ({
        tenantId,
        employeeId,
        date: e.date,
        orgUnitId: ouAt(e.date),
        projectId: e.projectId,
        durationMinutes: e.minutes,
        source: e.source,
        absenceId: e.absenceId,
        remark: e.remark,
      })),
    );
  }
}

/* Hauptbuch -------------------------------------------------------------------------------------- */

async function replacePostings(db: Db, tenantId: string, sourceType: 'salary' | 'cost_booking', sourceId: string, rows: (typeof posting.$inferInsert)[]) {
  const existing = await db.select().from(posting).where(and(eq(posting.tenantId, tenantId), eq(posting.sourceType, sourceType), eq(posting.sourceId, sourceId)));
  const key = (p: { month: string; date: string; costTypeId: string; orgUnitId?: string | null; projectId?: string | null; phaseId?: string | null; amountCents: number; isPlanned?: boolean; isImputed?: boolean; component?: string | null }) =>
    [p.month, p.date, p.costTypeId, p.orgUnitId ?? '', p.projectId ?? '', p.phaseId ?? '', p.amountCents, p.isPlanned ?? false, p.isImputed ?? false, p.component ?? ''].join('|');
  const want = new Map(rows.map((r) => [key(r), r]));
  const have = new Set(existing.map(key));
  const toDelete = existing.filter((e) => !want.has(key(e))).map((e) => e.id);
  if (toDelete.length) await db.delete(posting).where(inArray(posting.id, toDelete));
  const toInsert = rows.filter((r) => !have.has(key(r)));
  if (toInsert.length) await db.insert(posting).values(toInsert);
}

/**
 * 2.1.3 Lohnkosten je Mitarbeiter und Monat bis einschließlich `untilMonth` (Kostenart 1000,
 * Kostenstelle = OE des Mitarbeiters; Gehalt und AG-Anteil als getrennte Komponenten für 8.1).
 */
export async function syncSalaryPostings(db: Db, tenantId: string, employeeId: string, untilMonth: IsoDate): Promise<void> {
  const periods = await db.select().from(salaryPeriod).where(and(eq(salaryPeriod.tenantId, tenantId), eq(salaryPeriod.employeeId, employeeId)));
  const [ct] = await db.select({ id: costType.id }).from(costType).where(and(eq(costType.tenantId, tenantId), eq(costType.templateNumber, 1000)));
  const ouAt = await orgUnitResolver(db, tenantId, employeeId);
  const rows = salaryPostings(
    periods.map((p) => ({ ...p, validFrom: isoDate(p.validFrom), validTo: p.validTo ? isoDate(p.validTo) : null })),
    monthStart(untilMonth),
  ).flatMap((s) => {
    const ou = ouAt(monthEnd(s.month));
    if (!ou) return [];
    return [{
      tenantId,
      month: s.month,
      date: monthEnd(s.month),
      costTypeId: ct!.id,
      orgUnitId: ou,
      employeeId,
      amountCents: s.amountCents,
      sourceType: 'salary' as const,
      sourceId: employeeId,
      component: s.component,
    }];
  });
  await replacePostings(db, tenantId, 'salary', employeeId, rows);
}

export async function syncAllSalaryPostings(db: Db, tenantId: string, untilMonth: IsoDate): Promise<void> {
  const emps = await db.select({ id: employee.id }).from(employee).where(eq(employee.tenantId, tenantId));
  for (const e of emps) await syncSalaryPostings(db, tenantId, e.id, untilMonth);
}

/** 6.3 Kostenbuchung → Hauptbuch: Datum, Bezugszeitraum oder Wiederholung, aufgeteilt auf Kostenstellen. */
export async function syncCostBookingPostings(db: Db, tenantId: string, bookingId: string): Promise<void> {
  const [b] = await db.select().from(costBooking).where(and(eq(costBooking.tenantId, tenantId), eq(costBooking.id, bookingId)));
  if (!b) {
    await replacePostings(db, tenantId, 'cost_booking', bookingId, []);
    return;
  }
  const splits = await db.select().from(costBookingSplit).where(eq(costBookingSplit.costBookingId, bookingId));
  const [ct] = await db.select().from(costType).where(eq(costType.id, b.costTypeId));
  const docDate = isoDate(b.documentDate);
  const parts: { month: IsoDate; date: IsoDate; amountCents: number }[] =
    b.mode === 'spread'
      ? spreadOverPeriod(b.amountCents, isoDate(b.periodFrom!), isoDate(b.periodTo!), b.interval as never).map((m) => ({ ...m, date: m.month }))
      : b.mode === 'recurring'
        ? recurrenceDates(docDate, b.interval as never, isoDate(b.recurrenceUntil!)).map((d) => ({ month: monthStart(d), date: d, amountCents: b.amountCents }))
        : [{ month: monthStart(docDate), date: docDate, amountCents: b.amountCents }];
  const rows: (typeof posting.$inferInsert)[] = [];
  for (const part of parts) {
    const amounts = splitByPercent(part.amountCents, splits.map((s) => s.sharePct));
    splits.forEach((s, i) => {
      if (amounts[i] === 0) return;
      rows.push({
        tenantId,
        month: part.month,
        date: part.date,
        costTypeId: b.costTypeId,
        orgUnitId: s.orgUnitId,
        projectId: s.projectId,
        phaseId: s.phaseId,
        amountCents: amounts[i]!,
        isPlanned: b.isPlanned,
        isImputed: b.isImputed || (ct?.isImputed ?? false),
        sourceType: 'cost_booking',
        sourceId: bookingId,
      });
    });
  }
  await replacePostings(db, tenantId, 'cost_booking', bookingId, rows);
}

/** Erster Tag des Folgemonats – Hilfe für Monatsbereiche. */
export const nextMonth = (m: IsoDate) => addDays(monthEnd(m), 1);
