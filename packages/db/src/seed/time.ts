/**
 * Demo-Erfassung (Phase 4/5): Zeiten Juni–September 2026 als Monatssummen, Oktober/November tageweise auf die Demo-Projekte, Abwesenheiten
 * (genehmigt und beantragt), Monatsfreigaben, Kostenbuchungen und Lohnkosten im Hauptbuch.
 * Enthält bewusst einen Arbeitszeitverstoß (JN am 18.11.) und eine Lücke (JN am 20.11.).
 */
import { addDays, holidaysFor, isoDate, monthEnd, monthStart, type IsoDate } from '@pulse/domain';
import { and, eq } from 'drizzle-orm';
import type { Tx } from '../client';
import {
  absence,
  absenceType,
  activity,
  costBooking,
  costBookingSplit,
  costType,
  employee,
  orgUnit,
  phase,
  project,
  timeEntry,
  timesheetEvent,
  timesheetMonth,
} from '../schema/index';
import { orgUnitResolver, syncAllSalaryPostings, syncCostBookingPostings, syncGeneratedEntries } from '../services/generated';

interface Slot {
  project: string;
  phase: string | null;
  activity: string;
}

interface Plan {
  weekdays: number[];
  /** Zuordnung je Zeitraum: gilt ab `from` (aufsteigend) */
  slots: { from: string; slots: [Slot, Slot] }[];
}

const s = (project: string, phase: string | null, activity: string): Slot => ({ project, phase, activity });

const PLAN: Record<string, Plan> = {
  TW: { weekdays: [1, 2, 3, 4, 5], slots: [{ from: '2026-06-01', slots: [s('2026-001', 'LP5', 'Ausführungsplanung'), s('2026-001', 'LP4', 'Genehmigungsplanung')] }, { from: '2026-08-01', slots: [s('2026-001', 'LP5', 'Ausführungsplanung'), s('2026-003', 'LP2', 'Entwurf')] }] },
  JN: { weekdays: [1, 2, 3, 4, 5], slots: [{ from: '2026-06-01', slots: [s('2026-002', 'LP3', 'Entwurf'), s('2026-002', 'LP4', 'Genehmigungsplanung')] }] },
  LB: { weekdays: [1, 2, 3, 4], slots: [{ from: '2026-06-01', slots: [s('2026-001', 'LP4', 'Genehmigungsplanung'), s('2026-001', 'LP3', 'Entwurf')] }, { from: '2026-08-01', slots: [s('2026-001', 'LP4', 'Genehmigungsplanung'), s('2026-003', 'LP1', 'Besprechung')] }] },
  FK: { weekdays: [1, 2, 3, 4, 5], slots: [{ from: '2026-06-01', slots: [s('2026-001', 'LP5', 'Ausführungsplanung'), s('2026-001', 'LP3', 'Entwurf')] }] },
  SK: { weekdays: [1, 2, 3, 4, 5], slots: [{ from: '2026-06-01', slots: [s('2026-004', 'LP3', 'Entwurf'), s('2026-004', 'LP4', 'Besprechung')] }] },
  MZ: { weekdays: [1, 2, 3, 4, 5], slots: [{ from: '2026-06-01', slots: [s('2026-004', 'LP3', 'Entwurf'), s('2026-004', 'LP5', 'Ausführungsplanung')] }] },
  EH: { weekdays: [1, 2, 3, 4, 5], slots: [{ from: '2026-06-01', slots: [s('9001', null, 'Dokumentation'), s('9001', null, 'Besprechung')] }] },
  // Phase 5: weitere Mitarbeiter, damit die Sätze (8.1) über das ganze Büro rechnen
  AS: { weekdays: [1, 2, 3, 4, 5], slots: [{ from: '2026-06-01', slots: [s('2025-014', 'LP8', 'Objektüberwachung'), s('9000', null, 'Besprechung')] }, { from: '2026-10-01', slots: [s('2026-005', 'LP1', 'Besprechung'), s('9000', null, 'Besprechung')] }] },
  PR: { weekdays: [1, 2, 3, 4, 5], slots: [{ from: '2026-06-01', slots: [s('2025-014', 'LP8', 'Objektüberwachung'), s('2025-014', 'LP9', 'Dokumentation')] }, { from: '2026-10-01', slots: [s('2026-005', 'LP1', 'Besprechung'), s('2026-002', 'LP3', 'Entwurf')] }] },
  DF: { weekdays: [1, 2], slots: [{ from: '2026-06-01', slots: [s('2026-001', 'LP5', 'Ausführungsplanung'), s('2026-001', 'LP5', 'Ausführungsplanung')] }] },
};

const slotsAt = (plan: Plan, d: string) => [...plan.slots].reverse().find((x) => x.from <= d)!.slots;

/** Juni–September als nachgetragene Monatssummen (6.1), ab Oktober tageweise. */
const HISTORY_FROM = isoDate('2026-06-01');
const FROM = isoDate('2026-10-01');
const TO = isoDate('2026-11-23');

export async function seedTime(tx: Tx, tenantId: string): Promise<void> {
  const emps = await tx.select().from(employee).where(eq(employee.tenantId, tenantId));
  const empId = (sc: string) => emps.find((e) => e.shortcode === sc)!.id;
  const projects = await tx.select().from(project).where(eq(project.tenantId, tenantId));
  const phases = await tx.select().from(phase).where(eq(phase.tenantId, tenantId));
  const activities = await tx.select().from(activity).where(eq(activity.tenantId, tenantId));
  const types = await tx.select().from(absenceType).where(eq(absenceType.tenantId, tenantId));
  const typeId = (key: string) => types.find((t) => t.systemKey === key)!.id;
  const pid = (n: string) => projects.find((p) => p.number === n)!.id;
  const phid = (n: string, code: string | null) => (code ? phases.find((p) => p.projectId === pid(n) && p.code === code)!.id : null);
  const aid = (name: string) => activities.find((a) => a.name === name && a.orgUnitId === null && a.projectId === null)?.id ?? null;

  // 6.2 Abwesenheiten
  const absences: (typeof absence.$inferInsert)[] = [
    { tenantId, employeeId: empId('JN'), absenceTypeId: typeId('vacation'), dateFrom: '2026-10-19', dateTo: '2026-10-23', status: 'approved', comment: 'Herbsturlaub' },
    { tenantId, employeeId: empId('TW'), absenceTypeId: typeId('sick'), dateFrom: '2026-11-09', dateTo: '2026-11-10', status: 'approved' },
    { tenantId, employeeId: empId('FK'), absenceTypeId: typeId('training'), dateFrom: '2026-11-12', dateTo: '2026-11-12', status: 'approved', comment: 'BIM-Schulung' },
    { tenantId, employeeId: empId('LB'), absenceTypeId: typeId('vacation'), dateFrom: '2026-12-21', dateTo: '2026-12-23', status: 'requested' },
    { tenantId, employeeId: empId('MZ'), absenceTypeId: typeId('vacation'), dateFrom: '2026-11-30', dateTo: '2026-12-04', status: 'requested' },
    { tenantId, employeeId: empId('SK'), absenceTypeId: typeId('vacation'), dateFrom: '2026-12-28', dateTo: '2026-12-30', status: 'approved' },
    // Sommerurlaub (Gemeinstunden für 8.1)
    { tenantId, employeeId: empId('TW'), absenceTypeId: typeId('vacation'), dateFrom: '2026-08-10', dateTo: '2026-08-21', status: 'approved', comment: 'Sommerurlaub' },
    { tenantId, employeeId: empId('FK'), absenceTypeId: typeId('vacation'), dateFrom: '2026-08-03', dateTo: '2026-08-14', status: 'approved', comment: 'Sommerurlaub' },
    { tenantId, employeeId: empId('LB'), absenceTypeId: typeId('vacation'), dateFrom: '2026-07-27', dateTo: '2026-07-30', status: 'approved', comment: 'Sommerurlaub' },
    { tenantId, employeeId: empId('SK'), absenceTypeId: typeId('vacation'), dateFrom: '2026-08-17', dateTo: '2026-08-28', status: 'approved', comment: 'Sommerurlaub' },
    { tenantId, employeeId: empId('MZ'), absenceTypeId: typeId('vacation'), dateFrom: '2026-07-13', dateTo: '2026-07-24', status: 'approved', comment: 'Sommerurlaub' },
    { tenantId, employeeId: empId('JN'), absenceTypeId: typeId('vacation'), dateFrom: '2026-08-24', dateTo: '2026-08-28', status: 'approved', comment: 'Sommerurlaub' },
    { tenantId, employeeId: empId('AS'), absenceTypeId: typeId('vacation'), dateFrom: '2026-09-07', dateTo: '2026-09-18', status: 'approved', comment: 'Sommerurlaub' },
    { tenantId, employeeId: empId('PR'), absenceTypeId: typeId('vacation'), dateFrom: '2026-07-06', dateTo: '2026-07-17', status: 'approved', comment: 'Sommerurlaub' },
    { tenantId, employeeId: empId('EH'), absenceTypeId: typeId('vacation'), dateFrom: '2026-08-03', dateTo: '2026-08-07', status: 'approved', comment: 'Sommerurlaub' },
  ];
  await tx.insert(absence).values(absences);
  const blocked = new Set(absences.filter((a) => a.status === 'approved').flatMap((a) => {
    const out: string[] = [];
    for (let d = isoDate(a.dateFrom); d <= a.dateTo; d = addDays(d, 1)) out.push(`${a.employeeId}|${d}`);
    return out;
  }));

  // 6.1 Zeiten
  const holidays = new Map<string, Set<string>>();
  const holidaySet = (region: 'BY' | 'SN') => {
    if (!holidays.has(region)) holidays.set(region, new Set([...holidaysFor('DE', region, 2026)].map((h) => h.date)));
    return holidays.get(region)!;
  };
  const units = await tx.select().from(orgUnit).where(eq(orgUnit.tenantId, tenantId));
  const rows: (typeof timeEntry.$inferInsert)[] = [];
  for (const [sc, plan] of Object.entries(PLAN)) {
    const id = empId(sc);
    const ouAt = await orgUnitResolver(tx, tenantId, id);
    const totals = new Map<string, { month: IsoDate; slot: Slot; minutes: number }>();
    let i = 0;
    for (let d = HISTORY_FROM; d <= TO; d = addDays(d, 1)) {
      const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
      const ou = ouAt(d);
      const region = units.find((u) => u.id === ou)?.holidayRegion === 'SN' ? 'SN' : 'BY';
      if (!plan.weekdays.includes(wd) || holidaySet(region).has(d) || blocked.has(`${id}|${d}`)) continue;
      if (sc === 'JN' && d === '2026-11-20') continue; // Lücke zur Soll-Zeit
      const slots = slotsAt(plan, d);
      const [a, b] = i % 3 === 2 ? [slots[1], slots[0]] : [slots[0], slots[1]];
      i += 1;
      if (d < FROM) {
        // Monatssummen je Projekt/Phase (nachgetragen)
        for (const slot of [a, b]) {
          const key = `${monthStart(d)}|${slot.project}|${slot.phase}`;
          const t = totals.get(key) ?? { month: monthStart(d), slot, minutes: 0 };
          t.minutes += 240;
          totals.set(key, t);
        }
        continue;
      }
      const long = sc === 'JN' && d === '2026-11-18'; // Verstoß: über 10 Stunden
      const base = { tenantId, employeeId: id, date: d, orgUnitId: ou };
      rows.push({ ...base, projectId: pid(a.project), phaseId: phid(a.project, a.phase), activityId: aid(a.activity), startTime: long ? '07:00' : '08:00', endTime: '12:00', durationMinutes: long ? 300 : 240 });
      rows.push({
        ...base,
        projectId: pid(b.project),
        phaseId: phid(b.project, b.phase),
        activityId: aid(b.activity),
        startTime: '12:45',
        endTime: long ? '19:00' : '16:45',
        durationMinutes: long ? 375 : 240,
        isAdditionalService: sc === 'TW' && d === '2026-11-05',
        remark: sc === 'TW' && d === '2026-11-05' ? 'Zusatztermin Bauherr' : null,
      });
    }
    for (const t of totals.values()) {
      const date = monthEnd(t.month);
      rows.push({ tenantId, employeeId: id, date, orgUnitId: ouAt(date), projectId: pid(t.slot.project), phaseId: phid(t.slot.project, t.slot.phase), durationMinutes: t.minutes, source: 'monthly_total', remark: 'Monatssumme (Übernahme)' });
    }
  }
  for (let k = 0; k < rows.length; k += 500) await tx.insert(timeEntry).values(rows.slice(k, k + 500));

  // Feiertage und Abwesenheiten als Zeiteinträge (vor den Freigaben, freigegebene Monate bleiben fest)
  for (const sc of Object.keys(PLAN)) {
    for (const m of ['2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01']) await syncGeneratedEntries(tx, tenantId, empId(sc), isoDate(m));
  }

  // 6.1 Monatsfreigaben: Oktober freigegeben (TW, JN, LB, FK), SK eingereicht, MZ zurückgegeben
  // Juni–September (Monatssummen) für alle freigegeben
  const months: { sc: string; month?: string; status: string; comment?: string }[] = [
    ...Object.keys(PLAN).flatMap((sc) => ['2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01'].map((month) => ({ sc, month, status: 'approved' }))),
    { sc: 'TW', status: 'approved' },
    { sc: 'JN', status: 'approved' },
    { sc: 'LB', status: 'approved' },
    { sc: 'FK', status: 'approved' },
    { sc: 'AS', status: 'approved' },
    { sc: 'PR', status: 'approved' },
    { sc: 'DF', status: 'approved' },
    { sc: 'SK', status: 'submitted' },
    { sc: 'MZ', status: 'returned', comment: 'Bitte Phase am 14.10. prüfen.' },
  ];
  for (const m of months) {
    const month = m.month ?? '2026-10-01';
    const submitted = new Date(`${addDays(isoDate(monthEnd(isoDate(month))), 2)}T09:00:00Z`);
    const decided = new Date(`${addDays(isoDate(monthEnd(isoDate(month))), 4)}T10:00:00Z`);
    const [row] = await tx
      .insert(timesheetMonth)
      .values({ tenantId, employeeId: empId(m.sc), month, status: m.status, submittedAt: submitted, comment: m.comment ?? null, decidedAt: m.status === 'submitted' ? null : decided })
      .returning({ id: timesheetMonth.id });
    await tx.insert(timesheetEvent).values({ tenantId, timesheetMonthId: row!.id, action: 'submit' });
    if (m.status !== 'submitted') await tx.insert(timesheetEvent).values({ tenantId, timesheetMonthId: row!.id, action: m.status === 'approved' ? 'approve' : 'return', reason: m.comment ?? null });
  }

  // 6.3 Kostenbuchungen
  const ct = async (n: number) => (await tx.select({ id: costType.id }).from(costType).where(and(eq(costType.tenantId, tenantId), eq(costType.number, n))))[0]!.id;
  const root = units.find((u) => u.parentId === null)!.id;
  const leipzig = units.find((u) => u.name === 'Niederlassung Leipzig')!.id;
  const bookings: { b: typeof costBooking.$inferInsert; splits: Omit<typeof costBookingSplit.$inferInsert, 'tenantId' | 'costBookingId'>[] }[] = [
    { b: { tenantId, text: 'Miete Büro München', documentDate: '2026-01-01', costTypeId: await ct(2100), amountCents: -650_000, mode: 'recurring', interval: 'monthly', recurrenceUntil: '2026-12-31', vatRatePct: '19' }, splits: [{ orgUnitId: root, sharePct: '100' }] },
    { b: { tenantId, text: 'Miete Büro Leipzig', documentDate: '2026-01-01', costTypeId: await ct(2100), amountCents: -280_000, mode: 'recurring', interval: 'monthly', recurrenceUntil: '2026-12-31', vatRatePct: '19' }, splits: [{ orgUnitId: leipzig, sharePct: '100' }] },
    { b: { tenantId, text: 'CAD-Lizenzen 2026', documentNo: 'RE-2026-0113', documentDate: '2026-01-10', costTypeId: await ct(2210), amountCents: -1_200_000, mode: 'spread', interval: 'monthly', periodFrom: '2026-01-01', periodTo: '2026-12-31', vatRatePct: '19' }, splits: [{ orgUnitId: root, sharePct: '70' }, { orgUnitId: leipzig, sharePct: '30' }] },
    { b: { tenantId, text: 'Leasing Dienstwagen', documentDate: '2026-01-05', costTypeId: await ct(2300), amountCents: -48_000, mode: 'recurring', interval: 'monthly', recurrenceUntil: '2026-12-31', vatRatePct: '19' }, splits: [{ orgUnitId: root, sharePct: '100' }] },
    { b: { tenantId, text: 'Kalkulatorische Miete Eigentum', documentDate: '2026-01-01', costTypeId: await ct(2110), amountCents: -120_000, mode: 'recurring', interval: 'monthly', recurrenceUntil: '2026-12-31', isImputed: true }, splits: [{ orgUnitId: root, sharePct: '100' }] },
    { b: { tenantId, text: 'Rechnung D. Fischer Oktober', documentNo: 'DF-2026-10', documentDate: '2026-10-31', costTypeId: await ct(1090), amountCents: -416_000, vatRatePct: '19' }, splits: [{ orgUnitId: root, sharePct: '100' }] },
    { b: { tenantId, text: 'Plotkosten Entwurf', documentNo: 'PL-4471', documentDate: '2026-06-18', costTypeId: await ct(2700), amountCents: -85_000, vatRatePct: '19' }, splits: [{ projectId: pid('2026-001'), phaseId: phid('2026-001', 'LP3'), sharePct: '100' }] },
    { b: { tenantId, text: 'Tragwerksplanung Statik Plus (Abschlag 1)', documentNo: 'SP-2026-031', documentDate: '2026-09-30', costTypeId: await ct(2998), amountCents: -1_500_000, vatRatePct: '19' }, splits: [{ projectId: pid('2026-004'), phaseId: phid('2026-004', 'LP3'), sharePct: '100' }] },
    { b: { tenantId, text: 'Büromöbel Leipzig (geplant)', documentDate: '2026-12-15', costTypeId: await ct(2200), amountCents: -400_000, isPlanned: true, vatRatePct: '19' }, splits: [{ orgUnitId: leipzig, sharePct: '100' }] },
  ];
  for (const { b, splits } of bookings) {
    const [row] = await tx.insert(costBooking).values(b).returning({ id: costBooking.id });
    await tx.insert(costBookingSplit).values(splits.map((s) => ({ ...s, tenantId, costBookingId: row!.id })));
    await syncCostBookingPostings(tx, tenantId, row!.id);
  }

  // 2.1.3 Lohnkosten bis zum aktuellen Monat
  await syncAllSalaryPostings(tx, tenantId, monthStart(currentDate()));
}

function currentDate(): IsoDate {
  return isoDate(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date()));
}
