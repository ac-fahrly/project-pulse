/** Phase 2: Datenbankregeln der Stammdaten (2.1–2.4) – als Laufzeitrolle pulse_app. */
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withContext, type DbHandle } from '../src/client';
import { loadRootEnv, requireEnv } from '../src/env';
import {
  auditLog,
  costType,
  employee,
  employeeCategory,
  employeeQualification,
  employeeTeamAssignment,
  employmentPeriod,
  qualificationGroup,
  salaryPeriod,
  team,
  tenant,
  userAccount,
  workTimeStandard,
} from '../src/schema/index';
import { DEMO_TENANT_2_NAME, DEMO_TENANT_NAME } from '../src/seed/demo';

let app: DbHandle;
let tenantA: string;
let tenantB: string;
let userMH: string;

async function dbError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (e) {
    const err = e as { message: string; cause?: { message?: string; constraint?: string } };
    return `${err.cause?.message ?? ''} ${err.cause?.constraint ?? ''}`;
  }
  throw new Error('Datenbankfehler erwartet');
}

const inA = <T>(fn: Parameters<typeof withContext<T>>[2]) => withContext(app.db, { userId: userMH, tenantId: tenantA }, fn);

beforeAll(async () => {
  loadRootEnv();
  app = createDb(requireEnv('TEST_DATABASE_URL'), 2);
  const owner = createDb(requireEnv('TEST_DATABASE_OWNER_URL'), 1);
  const tenants = await owner.db.select().from(tenant);
  tenantA = tenants.find((t) => t.name === DEMO_TENANT_NAME)!.id;
  tenantB = tenants.find((t) => t.name === DEMO_TENANT_2_NAME)!.id;
  userMH = (await owner.db.select().from(userAccount).where(eq(userAccount.loginShortcode, 'MH')))[0]!.id;
  await owner.close();
});

afterAll(async () => {
  await app?.close();
});

describe('2.1.2 Beschäftigungszeiträume', () => {
  it('überschneidende Zeiträume werden von der Datenbank abgewiesen (Grundregel 2)', async () => {
    const [jn] = await inA((tx) => tx.select().from(employee).where(eq(employee.shortcode, 'JN')));
    const [cat] = await inA((tx) => tx.select().from(employeeCategory).where(eq(employeeCategory.systemKey, 'operative')));
    const msg = await dbError(
      inA((tx) =>
        tx.insert(employmentPeriod).values({ tenantId: tenantA, employeeId: jn!.id, categoryId: cat!.id, validFrom: '2026-10-01', minutesMon: 480 }),
      ),
    );
    expect(msg).toMatch(/employment_period_no_overlap/);
    const salaryMsg = await dbError(
      inA((tx) =>
        tx.insert(salaryPeriod).values({ tenantId: tenantA, employeeId: jn!.id, validFrom: '2026-12-01', grossMonthlyCents: 1, employerSocialMonthlyCents: 1 }),
      ),
    );
    expect(salaryMsg).toMatch(/salary_period_no_overlap/);
  });

  it('Kategorie und Team müssen aus demselben Mandanten stammen', async () => {
    const [jn] = await inA((tx) => tx.select().from(employee).where(eq(employee.shortcode, 'JN')));
    const owner = createDb(requireEnv('TEST_DATABASE_OWNER_URL'), 1);
    const [teamB] = await owner.db.select().from(team).where(eq(team.tenantId, tenantB));
    const msg = await dbError(
      owner.db.insert(employeeTeamAssignment).values({ tenantId: tenantA, employeeId: jn!.id, teamId: teamB!.id, validFrom: '2027-01-01' }),
    );
    await owner.close();
    expect(msg).toMatch(/employee_team_assignment_team_fk/);
  });
});

describe('2.2 Kostenrahmen', () => {
  it('jeder Mandant hat die vollständige PeP-7-Vorlage; Unterkonten verdichten auf eine Vorlagen-Kostenart', async () => {
    const rows = await inA((tx) => tx.select().from(costType));
    const templateRows = rows.filter((r) => r.templateNumber !== null);
    expect(templateRows.map((r) => r.number).sort()).toEqual([1000, 2000, 2100, 2200, 2300, 2400, 2500, 2600, 2700, 2800, 2900, 2998, 2999, 3000, 3100, 3300]);
    const r2100 = rows.find((r) => r.number === 2100)!;
    expect(r2100.parentId).toBe(rows.find((r) => r.number === 2000)!.id);
    const r2110 = rows.find((r) => r.number === 2110)!;
    expect(r2110.parentId).toBe(r2100.id);
    expect(r2110.isImputed).toBe(true);
    expect(rows.find((r) => r.number === 2998)!.excludedFromRate).toBe(true);
    const b = await withContext(app.db, { userId: userMH, tenantId: tenantB }, (tx) =>
      tx.select().from(costType).where(isNull(costType.parentId)),
    );
    expect(b.map((r) => r.number).sort()).toEqual([1000, 2000, 2998, 2999, 3000]);
  });

  it('eine Kostenart braucht Vorlage oder übergeordnete Kostenart', async () => {
    const msg = await dbError(inA((tx) => tx.insert(costType).values({ tenantId: tenantA, number: 4711, name: 'frei', kpiType: 'material' })));
    expect(msg).toMatch(/cost_type_origin_ck/);
  });
});

describe('2.1.2 Firmenstandard und Protokoll', () => {
  it('Firmenstandard der Wochenarbeitszeit ist versioniert angelegt', async () => {
    const rows = await inA((tx) => tx.select().from(workTimeStandard));
    expect(rows.map((r) => [r.validFrom, r.weeklyMinutes])).toEqual([['2026-01-01', 2400]]);
  });

  it('Verknüpfungen ohne eigene id werden mit zusammengesetztem Schlüssel protokolliert', async () => {
    const [jn] = await inA((tx) => tx.select().from(employee).where(eq(employee.shortcode, 'JN')));
    const [q] = await inA((tx) => tx.select().from(qualificationGroup).where(eq(qualificationGroup.name, 'Bauleiter/in')));
    await inA((tx) => tx.insert(employeeQualification).values({ tenantId: tenantA, employeeId: jn!.id, qualificationGroupId: q!.id }));
    const log = await inA((tx) =>
      tx.select().from(auditLog).where(and(eq(auditLog.tableName, 'employee_qualification'), eq(auditLog.rowId, `${jn!.id}:${q!.id}`))),
    );
    expect(log).toHaveLength(1);
    await inA((tx) =>
      tx.delete(employeeQualification).where(and(eq(employeeQualification.employeeId, jn!.id), eq(employeeQualification.qualificationGroupId, q!.id))),
    );
  });
});
