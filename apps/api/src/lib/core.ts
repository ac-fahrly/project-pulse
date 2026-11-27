/**
 * Rechenkern-Daten (8.1/8.2): lädt die Aggregate eines Mandanten, baut das Satzbuch und bewertet alle Stunden.
 *
 * Quellen:
 * - Stunden: time_entry, je Mitarbeiter/Monat/Projekt/Phase summiert. Projektart: Gemeinzeit (Sonderprojekt GZ,
 *   dorthin buchen auch Urlaub, Feiertage, Krankheit) und Gemeinkostenprojekte = Gemeinstunden; Überstundenausgleich
 *   und „Kind krank“ zählen weder als Projekt- noch als Gemeinstunden und werden nicht bewertet; sonst Projektstunden.
 *   Das Gemeinkostenkennzeichen wird zum Zeitpunkt der Auswertung gelesen – entfällt es, sind alle Stunden neu bewertet (8.2).
 * - G und S: Lohnbuchungen im Hauptbuch (Komponenten gross / employer_social, 2.1.3).
 * - K_Sach: tatsächliche Buchungen auf Büro-Kostenstellen (OE) mit Kostenart-Typ „Sachkosten“, einschließlich
 *   kalkulatorischer Kosten, ohne „nicht im Stundensatz“ und ohne durchlaufende Posten (Entscheidung Phase 5).
 * - K_OH: Gehalt und Soziallasten der Mitarbeiter, deren Kategorie im Monat als Overhead zählt.
 * Rundungspunkt der Bewertung: je Mitarbeiter, Monat, Projekt und Phase (Satz × Stunden, kaufmännisch auf Cent).
 */
import { schema, inSeries, type Tx } from '@pulse/db';
import {
  isoDate,
  manualRateAt,
  monthEnd,
  monthStart,
  periodAt,
  RateBook,
  valueEntry,
  type EmployeeMonthData,
  type EmployeeProfile,
  type IsoDate,
  type OfficeMonthData,
  type RateSource,
  type ValuationEntry,
} from '@pulse/domain';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { loadOrg, loadTeamAssignments, teamAt, type OrgSnapshot, type TeamAssignmentRow } from './org';

export type ProjectKind = ValuationEntry['projectKind'];

export interface ValuedGroup {
  employeeId: string;
  month: IsoDate;
  projectId: string;
  phaseId: string | null;
  minutes: number;
  firstDate: IsoDate;
  lastDate: IsoDate;
  projectKind: ProjectKind;
  rateCents: number;
  rateKind: 'project' | 'employee_cost' | 'freelancer' | 'none';
  source: RateSource;
  amountCents: number;
}

export interface CoreData {
  book: RateBook;
  windowSize: number;
  valued: ValuedGroup[];
  projectKinds: Map<string, ProjectKind>;
  org: OrgSnapshot;
  teamAssignments: Map<string, TeamAssignmentRow[]>;
}

const monthExpr = (col: unknown) => sql<string>`to_char(date_trunc('month', ${col}), 'YYYY-MM-DD')`;

export function projectKindOf(p: { systemKind: string | null; isOverheadProject: boolean }): ProjectKind {
  if (p.systemKind === 'overtime_compensation' || p.systemKind === 'child_sick') return 'unvalued';
  if (p.systemKind === 'general_time' || p.isOverheadProject) return 'overhead';
  return 'project';
}

/** Lädt alles für Sätze und Bewertung; `projectIds` begrenzt nur die bewerteten Gruppen, nicht das Satzbuch. */
export async function loadCore(tx: Tx, opts: { projectIds?: readonly string[] } = {}): Promise<CoreData> {
  const te = schema.timeEntry;
  const ps = schema.posting;
  const [timeRows, projects, salaryRows, officeRows, periods, rates, freelancerRates, [options], org, teamAssignments] = await inSeries(
    () =>
      tx
        .select({
          employeeId: te.employeeId,
          month: monthExpr(te.date),
          projectId: te.projectId,
          phaseId: te.phaseId,
          minutes: sql<number>`sum(${te.durationMinutes})::int`,
          firstDate: sql<string>`to_char(min(${te.date}), 'YYYY-MM-DD')`,
          lastDate: sql<string>`to_char(max(${te.date}), 'YYYY-MM-DD')`,
        })
        .from(te)
        .groupBy(te.employeeId, monthExpr(te.date), te.projectId, te.phaseId),
    () => tx.select({ id: schema.project.id, systemKind: schema.project.systemKind, isOverheadProject: schema.project.isOverheadProject }).from(schema.project),
    () =>
      tx
        .select({ employeeId: ps.employeeId, month: monthExpr(ps.month), component: ps.component, cents: sql<number>`sum(${ps.amountCents})::bigint` })
        .from(ps)
        .where(and(eq(ps.sourceType, 'salary'), eq(ps.isPlanned, false)))
        .groupBy(ps.employeeId, monthExpr(ps.month), ps.component),
    () =>
      tx
        .select({ month: monthExpr(ps.month), cents: sql<number>`sum(${ps.amountCents})::bigint` })
        .from(ps)
        .innerJoin(schema.costType, eq(schema.costType.id, ps.costTypeId))
        .where(
          and(
            eq(ps.sourceType, 'cost_booking'),
            eq(ps.isPlanned, false),
            isNotNull(ps.orgUnitId),
            eq(schema.costType.kpiType, 'material'),
            eq(schema.costType.excludedFromRate, false),
            eq(schema.costType.isPassThrough, false),
          ),
        )
        .groupBy(monthExpr(ps.month)),
    () =>
      tx
        .select({ p: schema.employmentPeriod, countsAs: schema.employeeCategory.countsAs, isFreelancer: schema.employeeCategory.isFreelancer })
        .from(schema.employmentPeriod)
        .innerJoin(schema.employeeCategory, eq(schema.employeeCategory.id, schema.employmentPeriod.categoryId)),
    () => tx.select().from(schema.hourlyRate),
    () => tx.select().from(schema.freelancerRatePeriod),
    () => tx.select({ rateWindowMonths: schema.tenantOptions.rateWindowMonths }).from(schema.tenantOptions),
    () => loadOrg(tx),
    () => loadTeamAssignments(tx),
  );
  const windowSize = options?.rateWindowMonths ?? 3;

  const projectKinds = new Map(projects.map((p) => [p.id, projectKindOf(p)]));

  // Profile je Mitarbeiter
  const byEmployee = new Map<string, typeof periods>();
  for (const row of periods) byEmployee.set(row.p.employeeId, [...(byEmployee.get(row.p.employeeId) ?? []), row]);
  const ratesByEmployee = new Map<string, typeof rates>();
  for (const r of rates) ratesByEmployee.set(r.employeeId, [...(ratesByEmployee.get(r.employeeId) ?? []), r]);
  const flByEmployee = new Map<string, typeof freelancerRates>();
  for (const r of freelancerRates) flByEmployee.set(r.employeeId, [...(flByEmployee.get(r.employeeId) ?? []), r]);
  const iso = (v: string | null) => (v ? isoDate(v) : null);

  const orgUnitAt = (employeeId: string, month: IsoDate) => {
    const teamId = teamAt(teamAssignments.get(employeeId), monthEnd(month));
    return org.teams.find((t) => t.id === teamId)?.orgUnitId ?? null;
  };
  const employeeIds = new Set([...byEmployee.keys(), ...timeRows.map((r) => r.employeeId)]);
  const profiles: EmployeeProfile[] = [...employeeIds].map((employeeId) => {
    const list = (byEmployee.get(employeeId) ?? []).map((r) => ({ ...r, validFrom: isoDate(r.p.validFrom), validTo: iso(r.p.validTo) }));
    const first = list.reduce<IsoDate | null>((m, r) => (m === null || r.validFrom < m ? r.validFrom : m), null);
    const manual = (ratesByEmployee.get(employeeId) ?? []).map((r) => ({ ...r, validFrom: isoDate(r.validFrom), validTo: iso(r.validTo) }));
    const fl = (flByEmployee.get(employeeId) ?? []).map((r) => ({ ...r, validFrom: isoDate(r.validFrom), validTo: iso(r.validTo) }));
    return {
      employeeId,
      firstMonth: first ? monthStart(first) : null,
      kindAt: (month) => {
        // Kategorie des im Monat zuletzt beginnenden Beschäftigungszeitraums
        const end = monthEnd(month);
        const hit = list.filter((r) => r.validFrom <= end && (r.validTo === null || r.validTo >= month)).sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0];
        if (!hit) return 'none';
        return hit.isFreelancer ? 'freelancer' : (hit.countsAs as 'operative' | 'overhead' | 'none');
      },
      orgUnitAt: (month) => orgUnitAt(employeeId, month),
      manualRateAt: (kind, month) => {
        const ou = orgUnitAt(employeeId, month);
        return manualRateAt(manual, kind, monthEnd(month), ou ? org.pathOf(ou) : []);
      },
      freelancerRateAt: (month) => {
        const hit = periodAt(fl, monthEnd(month)) ?? periodAt(fl, month);
        return hit ? { rateCents: hit.agreedRateCents, addOverheadShare: hit.addOverheadShare } : null;
      },
    } satisfies EmployeeProfile;
  });
  const profileById = new Map(profiles.map((p) => [p.employeeId, p]));

  // Aggregate je Mitarbeiter und Monat
  const empMonth = new Map<string, EmployeeMonthData>();
  const get = (employeeId: string, month: IsoDate) => {
    const key = `${employeeId}|${month}`;
    let d = empMonth.get(key);
    if (!d) {
      d = { employeeId, month, projectMinutes: 0, overheadMinutes: 0, grossCents: 0, socialCents: 0 };
      empMonth.set(key, d);
    }
    return d;
  };
  const office = new Map<string, OfficeMonthData>();
  const getOffice = (month: IsoDate) => {
    let o = office.get(month);
    if (!o) {
      o = { month, materialCents: 0, overheadSalaryCents: 0, totalProjectMinutes: 0 };
      office.set(month, o);
    }
    return o;
  };
  for (const r of timeRows) {
    const kind = projectKinds.get(r.projectId) ?? 'project';
    const month = isoDate(r.month);
    if (kind === 'project') {
      get(r.employeeId, month).projectMinutes += r.minutes;
      getOffice(month).totalProjectMinutes += r.minutes;
    } else if (kind === 'overhead') {
      get(r.employeeId, month).overheadMinutes += r.minutes;
    }
  }
  for (const r of salaryRows) {
    if (!r.employeeId) continue;
    const month = isoDate(r.month);
    const cents = -Number(r.cents);
    const d = get(r.employeeId, month);
    if (r.component === 'gross') d.grossCents += cents;
    else d.socialCents += cents;
    if (profileById.get(r.employeeId)?.kindAt(month) === 'overhead') getOffice(month).overheadSalaryCents += cents;
  }
  for (const r of officeRows) getOffice(isoDate(r.month)).materialCents += -Number(r.cents);

  const book = new RateBook([...empMonth.values()], [...office.values()], profiles, windowSize);

  const only = opts.projectIds ? new Set(opts.projectIds) : null;
  const valued: ValuedGroup[] = timeRows
    .filter((r) => !only || only.has(r.projectId))
    .map((r) => {
      const projectKind = projectKinds.get(r.projectId) ?? 'project';
      const month = isoDate(r.month);
      const v = valueEntry(book, { employeeId: r.employeeId, date: month, minutes: r.minutes, projectId: r.projectId, projectKind });
      return {
        employeeId: r.employeeId,
        month,
        projectId: r.projectId,
        phaseId: r.phaseId,
        minutes: r.minutes,
        firstDate: isoDate(r.firstDate),
        lastDate: isoDate(r.lastDate),
        projectKind,
        ...v,
      };
    });

  return { book, windowSize, valued, projectKinds, org, teamAssignments };
}
