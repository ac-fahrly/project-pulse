/**
 * 1.5.1 Mandantentrennung: automatisierte Prüfung bei jedem Update (Grundregel 1).
 * Läuft gegen die Testdatenbank als Laufzeitrolle pulse_app – genau wie die API.
 */
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withContext, type DbHandle } from '../src/client';
import { loadRootEnv, requireEnv } from '../src/env';
import { auditLog, orgUnit, team, tenant, tenantMembership, userAccount, userPreference } from '../src/schema/index';
import { DEMO_TENANT_2_NAME, DEMO_TENANT_NAME } from '../src/seed/demo';

/** Drizzle verpackt Datenbankfehler; geprüft wird die eigentliche PostgreSQL-Meldung (cause). */
async function expectDbError(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  let error: unknown = null;
  try {
    await promise;
  } catch (e) {
    error = e;
  }
  expect(error, 'Datenbankfehler erwartet').not.toBeNull();
  const err = error as { message: string; cause?: { message?: string; constraint?: string } };
  expect(`${err.cause?.message ?? ''} ${err.cause?.constraint ?? ''} ${err.message}`).toMatch(pattern);
}

let app: DbHandle;
let owner: DbHandle;
let tenantA: string;
let tenantB: string;
let userMH: string;
let userJN: string;
let tenantTables: string[];

beforeAll(async () => {
  loadRootEnv();
  app = createDb(requireEnv('TEST_DATABASE_URL'), 2);
  owner = createDb(requireEnv('TEST_DATABASE_OWNER_URL'), 1);
  const tenants = await owner.db.select().from(tenant);
  tenantA = tenants.find((t) => t.name === DEMO_TENANT_NAME)!.id;
  tenantB = tenants.find((t) => t.name === DEMO_TENANT_2_NAME)!.id;
  const users = await owner.db.select().from(userAccount);
  userMH = users.find((u) => u.loginShortcode === 'MH')!.id;
  userJN = users.find((u) => u.loginShortcode === 'JN')!.id;
  const res = await owner.pool.query<{ table_name: string }>(
    `select c.table_name from information_schema.columns c
       join information_schema.tables t using (table_schema, table_name)
      where c.table_schema = 'public' and c.column_name = 'tenant_id' and t.table_type = 'BASE TABLE'
      order by 1`,
  );
  tenantTables = res.rows.map((r) => r.table_name);
});

afterAll(async () => {
  await app?.close();
  await owner?.close();
});

describe('1.5.1 Mandantentrennung (RLS)', () => {
  it('die Laufzeitrolle umgeht RLS nicht und besitzt keine Tabellen', async () => {
    const role = await app.pool.query(`select rolbypassrls, rolsuper from pg_roles where rolname = current_user`);
    expect(role.rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
    const owned = await app.pool.query(
      `select count(*)::int as n from pg_tables where schemaname = 'public' and tableowner = current_user`,
    );
    expect(owned.rows[0].n).toBe(0);
  });

  it('jede Tabelle mit tenant_id hat RLS aktiv, erzwungen und mindestens eine Policy', async () => {
    expect(tenantTables.length).toBeGreaterThanOrEqual(10);
    const res = await owner.pool.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean; policies: number }>(
      `select c.relname, c.relrowsecurity, c.relforcerowsecurity,
              (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = any($1)`,
      [tenantTables],
    );
    const missing = res.rows.filter((r) => !r.relrowsecurity || !r.relforcerowsecurity || r.policies === 0);
    expect(missing.map((r) => r.relname)).toEqual([]);
    expect(res.rows).toHaveLength(tenantTables.length);
  });

  it('ohne gesetzten Mandanten liefert jede mandantenbezogene Tabelle 0 Zeilen', async () => {
    for (const table of [...tenantTables, 'tenant']) {
      const rows = await withContext(app.db, { userId: null, tenantId: null }, (tx) =>
        tx.execute(sql.raw(`select count(*)::int as n from "${table}"`)),
      );
      expect({ table, n: rows.rows[0]!.n }).toEqual({ table, n: 0 });
    }
    // auch ganz ohne Transaktion/Kontext
    const direct = await app.pool.query(`select count(*)::int as n from team`);
    expect(direct.rows[0].n).toBe(0);
  });

  it('mit Mandant A sind ausschließlich Zeilen von A sichtbar – in allen Tabellen', async () => {
    // tenant_membership zeigt bewusst auch die eigenen Mitgliedschaften anderer Firmen (Firmenwechsler, eigener Test unten)
    for (const table of tenantTables.filter((t) => t !== 'tenant_membership')) {
      const res = await withContext(app.db, { userId: userMH, tenantId: tenantA }, (tx) =>
        tx.execute(sql.raw(`select count(*)::int as total, count(*) filter (where tenant_id <> '${tenantA}')::int as foreign_rows from "${table}"`)),
      );
      expect({ table, foreign: res.rows[0]!.foreign_rows }).toEqual({ table, foreign: 0 });
    }
    const teamsA = await withContext(app.db, { userId: userMH, tenantId: tenantA }, (tx) => tx.select().from(team));
    const teamsB = await withContext(app.db, { userId: userMH, tenantId: tenantB }, (tx) => tx.select().from(team));
    expect(teamsA.length).toBe(5);
    expect(teamsB.length).toBe(2);
  });

  it('Schreiben in einen fremden Mandanten scheitert', async () => {
    const [rootB] = await owner.db.select().from(orgUnit).where(eq(orgUnit.tenantId, tenantB));
    await expectDbError(
      withContext(app.db, { userId: userMH, tenantId: tenantA }, (tx) =>
        tx.insert(team).values({ tenantId: tenantB, orgUnitId: rootB!.id, name: 'Eindringling' }),
      ),
      /row-level security/,
    );

    const updated = await withContext(app.db, { userId: userMH, tenantId: tenantA }, (tx) =>
      tx.update(team).set({ name: 'umbenannt' }).where(eq(team.tenantId, tenantB)).returning(),
    );
    expect(updated).toHaveLength(0);

    const deleted = await withContext(app.db, { userId: userMH, tenantId: tenantA }, (tx) =>
      tx.delete(team).where(eq(team.tenantId, tenantB)).returning(),
    );
    expect(deleted).toHaveLength(0);
  });

  it('zusammengesetzte Fremdschlüssel verhindern Verweise über Mandantengrenzen (auch als Eigentümer)', async () => {
    const [rootB] = await owner.db.select().from(orgUnit).where(eq(orgUnit.tenantId, tenantB));
    await expectDbError(
      owner.db.insert(team).values({ tenantId: tenantA, orgUnitId: rootB!.id, name: 'Kreuzverweis' }),
      /team_org_unit_fk/,
    );
  });

  it('der Kontext sickert nicht über den Verbindungspool durch', async () => {
    await withContext(app.db, { userId: userMH, tenantId: tenantA }, (tx) => tx.select().from(team));
    for (let i = 0; i < 4; i++) {
      const res = await app.pool.query(`select count(*)::int as n from team`);
      expect(res.rows[0].n).toBe(0);
    }
  });
});

describe('1.5.2 Mitgliedschaften und Firmenwechsel', () => {
  it('ein Nutzer sieht vor der Mandantenwahl nur die eigenen Mitgliedschaften und deren Firmen', async () => {
    const mh = await withContext(app.db, { userId: userMH, tenantId: null }, async (tx) => ({
      memberships: await tx.select().from(tenantMembership),
      tenants: await tx.select().from(tenant),
    }));
    expect(mh.memberships.every((m) => m.userId === userMH)).toBe(true);
    expect(mh.tenants.map((t) => t.name).sort()).toEqual([DEMO_TENANT_NAME, DEMO_TENANT_2_NAME].sort());

    const jn = await withContext(app.db, { userId: userJN, tenantId: null }, (tx) => tx.select().from(tenant));
    expect(jn.map((t) => t.name)).toEqual([DEMO_TENANT_NAME]);
  });

  it('gespeicherte Ansichten sind nur für den eigenen Nutzer sichtbar und schreibbar (11.1)', async () => {
    await withContext(app.db, { userId: userJN, tenantId: null }, (tx) =>
      tx.insert(userPreference).values({ userId: userJN, lastRoute: '/' }).onConflictDoNothing(),
    );
    const asMH = await withContext(app.db, { userId: userMH, tenantId: null }, (tx) => tx.select().from(userPreference));
    expect(asMH.find((p) => p.userId === userJN)).toBeUndefined();
    await expectDbError(
      withContext(app.db, { userId: userMH, tenantId: null }, (tx) =>
        tx.insert(userPreference).values({ userId: userJN, lastRoute: '/hack' }),
      ),
      /row-level security|duplicate key/,
    );
  });
});

describe('0.5 Änderungsverfolgung', () => {
  it('protokolliert Änderungen mit Nutzer; das Protokoll ist für die App nicht veränderbar', async () => {
    const [root] = await owner.db.select().from(orgUnit).where(eq(orgUnit.tenantId, tenantA));
    const created = await withContext(app.db, { userId: userMH, tenantId: tenantA, changeReason: 'Test' }, async (tx) => {
      const [t] = await tx.insert(team).values({ tenantId: tenantA, orgUnitId: root!.id, name: 'Audit-Team' }).returning();
      await tx.update(team).set({ name: 'Audit-Team 2' }).where(eq(team.id, t!.id));
      return t!;
    });
    expect(created.createdBy).toBe(userMH);
    const log = await withContext(app.db, { userId: userMH, tenantId: tenantA }, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.rowId, created.id)),
    );
    expect(log.map((l) => l.action)).toEqual(['insert', 'update']);
    expect(log.every((l) => l.changedBy === userMH && l.reason === 'Test')).toBe(true);

    await expectDbError(
      withContext(app.db, { userId: userMH, tenantId: tenantA }, (tx) =>
        tx.update(auditLog).set({ reason: 'manipuliert' }).where(eq(auditLog.rowId, created.id)),
      ),
      /permission denied/,
    );
    await expectDbError(
      withContext(app.db, { userId: userMH, tenantId: tenantA }, (tx) =>
        tx.insert(auditLog).values({ tenantId: tenantA, tableName: 'x', rowId: 'x', action: 'insert' }),
      ),
      /permission denied/,
    );

    await withContext(app.db, { userId: userMH, tenantId: tenantA }, (tx) => tx.delete(team).where(eq(team.id, created.id)));
  });
});
