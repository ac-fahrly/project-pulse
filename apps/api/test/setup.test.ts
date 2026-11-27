/**
 * Betrieb ohne Demodaten (26.11.2026): Passwort-Anmeldung mit Sperre, Passwort ändern/neu setzen, Rollen zuweisen
 * und beenden (1.4) sowie die Ersteinrichtung einer leeren Installation.
 * Läuft als letzte Datei (vitest.config.ts): am Ende werden alle Mandanten und Nutzer der Testdatenbank gelöscht,
 * um die leere Installation zu prüfen. Die Testdatenbank wird vor jedem Lauf neu aufgesetzt.
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, schema, type DbHandle } from '@pulse/db';
import { sql } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';

const SETUP_TOKEN = 'test-setup-token-123';
let handle: DbHandle;
let owner: DbHandle;
let app: FastifyInstance;

beforeAll(async () => {
  loadRootEnv();
  const base = { ...process.env, NODE_ENV: 'test', DATABASE_URL: requireEnv('TEST_DATABASE_URL') } as const;
  handle = createDb(base.DATABASE_URL, 4);
  owner = createDb(requireEnv('TEST_DATABASE_OWNER_URL'), 1);
  app = await buildApp({ db: handle.db, config: loadConfig({ ...base, AUTH_MODE: 'password', SETUP_TOKEN, PULSE_MODULES: 'mvp' }) });
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
  await owner?.close();
});

const cookieOf = (res: LightMyRequestResponse) => {
  const c = res.cookies.find((x) => x.name === 'pulse_session');
  return c ? `pulse_session=${c.value}` : null;
};
const post = (url: string, payload: unknown, cookie?: string | null, method: 'POST' | 'PUT' = 'POST') =>
  app.inject({ method, url: `/api/v1${url}`, payload: payload as object, headers: cookie ? { cookie } : {} });
const get = (url: string, cookie?: string | null) => app.inject({ method: 'GET', url: `/api/v1${url}`, headers: cookie ? { cookie } : {} });
async function login(loginId: string, password: string): Promise<string> {
  const res = await post('/auth/login', { login: loginId, password });
  expect(res.statusCode, res.body).toBe(200);
  return cookieOf(res)!;
}

describe('Betrieb: Passwort-Anmeldung', () => {
  it('meldet den Modus ohne Liste der Kürzel; der Dev-Login ist gesperrt', async () => {
    const config = (await get('/auth/config')).json();
    expect(config).toEqual({ mode: 'password', setupRequired: false, setupEnabled: true });
    expect((await post('/auth/dev-login', { shortcode: 'MH', password: DEMO_PASSWORD })).statusCode).toBe(404);
  });

  it('meldet mit Kürzel oder E-Mail an (Groß-/Kleinschreibung egal)', async () => {
    await login('mh', DEMO_PASSWORD);
    await login('MH@demo.invalid', DEMO_PASSWORD);
    const res = await post('/auth/login', { login: 'MH', password: 'falsch' });
    expect(res.statusCode).toBe(401);
    expect(res.json().message).toBe('Kennung oder Passwort ist falsch.');
    expect((await post('/auth/login', { login: 'XX', password: 'falsch' })).statusCode).toBe(401);
  });

  it('sperrt nach 5 Fehlversuchen je Kennung', async () => {
    for (let i = 0; i < 5; i++) expect((await post('/auth/login', { login: 'SK', password: `falsch-${i}` })).statusCode).toBe(401);
    const blocked = await post('/auth/login', { login: 'SK', password: DEMO_PASSWORD });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error).toBe('too_many_attempts');
    // andere Kennung bleibt möglich
    await login('TW', DEMO_PASSWORD);
  });

  it('ändert das eigene Passwort (mind. 10 Zeichen, altes muss stimmen)', async () => {
    const cookie = await login('EH', DEMO_PASSWORD);
    expect((await post('/me/password', { currentPassword: 'falsch', newPassword: 'neues-passwort-1' }, cookie, 'PUT')).json().error).toBe('invalid_password');
    const short = await post('/me/password', { currentPassword: DEMO_PASSWORD, newPassword: 'kurz' }, cookie, 'PUT');
    expect(short.statusCode).toBe(400);
    expect(short.json().message).toContain('mindestens 10 Zeichen');
    expect((await post('/me/password', { currentPassword: DEMO_PASSWORD, newPassword: 'neues-passwort-1' }, cookie, 'PUT')).statusCode).toBe(200);
    expect((await post('/auth/login', { login: 'EH', password: DEMO_PASSWORD })).statusCode).toBe(401);
    await login('EH', 'neues-passwort-1');
  });

  it('Verwaltung der Zugänge setzt ein Passwort neu', async () => {
    const admin = await login('MH', DEMO_PASSWORD);
    const employees = (await get('/employees', admin)).json() as { id: string; shortcode: string }[];
    const jn = employees.find((e) => e.shortcode === 'JN')!;
    expect((await post(`/employees/${jn.id}/login/password`, { password: 'kurz' }, admin, 'PUT')).statusCode).toBe(400);
    expect((await post(`/employees/${jn.id}/login/password`, { password: 'start-passwort-jn' }, admin, 'PUT')).statusCode).toBe(200);
    const jnCookie = await login('JN', 'start-passwort-jn');
    // neues Login: Startpasswort ebenfalls mit mindestens 10 Zeichen
    const noLogin = employees.find((e) => !['MH', 'TW', 'SK', 'JN', 'EH'].includes(e.shortcode))!;
    const shortStart = await post(`/employees/${noLogin.id}/login`, { mode: 'create', loginShortcode: 'NEU1', password: 'kurz-123' }, admin);
    expect(shortStart.statusCode).toBe(400);
    expect(shortStart.json().message).toContain('mindestens 10 Zeichen');
    // ohne „Nutzer, Rollen und Rechte verwalten“ nicht erlaubt
    expect((await post(`/employees/${jn.id}/login/password`, { password: 'noch-ein-passwort' }, jnCookie, 'PUT')).statusCode).toBe(403);
  });
});

describe('1.4 Rollen zuweisen und beenden', () => {
  it('weist eine Rolle zu, beendet sie und lässt nie ohne Verwaltung der Zugänge zurück', async () => {
    const admin = await login('MH', DEMO_PASSWORD);
    const roles = (await get('/access/roles', admin)).json() as { roles: { id: string; systemKey: string | null; assignments: { id: string; user: string; validTo: string | null }[] }[] };
    const members = (await get('/access/members', admin)).json() as { membershipId: string; label: string }[];
    const jn = members.find((m) => m.label.startsWith('JN'))!;
    const administration = roles.roles.find((r) => r.systemKey === 'administration')!;

    const created = await post('/access/assignments', { roleId: administration.id, membershipId: jn.membershipId, scopeType: 'tenant', scopeId: null, validFrom: '2026-01-01' }, admin);
    expect(created.statusCode, created.body).toBe(200);
    const jnCookie = await login('JN', 'start-passwort-jn');
    expect(((await get('/me', jnCookie)).json() as { permissions: string[] }).permissions).toContain('payments.manage');

    const id = created.json().id as string;
    expect((await post(`/access/assignments/${id}/end`, { validTo: '2026-01-31' }, admin)).statusCode).toBe(200);
    expect(((await get('/me', jnCookie)).json() as { permissions: string[] }).permissions).not.toContain('payments.manage');
    // Team/OE brauchen einen Bereich
    expect((await post('/access/assignments', { roleId: administration.id, membershipId: jn.membershipId, scopeType: 'team', scopeId: null, validFrom: '2026-01-01' }, admin)).statusCode).toBe(400);

    // Einzige Geschäftsführung: nicht beendbar
    const management = roles.roles.find((r) => r.systemKey === 'management')!;
    const own = management.assignments.find((a) => a.user.startsWith('MH') && a.validTo === null)!;
    const last = await post(`/access/assignments/${own.id}/end`, { validTo: '2026-12-31' }, admin);
    expect(last.statusCode).toBe(409);
    expect(last.json().error).toBe('last_admin');
  });
});

/** Nur Testdatenbank: alle Mandanten und Nutzer löschen. GoBD-Sperren (Trigger) dafür in der Transaktion kurz aus. */
async function wipeTestDatabase(): Promise<void> {
  if (!requireEnv('TEST_DATABASE_OWNER_URL').includes('_test')) throw new Error('nur gegen die Testdatenbank');
  await owner.db.transaction(async (tx) => {
    const tables = await tx.execute<{ name: string }>(
      sql`select distinct c.relname as name from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
          where not t.tgisinternal and n.nspname = 'public'`,
    );
    for (const t of tables.rows) await tx.execute(sql.raw(`alter table "${t.name}" disable trigger user`));
    await tx.execute(sql`delete from tenant`);
    await tx.execute(sql`delete from user_account`);
    for (const t of tables.rows) await tx.execute(sql.raw(`alter table "${t.name}" enable trigger user`));
  });
}

describe('Ersteinrichtung einer leeren Installation', () => {
  const valid = {
    setupToken: SETUP_TOKEN,
    company: { name: 'Ingenieurbüro Test GmbH', street: 'Hauptstraße 1', postalCode: '80331', city: 'München', region: 'BY', firstFiscalYear: 2026 },
    admin: { firstName: 'Anna', lastName: 'Admin', shortcode: 'aa', email: 'Anna@Example.de', password: 'sicheres-passwort' },
  };

  it('ist gesperrt, solange es Daten gibt, und prüft den Einrichtungscode', async () => {
    expect((await post('/setup', { ...valid, setupToken: 'falscher-code-xyz' })).statusCode).toBe(403);
    const done = await post('/setup', valid);
    expect(done.statusCode).toBe(409);
    expect(done.json().error).toBe('setup_done');
  });

  it('legt in der leeren Installation Firma und ersten Zugang (Geschäftsführung) an', async () => {
    await wipeTestDatabase();
    expect((await get('/auth/config')).json().setupRequired).toBe(true);

    const short = await post('/setup', { ...valid, admin: { ...valid.admin, password: 'kurz' } });
    expect(short.statusCode).toBe(400);
    expect((await post('/setup', { ...valid, company: { ...valid.company, region: 'XX' } })).statusCode).toBe(400);

    const res = await post('/setup', valid);
    expect(res.statusCode, res.body).toBe(200);
    const cookie = cookieOf(res);
    const me = (await get('/me', cookie)).json() as { user: { shortcode: string }; tenants: { name: string; isDemo: boolean }[]; permissions: string[] };
    expect(me.user.shortcode).toBe('AA');
    expect(me.tenants).toEqual([expect.objectContaining({ name: 'Ingenieurbüro Test GmbH', isDemo: false })]);
    expect(me.permissions).toEqual(expect.arrayContaining(['users.manage', 'targets.edit', 'invoice_out.approve']));

    // Grundausstattung: Firma als oberste OE, Mitarbeiter-Datensatz der GF, keine Demo-Projekte
    const org = (await get('/org/structure', cookie)).json() as { orgUnits: { name: string }[] };
    expect(org.orgUnits.map((u) => u.name)).toEqual(['Ingenieurbüro Test GmbH']);
    const employees = (await get('/employees', cookie)).json() as { shortcode: string }[];
    expect(employees.map((e) => e.shortcode)).toEqual(['AA']);
    const projects = (await get('/projects', cookie)).json() as { isOverheadProject?: boolean; systemKind?: string | null }[];
    expect(projects.every((p) => p.isOverheadProject)).toBe(true);
    const profile = await owner.db.select().from(schema.tenantProfile);
    expect(profile[0]).toMatchObject({ street: 'Hauptstraße 1', postalCode: '80331', city: 'München' });

    // Anmeldung mit E-Mail, zweite Einrichtung abgewiesen
    await login('anna@example.de', 'sicheres-passwort');
    expect((await get('/auth/config')).json().setupRequired).toBe(false);
    expect((await post('/setup', { ...valid, admin: { ...valid.admin, shortcode: 'BB', email: 'b@example.de' } })).json().error).toBe('setup_done');
  });

  it('ohne Einrichtungscode oder im Dev-Login gibt es keine Einrichtung im Browser', async () => {
    const base = { ...process.env, NODE_ENV: 'test', DATABASE_URL: requireEnv('TEST_DATABASE_URL') } as const;
    for (const extra of [{ AUTH_MODE: 'password', SETUP_TOKEN: '' }, { AUTH_MODE: 'dev', SETUP_TOKEN }]) {
      const other = await buildApp({ db: handle.db, config: loadConfig({ ...base, ...extra }) });
      const res = await other.inject({ method: 'POST', url: '/api/v1/setup', payload: valid });
      expect(res.statusCode).toBe(404);
      await other.close();
    }
  });
});
