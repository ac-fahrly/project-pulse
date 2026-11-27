/**
 * Demo-Mandant mit Musterdaten (1.1). Zwei Firmen, damit Firmenwechsler (1.5.2) und Mandantentrennung
 * (1.5.1) sichtbar sind. Alle Demo-Nutzer haben im Dev-Login das Passwort „demo“.
 * Phase 2: Mitarbeiter mit Beschäftigungszeiträumen, Lohnkosten und Sätzen, Teamleiter, Adressen,
 * Tätigkeiten, Marker, Unterkonten, Firmenstammdaten.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db, Tx } from '../client';
import { hashPassword } from '../password';
import {
  activity,
  address,
  addressContact,
  bankAccount,
  costType,
  employee,
  employeeCategory,
  employeeQualification,
  employeeTeamAssignment,
  employmentPeriod,
  externalRate,
  freelancerRatePeriod,
  hourlyRate,
  marker,
  orgUnit,
  qualificationGroup,
  roleAssignment,
  salaryPeriod,
  team,
  teamLeaderAssignment,
  tenant,
  tenantMembership,
  tenantProfile,
  userAccount,
} from '../schema/index';
import { createTenant } from '../tenant-setup';
import { DEMO_PROJECTS, seedProjects } from './projects';
import { seedBilling } from './billing';
import { seedFees } from './fees';
import { convertLegacyAddenda } from '../services/addenda';
import { seedSubcontracts } from './subcontracts';
import { seedTaskPlan } from './taskplan';
import { seedTargets } from './targets';
import { seedTime } from './time';

export const DEMO_PASSWORD = 'demo';
export const DEMO_TENANT_NAME = 'Demo Planungsbüro GmbH';
export const DEMO_TENANT_2_NAME = 'Muster Ingenieure GmbH';
const SEED_FROM = '2026-01-01';

export const DEMO_USERS = [
  { shortcode: 'MH', displayName: 'Martina Hoffmann', email: 'mh@demo.invalid' },
  { shortcode: 'TW', displayName: 'Tobias Weber', email: 'tw@demo.invalid' },
  { shortcode: 'SK', displayName: 'Sabine Krause', email: 'sk@demo.invalid' },
  { shortcode: 'JN', displayName: 'Jonas Neumann', email: 'jn@demo.invalid' },
  { shortcode: 'EH', displayName: 'Eva Hartmann', email: 'eh@demo.invalid' },
] as const;

type Shortcode = (typeof DEMO_USERS)[number]['shortcode'];
type ScopeType = 'tenant' | 'org_unit' | 'team' | 'project' | 'self';

const FULL = [480, 480, 480, 480, 480, 0, 0] as const;
const week = (h: number[]) => h.map((x) => Math.round(x * 60));
const STD_BREAKS = { statutory: true, windows: [{ start: '12:00', end: '14:00', minMinutes: 30, maxMinutes: 60 }] };

async function addMember(
  tx: Tx,
  tenantId: string,
  userId: string,
  grants: { roleId: string; scopeType: ScopeType; scopeId: string | null }[],
): Promise<void> {
  const [m] = await tx.insert(tenantMembership).values({ tenantId, userId }).returning({ id: tenantMembership.id });
  for (const g of grants) {
    await tx.insert(roleAssignment).values({ tenantId, membershipId: m!.id, ...g, validFrom: SEED_FROM });
  }
}

interface EmployeeSeed {
  shortcode: string;
  firstName: string;
  lastName: string;
  personnelNo: string;
  category: string;
  /** Teamzuordnungen [ab, Teamname] */
  teams: [string, string][];
  /** Beschäftigungszeiträume [ab, bis, Soll-Minuten Mo–So] */
  periods: [string, string | null, readonly number[]][];
  /** Gehalt [ab, bis, brutto €, AG-Anteil €] */
  salaries?: [string, string | null, number, number][];
  freelancerRate?: number;
  externalRate?: number;
  qualifications?: string[];
  userId?: string;
  overtime?: { model: 'fixed_inclusive' | 'percent_inclusive'; value: string; capMinutes: number | null };
  title?: string;
}

async function seedEmployees(
  tx: Tx,
  tenantId: string,
  list: EmployeeSeed[],
  teamIds: Map<string, string>,
  categoryIds: Map<string, string>,
  qualIds: Map<string, string>,
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const e of list) {
    const domain = 'demo.invalid';
    const [row] = await tx
      .insert(employee)
      .values({
        tenantId,
        userId: e.userId ?? null,
        shortcode: e.shortcode,
        personnelNo: e.personnelNo,
        firstName: e.firstName,
        lastName: e.lastName,
        title: e.title ?? null,
        businessEmail: `${e.firstName.toLowerCase()}.${e.lastName.toLowerCase()}@${domain}`.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue'),
        businessPhone: `+49 89 1234567-${e.personnelNo.slice(-2)}`,
      })
      .returning({ id: employee.id });
    const id = row!.id;
    ids.set(e.shortcode, id);
    for (const [from, teamName] of e.teams) {
      await tx.insert(employeeTeamAssignment).values({ tenantId, employeeId: id, teamId: teamIds.get(teamName)!, validFrom: from });
    }
    const isFreelancer = e.category === 'Freier Mitarbeiter';
    for (const [from, to, minutes] of e.periods) {
      await tx.insert(employmentPeriod).values({
        tenantId,
        employeeId: id,
        validFrom: from,
        validTo: to,
        categoryId: categoryIds.get(e.category)!,
        minutesMon: minutes[0]!,
        minutesTue: minutes[1]!,
        minutesWed: minutes[2]!,
        minutesThu: minutes[3]!,
        minutesFri: minutes[4]!,
        minutesSat: minutes[5]!,
        minutesSun: minutes[6]!,
        vacationDaysPerYear: isFreelancer ? null : '30',
        overtimeModel: e.overtime?.model ?? 'none',
        overtimeInclusiveValue: e.overtime?.value ?? null,
        overtimeCapMinutes: e.overtime?.capMinutes ?? null,
        breakModel: isFreelancer ? null : STD_BREAKS,
      });
    }
    for (const [from, to, gross, social] of e.salaries ?? []) {
      await tx.insert(salaryPeriod).values({
        tenantId,
        employeeId: id,
        validFrom: from,
        validTo: to,
        grossMonthlyCents: gross * 100,
        employerSocialMonthlyCents: social * 100,
      });
    }
    if (e.freelancerRate) {
      await tx.insert(freelancerRatePeriod).values({
        tenantId,
        employeeId: id,
        validFrom: e.periods[0]![0],
        agreedRateCents: e.freelancerRate * 100,
      });
    }
    if (e.externalRate) {
      await tx.insert(externalRate).values({ tenantId, scope: 'employee', employeeId: id, validFrom: SEED_FROM, rateCents: e.externalRate * 100 });
    }
    for (const q of e.qualifications ?? []) {
      await tx.insert(employeeQualification).values({ tenantId, employeeId: id, qualificationGroupId: qualIds.get(q)! });
    }
  }
  return ids;
}

async function lookup(tx: Tx, tenantId: string) {
  const cats = await tx.select().from(employeeCategory).where(eq(employeeCategory.tenantId, tenantId));
  const teams = await tx.select().from(team).where(eq(team.tenantId, tenantId));
  return {
    categoryIds: new Map(cats.map((c) => [c.name, c.id])),
    teamIds: new Map(teams.map((t) => [t.name, t.id])),
  };
}

async function costTypeId(tx: Tx, tenantId: string, number: number): Promise<string> {
  const [row] = await tx.select({ id: costType.id }).from(costType).where(and(eq(costType.tenantId, tenantId), eq(costType.number, number)));
  return row!.id;
}

/** Entfernt frühere Demo-Daten und legt sie neu an. Läuft als pulse_owner (BYPASSRLS). */
export async function seedDemo(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(tenant).where(inArray(tenant.name, [DEMO_TENANT_NAME, DEMO_TENANT_2_NAME]));
    await tx.delete(userAccount).where(inArray(userAccount.loginShortcode, DEMO_USERS.map((u) => u.shortcode)));

    const passwordHash = await hashPassword(DEMO_PASSWORD);
    const users = {} as Record<Shortcode, string>;
    for (const u of DEMO_USERS) {
      const [row] = await tx
        .insert(userAccount)
        .values({ loginShortcode: u.shortcode, displayName: u.displayName, email: u.email, devPasswordHash: passwordHash })
        .returning({ id: userAccount.id });
      users[u.shortcode] = row!.id;
    }

    /* Firma 1: Demo Planungsbüro GmbH, München mit Niederlassung Leipzig ------------------------- */
    const t1 = await createTenant(tx, {
      name: DEMO_TENANT_NAME,
      country: 'DE',
      region: 'BY',
      firstFiscalYear: 2026,
      isDemo: true,
      city: 'München',
    });
    const T = t1.tenantId;
    await tx
      .update(orgUnit)
      .set({ street: 'Leopoldstraße 120', postalCode: '80802', isProfitCenter: true })
      .where(sql`${orgUnit.id} = ${t1.rootOrgUnitId}`);
    await tx
      .update(tenantProfile)
      .set({
        street: 'Leopoldstraße 120',
        postalCode: '80802',
        phone: '+49 89 1234567-0',
        email: 'info@demo.invalid',
        website: 'www.demo-planungsbuero.invalid',
        taxNumber: '143/123/45678',
        vatId: 'DE123456789',
      })
      .where(eq(tenantProfile.tenantId, T));
    await tx.insert(bankAccount).values({ tenantId: T, name: 'Geschäftskonto', iban: 'DE89370400440532013000', bic: 'COBADEFFXXX', isDefault: true });

    const [leipzig] = await tx
      .insert(orgUnit)
      .values({
        tenantId: T,
        parentId: t1.rootOrgUnitId,
        name: 'Niederlassung Leipzig',
        street: 'Karl-Liebknecht-Straße 45',
        postalCode: '04107',
        city: 'Leipzig',
        country: 'DE',
        holidayCountry: 'DE',
        holidayRegion: 'SN',
        isProfitCenter: true,
      })
      .returning({ id: orgUnit.id });
    await tx.insert(team).values([
      { tenantId: T, orgUnitId: t1.rootOrgUnitId, name: 'Team Hochbau' },
      { tenantId: T, orgUnitId: t1.rootOrgUnitId, name: 'Team Städtebau' },
      { tenantId: T, orgUnitId: t1.rootOrgUnitId, name: 'Verwaltung München', isOverhead: true },
      { tenantId: T, orgUnitId: leipzig!.id, name: 'Team Leipzig' },
      { tenantId: T, orgUnitId: leipzig!.id, name: 'Verwaltung Leipzig', isOverhead: true },
    ]);
    await tx.insert(employeeCategory).values({ tenantId: T, name: 'Praktikant', countsAs: 'none' });
    const quals = await tx
      .insert(qualificationGroup)
      .values(['Architekt/in', 'Planer/in', 'Zeichner/in', 'Bauleiter/in'].map((name) => ({ tenantId: T, name })))
      .returning();
    const qualIds = new Map(quals.map((q) => [q.name, q.id]));
    const { categoryIds, teamIds } = await lookup(tx, T);

    const emp = await seedEmployees(
      tx,
      T,
      [
        { shortcode: 'MH', firstName: 'Martina', lastName: 'Hoffmann', personnelNo: '1001', category: 'Overhead', title: 'Dipl.-Ing.', teams: [['2015-01-01', 'Verwaltung München']], periods: [['2015-01-01', null, FULL]], salaries: [['2015-01-01', null, 9500, 1950]], qualifications: ['Architekt/in'], userId: users.MH },
        { shortcode: 'TW', firstName: 'Tobias', lastName: 'Weber', personnelNo: '1002', category: 'Operativ', teams: [['2018-04-01', 'Team Hochbau']], periods: [['2018-04-01', null, FULL]], salaries: [['2018-04-01', null, 6200, 1300]], externalRate: 120, qualifications: ['Architekt/in', 'Bauleiter/in'], userId: users.TW, overtime: { model: 'fixed_inclusive', value: '10', capMinutes: 2400 } },
        { shortcode: 'JN', firstName: 'Jonas', lastName: 'Neumann', personnelNo: '1003', category: 'Operativ', teams: [['2025-09-01', 'Team Städtebau'], ['2026-07-01', 'Team Hochbau']], periods: [['2025-09-01', null, FULL]], salaries: [['2025-09-01', null, 4300, 900]], externalRate: 85, qualifications: ['Planer/in'], userId: users.JN },
        { shortcode: 'LB', firstName: 'Lena', lastName: 'Becker', personnelNo: '1004', category: 'Operativ', teams: [['2021-02-01', 'Team Hochbau']], periods: [['2021-02-01', '2026-03-31', FULL], ['2026-04-01', null, week([8, 8, 8, 8, 0, 0, 0])]], salaries: [['2021-02-01', '2026-03-31', 4600, 960], ['2026-04-01', null, 3900, 820]], externalRate: 95, qualifications: ['Architekt/in'] },
        { shortcode: 'FK', firstName: 'Felix', lastName: 'Koch', personnelNo: '1005', category: 'Operativ', teams: [['2023-05-15', 'Team Hochbau']], periods: [['2023-05-15', null, FULL]], salaries: [['2023-05-15', null, 3600, 760]], externalRate: 70, qualifications: ['Zeichner/in'] },
        { shortcode: 'AS', firstName: 'Anna', lastName: 'Schulz', personnelNo: '1006', category: 'Operativ', teams: [['2017-09-01', 'Team Städtebau']], periods: [['2017-09-01', null, FULL]], salaries: [['2017-09-01', null, 6000, 1260]], externalRate: 115, qualifications: ['Architekt/in'] },
        { shortcode: 'PR', firstName: 'Paul', lastName: 'Richter', personnelNo: '1007', category: 'Operativ', teams: [['2022-01-01', 'Team Städtebau']], periods: [['2022-01-01', null, FULL]], salaries: [['2022-01-01', null, 4500, 950]], externalRate: 90, qualifications: ['Planer/in'] },
        { shortcode: 'CW', firstName: 'Clara', lastName: 'Wolf', personnelNo: '1008', category: 'Operativ', teams: [['2024-03-01', 'Team Städtebau']], periods: [['2024-03-01', null, week([4, 4, 4, 4, 4, 0, 0])]], salaries: [['2024-03-01', null, 2300, 480]], qualifications: ['Zeichner/in'] },
        { shortcode: 'EH', firstName: 'Eva', lastName: 'Hartmann', personnelNo: '1009', category: 'Overhead', teams: [['2019-06-01', 'Verwaltung München']], periods: [['2019-06-01', null, FULL]], salaries: [['2019-06-01', null, 3800, 800]], userId: users.EH },
        { shortcode: 'DF', firstName: 'Daniel', lastName: 'Fischer', personnelNo: '9001', category: 'Freier Mitarbeiter', teams: [['2026-02-01', 'Team Hochbau']], periods: [['2026-02-01', null, week([8, 8, 0, 0, 0, 0, 0])]], freelancerRate: 65, qualifications: ['Planer/in'] },
        { shortcode: 'SK', firstName: 'Sabine', lastName: 'Krause', personnelNo: '2001', category: 'Operativ', teams: [['2020-01-01', 'Team Leipzig']], periods: [['2020-01-01', null, FULL]], salaries: [['2020-01-01', null, 5800, 1220]], externalRate: 110, qualifications: ['Architekt/in'], userId: users.SK },
        { shortcode: 'MZ', firstName: 'Moritz', lastName: 'Zimmer', personnelNo: '2002', category: 'Operativ', teams: [['2022-08-01', 'Team Leipzig']], periods: [['2022-08-01', null, FULL]], salaries: [['2022-08-01', null, 4100, 860]], externalRate: 85, qualifications: ['Planer/in'] },
        { shortcode: 'HB', firstName: 'Hanna', lastName: 'Braun', personnelNo: '2003', category: 'Praktikant', teams: [['2026-09-01', 'Team Leipzig']], periods: [['2026-09-01', '2027-02-28', FULL]], salaries: [['2026-09-01', '2027-02-28', 1200, 250]] },
        { shortcode: 'UL', firstName: 'Ulrike', lastName: 'Lange', personnelNo: '2004', category: 'Overhead', teams: [['2021-04-01', 'Verwaltung Leipzig']], periods: [['2021-04-01', null, week([8, 8, 8, 0, 0, 0, 0])]], salaries: [['2021-04-01', null, 2400, 500]] },
      ],
      teamIds,
      categoryIds,
      qualIds,
    );
    // manuell hinterlegter Satz für einen Ausreißer (2.1.4, 8.1)
    await tx.insert(hourlyRate).values({ tenantId: T, employeeId: emp.get('MZ')!, kind: 'project', validFrom: SEED_FROM, rateCents: 6200 });
    // Projektstundensätze der Teamleiter von Hand – Basis der Budgetierung bis zum Rechenkern in Phase 5 (F5)
    const leaderRates: Record<string, number> = { TW: 5840, AS: 5710, SK: 5480 };
    for (const [sc, rateCents] of Object.entries(leaderRates)) {
      await tx.insert(hourlyRate).values({ tenantId: T, employeeId: emp.get(sc)!, kind: 'project', validFrom: '2025-01-01', rateCents });
    }

    // 1.3 Teamleiter „gültig ab“
    await tx.insert(teamLeaderAssignment).values([
      { tenantId: T, teamId: teamIds.get('Team Hochbau')!, employeeId: emp.get('TW')!, validFrom: '2020-01-01' },
      { tenantId: T, teamId: teamIds.get('Team Städtebau')!, employeeId: emp.get('AS')!, validFrom: '2019-01-01' },
      { tenantId: T, teamId: teamIds.get('Team Leipzig')!, employeeId: emp.get('SK')!, validFrom: '2020-01-01' },
    ]);

    await addMember(tx, T, users.MH, [{ roleId: t1.roleIds.management, scopeType: 'tenant', scopeId: null }]);
    // TW: Teamleiter-Rechte entstehen automatisch aus der Teamleiter-Zuordnung (1.3)
    await addMember(tx, T, users.TW, [{ roleId: t1.roleIds.employee, scopeType: 'self', scopeId: null }]);
    await addMember(tx, T, users.SK, [
      { roleId: t1.roleIds.team_lead, scopeType: 'org_unit', scopeId: leipzig!.id },
      { roleId: t1.roleIds.employee, scopeType: 'self', scopeId: null },
    ]);
    await addMember(tx, T, users.JN, [{ roleId: t1.roleIds.employee, scopeType: 'self', scopeId: null }]);
    await addMember(tx, T, users.EH, [
      { roleId: t1.roleIds.administration, scopeType: 'tenant', scopeId: null },
      { roleId: t1.roleIds.employee, scopeType: 'self', scopeId: null },
    ]);

    // 2.2 eigene Unterkonten
    await tx.insert(costType).values([
      { tenantId: T, parentId: await costTypeId(tx, T, 1000), number: 1090, name: 'Honorare freie Mitarbeiter', kpiType: 'personnel' },
      { tenantId: T, parentId: await costTypeId(tx, T, 2100), number: 2110, name: 'Kalkulatorische Miete', kpiType: 'material', isImputed: true },
      { tenantId: T, parentId: await costTypeId(tx, T, 2200), number: 2210, name: 'Software und Lizenzen', kpiType: 'material' },
    ]);

    // 2.3 Adressen
    const addresses: { a: typeof address.$inferInsert; contacts: Omit<typeof addressContact.$inferInsert, 'tenantId' | 'addressId'>[] }[] = [
      {
        a: { tenantId: T, name: 'Landeshauptstadt München', name2: 'Baureferat Hochbau', street: 'Friedenstraße 40', postalCode: '81671', city: 'München', roles: ['client'], clientType: 'public', paymentTermDays: 30, eInvoiceFormat: 'xrechnung', salutation: 'Sehr geehrte Damen und Herren,' },
        contacts: [{ salutation: 'Frau', firstName: 'Petra', lastName: 'Huber', function: 'Projektleitung', email: 'p.huber@muenchen.invalid', isPrimary: true }],
      },
      {
        a: { tenantId: T, name: 'Wohnbau Isar GmbH', street: 'Isartorplatz 8', postalCode: '80331', city: 'München', roles: ['client'], clientType: 'commercial', paymentTermDays: 14, eInvoiceFormat: 'zugferd', vatId: 'DE987654321', salutation: 'Sehr geehrter Herr Lindner,' },
        contacts: [{ salutation: 'Herr', firstName: 'Markus', lastName: 'Lindner', function: 'Geschäftsführer', email: 'lindner@wohnbau-isar.invalid', isPrimary: true }],
      },
      {
        a: { tenantId: T, kind: 'person', name: 'Familie Sommer', street: 'Am Weiher 3', postalCode: '82049', city: 'Pullach', roles: ['client'], clientType: 'private', paymentTermDays: 14, eInvoiceFormat: 'pdf', salutation: 'Sehr geehrte Frau Sommer, sehr geehrter Herr Sommer,' },
        contacts: [],
      },
      {
        a: { tenantId: T, name: 'Klinikum Leipzig-Süd gGmbH', street: 'Delitzscher Straße 141', postalCode: '04129', city: 'Leipzig', roles: ['client'], clientType: 'commercial', paymentTermDays: 30, eInvoiceFormat: 'xrechnung', salutation: 'Sehr geehrte Damen und Herren,' },
        contacts: [{ salutation: 'Herr', firstName: 'Jan', lastName: 'Vogt', function: 'Technischer Leiter', email: 'vogt@klinikum.invalid', isPrimary: true }],
      },
      {
        a: { tenantId: T, name: 'Ingenieurbüro Statik Plus', street: 'Bahnhofstraße 12', postalCode: '85354', city: 'Freising', roles: ['participant', 'subcontractor'], vatId: 'DE111222333' },
        contacts: [{ salutation: 'Frau', firstName: 'Sandra', lastName: 'Kern', function: 'Tragwerksplanung', email: 'kern@statikplus.invalid', isPrimary: true }],
      },
      {
        a: { tenantId: T, name: 'Haustechnik Meier GmbH', street: 'Gewerbering 5', postalCode: '85748', city: 'Garching', roles: ['subcontractor'] },
        contacts: [{ salutation: 'Herr', firstName: 'Stefan', lastName: 'Meier', function: 'TGA-Planung', email: 'meier@ht-meier.invalid', isPrimary: true }],
      },
      {
        a: { tenantId: T, name: 'Vermessungsbüro Graf', street: 'Lindenallee 2', postalCode: '04105', city: 'Leipzig', roles: ['participant'] },
        contacts: [{ lastName: 'Graf', firstName: 'Thomas', salutation: 'Herr', function: 'Inhaber', isPrimary: true }],
      },
    ];
    const addressIds = new Map<string, string>();
    for (const { a, contacts } of addresses) {
      const [row] = await tx.insert(address).values(a).returning({ id: address.id });
      addressIds.set(a.name, row!.id);
      for (const c of contacts) await tx.insert(addressContact).values({ tenantId: T, addressId: row!.id, ...c });
    }

    // 2.4 Tätigkeiten (global → OE) und Marker
    const globals = await tx
      .insert(activity)
      .values(['Entwurf', 'Genehmigungsplanung', 'Ausführungsplanung', 'Ausschreibung', 'Bauleitung', 'Besprechung', 'Fahrzeit', 'Dokumentation'].map((name) => ({ tenantId: T, name })))
      .returning();
    await tx.insert(activity).values([
      { tenantId: T, orgUnitId: leipzig!.id, hidesActivityId: globals.find((g) => g.name === 'Fahrzeit')!.id },
      { tenantId: T, orgUnitId: leipzig!.id, name: 'Bestandsaufnahme' },
    ]);
    const markers = await tx
      .insert(marker)
      .values([
        { tenantId: T, name: 'LP 1–4', color: '#0f766e' },
        { tenantId: T, name: 'LP 5–8', color: '#1d4ed8' },
        { tenantId: T, name: 'Wettbewerb', color: '#b45309' },
        { tenantId: T, name: 'Öffentlicher Auftraggeber', color: '#7c3aed' },
      ])
      .returning();

    // 4.1/5.x Demo-Projekte; Team des Projektleiters → Teamleiter → dessen Projektstundensatz
    const teamOfPm: Record<string, string> = { TW: 'TW', JN: 'TW', LB: 'TW', FK: 'TW', DF: 'TW', AS: 'AS', PR: 'AS', CW: 'AS', SK: 'SK', MZ: 'SK', HB: 'SK' };
    await seedProjects(
      tx,
      {
        tenantId: T,
        employees: emp,
        addresses: addressIds,
        markers: new Map(markers.map((m) => [m.name, m.id])),
        leaderOf: (pm) => {
          const leader = teamOfPm[pm];
          return leader ? { employeeId: emp.get(leader)!, rateCents: leaderRates[leader]! } : null;
        },
      },
      DEMO_PROJECTS,
    );
    // 4.3 Nachträge als eigene Ansätze (Spec-Update 25.11.2026): Demo-Nachtrag 2026-002 → N01
    await convertLegacyAddenda(tx, T);
    // 6.1–6.3 Zeiten, Abwesenheiten, Freigaben, Kosten
    await seedTime(tx, T);
    // 3, 4.2.3, 5.6 Ziele, Angebotsverfolgung, Forecast
    await seedTargets(tx, T);
    // 7, 9.4 Rechnungen, Zahlungen, Kontostand
    await seedBilling(tx, T);
    // 4.2 Honorarmodul
    await seedFees(tx, T);
    // 5.4 Nachunternehmer
    await seedSubcontracts(tx, T);
    // Quartalsplan (Erweiterung 26.11.2026)
    await seedTaskPlan(tx, T);

    /* Firma 2: Muster Ingenieure GmbH (eigener Mandant; MH hat dort einen eigenen Mitarbeiter-Datensatz) */
    const t2 = await createTenant(tx, {
      name: DEMO_TENANT_2_NAME,
      country: 'DE',
      region: 'NW',
      firstFiscalYear: 2026,
      isDemo: true,
      city: 'Köln',
    });
    await tx.insert(team).values([
      { tenantId: t2.tenantId, orgUnitId: t2.rootOrgUnitId, name: 'Team Tragwerksplanung' },
      { tenantId: t2.tenantId, orgUnitId: t2.rootOrgUnitId, name: 'Verwaltung Köln', isOverhead: true },
    ]);
    const l2 = await lookup(tx, t2.tenantId);
    const emp2 = await seedEmployees(
      tx,
      t2.tenantId,
      [
        { shortcode: 'MH', firstName: 'Martina', lastName: 'Hoffmann', personnelNo: '001', category: 'Overhead', teams: [['2022-01-01', 'Verwaltung Köln']], periods: [['2022-01-01', null, week([4, 4, 0, 0, 0, 0, 0])]], salaries: [['2022-01-01', null, 2500, 520]], userId: users.MH },
        { shortcode: 'KB', firstName: 'Karl', lastName: 'Brandt', personnelNo: '002', category: 'Operativ', teams: [['2022-01-01', 'Team Tragwerksplanung']], periods: [['2022-01-01', null, FULL]], salaries: [['2022-01-01', null, 5900, 1240]] },
        { shortcode: 'IS', firstName: 'Ida', lastName: 'Stein', personnelNo: '003', category: 'Operativ', teams: [['2024-10-01', 'Team Tragwerksplanung']], periods: [['2024-10-01', null, FULL]], salaries: [['2024-10-01', null, 4200, 880]] },
      ],
      l2.teamIds,
      l2.categoryIds,
      new Map(),
    );
    await tx.insert(teamLeaderAssignment).values({
      tenantId: t2.tenantId,
      teamId: l2.teamIds.get('Team Tragwerksplanung')!,
      employeeId: emp2.get('KB')!,
      validFrom: '2022-01-01',
    });
    await tx.insert(activity).values(['Statik', 'Bewehrungsplanung', 'Besprechung'].map((name) => ({ tenantId: t2.tenantId, name })));
    await addMember(tx, t2.tenantId, users.MH, [{ roleId: t2.roleIds.management, scopeType: 'tenant', scopeId: null }]);
  });
}
