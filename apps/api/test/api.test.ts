/**
 * API-Tests gegen die Testdatenbank (als pulse_app): Anmeldung (1.5.2, 11.1), Firmenwechsel,
 * serverseitige Rechteprüfung (1.4) und Mandantentrennung über die API (1.5.1).
 */
import { createDb, DEMO_PASSWORD, DEMO_TENANT_2_NAME, DEMO_TENANT_NAME, loadRootEnv, requireEnv, type DbHandle } from '@pulse/db';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';

let handle: DbHandle;
let app: FastifyInstance;

beforeAll(async () => {
  loadRootEnv();
  const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: requireEnv('TEST_DATABASE_URL'), AUTH_MODE: 'dev' });
  handle = createDb(config.DATABASE_URL, 4);
  app = await buildApp({ db: handle.db, config });
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
});

function cookieOf(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name === 'pulse_session');
  if (!c) throw new Error('kein Sitzungscookie');
  return `pulse_session=${c.value}`;
}

async function login(shortcode: string, password = DEMO_PASSWORD): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/dev-login', payload: { shortcode, password } });
  expect(res.statusCode).toBe(200);
  return cookieOf(res);
}

async function get(url: string, cookie?: string) {
  return app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });
}

describe('11.1 / 1.5.2 Anmeldung', () => {
  it('Anmeldeseite listet die Nutzerkürzel (Dev-Login)', async () => {
    const res = await get('/api/v1/auth/config');
    expect(res.json()).toMatchObject({ mode: 'dev' });
    const codes = res.json().users.map((u: { shortcode: string }) => u.shortcode);
    expect(codes).toEqual(expect.arrayContaining(['JN', 'MH', 'SK', 'TW']));
    expect(codes).toEqual([...codes].sort());
  });

  it('falsches Passwort wird abgewiesen', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/dev-login', payload: { shortcode: 'MH', password: 'falsch' } });
    expect(res.statusCode).toBe(401);
    expect(res.cookies.find((c) => c.name === 'pulse_session')).toBeUndefined();
  });

  it('ohne oder mit manipulierter Sitzung gibt es keinen Zugriff', async () => {
    expect((await get('/api/v1/me')).statusCode).toBe(401);
    const cookie = await login('JN');
    const tampered = cookie.replace(/.$/, (ch) => (ch === 'A' ? 'B' : 'A'));
    expect((await get('/api/v1/me', tampered)).statusCode).toBe(401);
  });

  it('nach dem Abmelden ist die Sitzung gelöscht', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/logout' });
    const cleared = res.cookies.find((c) => c.name === 'pulse_session');
    expect(cleared?.value).toBe('');
  });
});

describe('1.4 Rechte und 1.5 Mehrfirmen-Betrieb über die API', () => {
  it('Geschäftsführung: zwei Firmen, alle Rechte', async () => {
    const cookie = await login('MH');
    const me = (await get('/api/v1/me', cookie)).json();
    expect(me.user.shortcode).toBe('MH');
    expect(me.tenants.map((t: { name: string }) => t.name)).toEqual([DEMO_TENANT_NAME, DEMO_TENANT_2_NAME]);
    expect(me.permissions).toContain('users.manage');
    expect((await get('/api/v1/access/roles', cookie)).statusCode).toBe(200);
  });

  it('Mitarbeiter: nur eigene Firma, keine Verwaltungsrechte (serverseitig geprüft)', async () => {
    const cookie = await login('JN');
    const me = (await get('/api/v1/me', cookie)).json();
    expect(me.tenants).toHaveLength(1);
    expect(me.permissions).not.toContain('users.manage');
    const roles = await get('/api/v1/access/roles', cookie);
    expect(roles.statusCode).toBe(403);
    expect(roles.json().error).toBe('forbidden');
    expect((await get('/api/v1/org/structure', cookie)).statusCode).toBe(200);
  });

  it('Teamleiter hat Rechte nur im Geltungsbereich, nicht mandantenweit', async () => {
    const cookie = await login('TW');
    const me = (await get('/api/v1/me', cookie)).json();
    expect(me.permissions).toContain('timesheet.approve');
    expect((await get('/api/v1/access/roles', cookie)).statusCode).toBe(403);
  });

  it('Firmenwechsel zeigt nur Daten der aktiven Firma', async () => {
    let cookie = await login('MH');
    const me = (await get('/api/v1/me', cookie)).json();
    const t1 = me.tenants.find((t: { name: string }) => t.name === DEMO_TENANT_NAME).id;
    const t2 = me.tenants.find((t: { name: string }) => t.name === DEMO_TENANT_2_NAME).id;

    const s1 = (await get('/api/v1/org/structure', cookie)).json();
    expect(s1.tenant.id).toBe(t1);
    const teams1 = s1.orgUnits.flatMap((u: { teams: { name: string }[] }) => u.teams.map((t) => t.name));
    expect(teams1).toEqual(
      expect.arrayContaining(['Team Hochbau', 'Team Städtebau', 'Verwaltung München', 'Team Leipzig', 'Verwaltung Leipzig']),
    );
    expect(teams1).not.toContain('Team Tragwerksplanung');

    const sw = await app.inject({ method: 'POST', url: '/api/v1/me/tenant', headers: { cookie }, payload: { tenantId: t2 } });
    expect(sw.statusCode).toBe(200);
    cookie = cookieOf(sw);
    const s2 = (await get('/api/v1/org/structure', cookie)).json();
    expect(s2.tenant.id).toBe(t2);
    expect(s2.orgUnits.flatMap((u: { teams: { name: string }[] }) => u.teams.map((t) => t.name))).toEqual([
      'Team Tragwerksplanung',
      'Verwaltung Köln',
    ]);
    // gemerkt für die nächste Anmeldung (11.1 gespeicherte Ansicht)
    const again = await login('MH');
    expect((await get('/api/v1/me', again)).json().activeTenantId).toBe(t2);
    await app.inject({ method: 'POST', url: '/api/v1/me/tenant', headers: { cookie: again }, payload: { tenantId: t1 } });
  });

  it('Wechsel in eine Firma ohne Mitgliedschaft wird abgewiesen', async () => {
    const mh = await login('MH');
    const t2 = (await get('/api/v1/me', mh)).json().tenants.find((t: { name: string }) => t.name === DEMO_TENANT_2_NAME).id;
    const jn = await login('JN');
    const res = await app.inject({ method: 'POST', url: '/api/v1/me/tenant', headers: { cookie: jn }, payload: { tenantId: t2 } });
    expect(res.statusCode).toBe(403);
  });
});

describe('11.1 Gespeicherte Ansicht', () => {
  it('speichert zuletzt geöffnete Seite, Seitenleiste und Modus je Nutzer', async () => {
    const cookie = await login('TW');
    const put = await app.inject({
      method: 'PUT',
      url: '/api/v1/me/preferences',
      headers: { cookie },
      payload: { lastRoute: '/stammdaten/organisation', sidebarCollapsed: true, sidebarOpenGroup: 'stammdaten', theme: 'dark' },
    });
    expect(put.statusCode).toBe(200);
    const me = (await get('/api/v1/me', cookie)).json();
    expect(me.preferences).toEqual({
      lastRoute: '/stammdaten/organisation',
      sidebarCollapsed: true,
      sidebarOpenGroup: 'stammdaten',
      theme: 'dark',
    });
    const bad = await app.inject({ method: 'PUT', url: '/api/v1/me/preferences', headers: { cookie }, payload: { theme: 'pink' } });
    expect(bad.statusCode).toBe(400);
  });
});
