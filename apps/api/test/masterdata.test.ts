/**
 * Phase 2 über die API: Organisation (1.2, 1.3), Mitarbeiter (2.1), Kostenrahmen (2.2), Adressen (2.3),
 * Vorlagen (2.4), Einrichtung (11.2) – inklusive Rechten und Versionierung „gültig ab“.
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, type DbHandle } from '@pulse/db';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';

let handle: DbHandle;
let app: FastifyInstance;
const cookies: Record<string, string> = {};

beforeAll(async () => {
  loadRootEnv();
  const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: requireEnv('TEST_DATABASE_URL'), AUTH_MODE: 'dev' });
  handle = createDb(config.DATABASE_URL, 4);
  app = await buildApp({ db: handle.db, config });
  for (const sc of ['MH', 'TW', 'SK', 'JN']) cookies[sc] = await login(sc);
});

afterAll(async () => {
  await app?.close();
  await handle?.close();
});

function cookieOf(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name === 'pulse_session');
  if (!c) throw new Error(`kein Sitzungscookie: ${res.body}`);
  return `pulse_session=${c.value}`;
}

async function login(shortcode: string, password = DEMO_PASSWORD): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/dev-login', payload: { shortcode, password } });
  return cookieOf(res);
}

const call = (as: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie: cookies[as]! }, ...(payload !== undefined ? { payload: payload as object } : {}) });

type Emp = { id: string; shortcode: string; teamName: string; fte: string; status: string; canEdit: boolean };
const employees = async (as: string) => (await call(as, 'GET', '/employees')).json() as Emp[];
const empId = async (sc: string) => (await employees('MH')).find((e) => e.shortcode === sc)!.id;

describe('1.3 Teamleiter-Rechte werden aus der Zuordnung abgeleitet', () => {
  it('TW (Teamleiter Hochbau) sieht nur sein Team, ohne Gehaltsdaten', async () => {
    const list = await employees('TW');
    const codes = list.map((e) => e.shortcode).sort();
    expect(codes).toEqual(['DF', 'FK', 'JN', 'LB', 'TW']);
    expect(list.every((e) => e.teamName === 'Team Hochbau' && !e.canEdit)).toBe(true);
    const detail = (await call('TW', 'GET', `/employees/${list.find((e) => e.shortcode === 'LB')!.id}`)).json();
    expect(detail.salaryPeriods).toBeNull();
    expect(detail.access.canSeeSalary).toBe(false);
    // fremdes Team: nicht auffindbar
    expect((await call('TW', 'GET', `/employees/${await empId('AS')}`)).statusCode).toBe(404);
  });

  it('SK (Teamleiterin der OE Leipzig) sieht alle Teams ihrer OE', async () => {
    const codes = (await employees('SK')).map((e) => e.shortcode).sort();
    expect(codes).toEqual(['HB', 'MZ', 'SK', 'UL']);
  });

  it('Mitarbeiter ohne „Mitarbeiter sehen“ bekommen keine Liste', async () => {
    expect((await call('JN', 'GET', '/employees')).statusCode).toBe(403);
  });
});

describe('2.1 Mitarbeiterstamm', () => {
  it('Liste zeigt Team zum Stichtag, Teilzeit-FTE und Status (Teamwechsel JN zum 1.7.2026)', async () => {
    const list = await employees('MH');
    const by = (sc: string) => list.find((e) => e.shortcode === sc)!;
    expect(by('JN').teamName).toBe('Team Hochbau');
    expect(by('LB').fte).toBe('0.80');
    expect(by('CW').fte).toBe('0.50');
    expect(by('TW').fte).toBe('1.00');
    const detail = (await call('MH', 'GET', `/employees/${by('JN').id}`)).json();
    expect(detail.teamAssignments.map((a: { teamName: string }) => a.teamName)).toEqual(['Team Städtebau', 'Team Hochbau']);
    expect(detail.salaryPeriods).toHaveLength(1);
  });

  it('anlegen, neuer Beschäftigungszeitraum beendet den laufenden am Vortag (2.1.2)', async () => {
    const lookups = (await call('MH', 'GET', '/employees-lookups')).json();
    const team = lookups.teams.find((t: { name: string }) => t.name === 'Team Städtebau');
    const operative = lookups.categories.find((c: { name: string }) => c.name === 'Operativ');
    const res = await call('MH', 'POST', '/employees', {
      shortcode: 'nt',
      firstName: 'Nora',
      lastName: 'Test',
      teamId: team.id,
      entryDate: '2027-01-01',
      categoryId: operative.id,
      weekMinutes: [480, 480, 480, 480, 480, 0, 0],
    });
    expect(res.statusCode).toBe(200);
    const id = res.json().id;
    const dup = await call('MH', 'POST', '/employees', {
      shortcode: 'NT',
      firstName: 'X',
      lastName: 'Y',
      teamId: team.id,
      entryDate: '2027-01-01',
      categoryId: operative.id,
      weekMinutes: [0, 0, 0, 0, 0, 0, 0],
    });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().message).toMatch(/Kürzel/);

    const next = await call('MH', 'POST', `/employees/${id}/employment-periods`, {
      validFrom: '2027-07-01',
      categoryId: operative.id,
      weekMinutes: [360, 360, 360, 360, 0, 0, 0],
      vacationDaysPerYear: '30',
      breakModel: { statutory: true, windows: [] },
    });
    expect(next.statusCode).toBe(200);
    const detail = (await call('MH', 'GET', `/employees/${id}`)).json();
    expect(detail.employmentPeriods.map((p: { validFrom: string; validTo: string | null; fte: string }) => [p.validFrom, p.validTo, p.fte])).toEqual([
      ['2027-01-01', '2027-06-30', '1.0000'],
      ['2027-07-01', null, '0.6000'],
    ]);

    // nicht vor der letzten Version (Grundregel 2)
    const back = await call('MH', 'POST', `/employees/${id}/employment-periods`, {
      validFrom: '2027-03-01',
      categoryId: operative.id,
      weekMinutes: [480, 480, 480, 480, 480, 0, 0],
      vacationDaysPerYear: '30',
    });
    expect(back.statusCode).toBe(409);

    // Korrektur: noch nicht begonnene letzte Version löschen öffnet die vorige wieder
    const del = await call('MH', 'DELETE', `/employees/${id}/employment-periods/${next.json().id}`);
    expect(del.statusCode).toBe(200);
    const after = (await call('MH', 'GET', `/employees/${id}`)).json();
    expect(after.employmentPeriods).toHaveLength(1);
    expect(after.employmentPeriods[0].validTo).toBeNull();
  });

  it('bereits begonnene Versionen lassen sich nicht löschen', async () => {
    const detail = (await call('MH', 'GET', `/employees/${await empId('LB')}`)).json();
    const res = await call('MH', 'DELETE', `/employees/${detail.id}/salary-periods/${detail.salaryPeriods[1].id}`);
    expect(res.statusCode).toBe(409);
  });

  it('freie Mitarbeiter: kein Urlaubsanspruch; vereinbarter Satz als eigene Version (2.1.1)', async () => {
    const lookups = (await call('MH', 'GET', '/employees-lookups')).json();
    const freelancer = lookups.categories.find((c: { isFreelancer: boolean }) => c.isFreelancer);
    const df = await empId('DF');
    const bad = await call('MH', 'POST', `/employees/${df}/employment-periods`, {
      validFrom: '2030-01-01',
      categoryId: freelancer.id,
      weekMinutes: [480, 0, 0, 0, 0, 0, 0],
      vacationDaysPerYear: '20',
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message).toMatch(/keinen Urlaubsanspruch/);
    const rate = await call('MH', 'POST', `/employees/${df}/freelancer-rates`, { validFrom: '2030-01-01', agreedRateCents: 7000, addOverheadShare: false });
    expect(rate.statusCode).toBe(200);
    const detail = (await call('MH', 'GET', `/employees/${df}`)).json();
    expect(detail.freelancerRates.map((r: { validTo: string | null; agreedRateCents: number }) => [r.validTo, r.agreedRateCents])).toEqual([
      ['2029-12-31', 6500],
      [null, 7000],
    ]);
  });

  it('Stundensätze je Satzart und OE getrennt versioniert (2.1.4)', async () => {
    const mz = await empId('MZ');
    const r1 = await call('MH', 'POST', `/employees/${mz}/hourly-rates`, { validFrom: '2030-01-01', kind: 'employee_cost', orgUnitId: null, rateCents: 3500 });
    expect(r1.statusCode).toBe(200);
    const detail = (await call('MH', 'GET', `/employees/${mz}`)).json();
    const project = detail.hourlyRates.find((r: { kind: string }) => r.kind === 'project');
    expect(project.validTo).toBeNull();
  });

  it('Login verknüpfen legt Mitgliedschaft mit Rolle „Mitarbeiter“ an (1.5.2)', async () => {
    const fk = await empId('FK');
    const res = await call('MH', 'POST', `/employees/${fk}/login`, { mode: 'create', loginShortcode: 'fk', password: 'geheim123' });
    expect(res.statusCode).toBe(200);
    const cookie = await login('FK', 'geheim123');
    const me = (await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie } })).json();
    expect(me.tenants).toHaveLength(1);
    expect(me.permissions).toContain('time.own');
    expect((await call('TW', 'POST', `/employees/${fk}/login`, { mode: 'link', loginShortcode: 'JN' })).statusCode).toBe(403);
  });
});

describe('1.2 / 1.3 Organisation pflegen', () => {
  it('OE und Team anlegen; Teamleiter muss Teammitglied sein; Overhead-Teams ohne Teamleiter', async () => {
    const structure = (await call('MH', 'GET', '/org/structure')).json();
    const root = structure.orgUnits.find((u: { parentId: string | null }) => u.parentId === null);
    const ou = await call('MH', 'POST', '/org/units', { parentId: root.id, name: 'Standort Augsburg', city: 'Augsburg', holidayCountry: 'DE', holidayRegion: 'BY' });
    expect(ou.statusCode).toBe(200);
    expect((await call('MH', 'POST', '/org/units', { parentId: root.id, name: 'X', holidayCountry: 'DE', holidayRegion: 'XX' })).statusCode).toBe(400);
    const team = await call('MH', 'POST', '/org/teams', { orgUnitId: ou.json().id, name: 'Team Augsburg' });
    expect(team.statusCode).toBe(200);
    const notMember = await call('MH', 'POST', `/org/teams/${team.json().id}/leaders`, { employeeId: await empId('TW'), validFrom: '2030-01-01' });
    expect(notMember.statusCode).toBe(400);
    const overhead = structure.orgUnits.flatMap((u: { teams: { id: string; isOverhead: boolean }[] }) => u.teams).find((t: { isOverhead: boolean }) => t.isOverhead);
    expect((await call('MH', 'POST', `/org/teams/${overhead.id}/leaders`, { employeeId: await empId('EH'), validFrom: '2030-01-01' })).statusCode).toBe(400);
    expect((await call('TW', 'POST', '/org/teams', { orgUnitId: root.id, name: 'Unbefugt' })).statusCode).toBe(403);
  });
});

describe('2.2 Kostenrahmen', () => {
  it('Vorlagen-Kostenarten sind verbindlich; Unterkonten erben Typ und Stundensatz-Ausschluss', async () => {
    const types = (await call('MH', 'GET', '/master/cost-types')).json() as { id: string; number: number; templateNumber: number | null }[];
    const t2998 = types.find((t) => t.number === 2998)!;
    expect((await call('MH', 'PATCH', `/master/cost-types/${t2998.id}`, { name: 'umbenannt' })).statusCode).toBe(409);
    const sub = await call('MH', 'POST', '/master/cost-types', { parentId: t2998.id, number: 2991, name: 'Fachplaner' });
    expect(sub.statusCode).toBe(200);
    const after = (await call('MH', 'GET', '/master/cost-types')).json() as { id: string; kpiType: string; excludedFromRate: boolean }[];
    expect(after.find((t) => t.id === sub.json().id)).toMatchObject({ kpiType: 'subcontractor', excludedFromRate: true });
    const t3000 = types.find((t) => t.number === 3000)!;
    expect((await call('MH', 'POST', '/master/cost-types', { parentId: t3000.id, number: 3999, name: 'Erlös' })).statusCode).toBe(400);
    expect((await call('MH', 'POST', '/master/cost-types', { parentId: t2998.id, number: 2991, name: 'doppelt' })).statusCode).toBe(409);
  });
});

describe('2.3 Adressen', () => {
  it('Auftraggeber mit Zahlungsziel; E-Rechnung wird für gewerbliche Auftraggeber vorgeschlagen (7.1)', async () => {
    const res = await call('MH', 'POST', '/addresses', { name: 'Bauträger Nord GmbH', roles: ['client'], clientType: 'commercial', paymentTermDays: 21 });
    expect(res.statusCode).toBe(200);
    const detail = (await call('MH', 'GET', `/addresses/${res.json().id}`)).json();
    expect(detail).toMatchObject({ eInvoiceFormat: 'xrechnung', paymentTermDays: 21 });
    const c = await call('MH', 'POST', `/addresses/${res.json().id}/contacts`, { lastName: 'Nord', isPrimary: true });
    expect(c.statusCode).toBe(200);
    // reiner Mitarbeiter ohne Projektbezug (FK, Login aus dem Test oben) sieht keine Adressen
    const fk = await login('FK', 'geheim123');
    expect((await app.inject({ method: 'GET', url: '/api/v1/addresses', headers: { cookie: fk } })).statusCode).toBe(403);
    expect((await call('MH', 'POST', '/addresses', { name: 'X', roles: ['kunde'] })).statusCode).toBe(400);
  });
});

describe('2.4 Vorlagen', () => {
  it('Feiertage je Region mit halben Tagen aus den Mandantenoptionen', async () => {
    const h = (await call('JN', 'GET', '/templates/holidays?country=DE&region=SN&year=2026')).json() as { date: string; fraction: number }[];
    expect(h.find((x) => x.date === '2026-11-18')).toBeDefined();
    expect(h.filter((x) => x.fraction === 0.5).map((x) => x.date)).toEqual(['2026-12-24', '2026-12-31']);
  });

  it('Tätigkeiten: OE Leipzig blendet „Fahrzeit“ aus und ergänzt „Bestandsaufnahme“', async () => {
    const structure = (await call('MH', 'GET', '/org/structure')).json();
    const leipzig = structure.orgUnits.find((u: { name: string }) => u.name === 'Niederlassung Leipzig');
    const res = (await call('MH', 'GET', `/activities?orgUnitId=${leipzig.id}`)).json();
    const names = res.effective.map((a: { name: string }) => a.name);
    expect(names).toContain('Bestandsaufnahme');
    expect(names).not.toContain('Fahrzeit');
    expect(res.inherited.map((a: { name: string }) => a.name)).toContain('Fahrzeit');
  });
});

describe('11.2 Einrichtung (minimal)', () => {
  it('IBAN wird geprüft; Firmenstandard nur als neue Version ab Datum', async () => {
    expect((await call('MH', 'POST', '/settings/bank-accounts', { name: 'Falsch', iban: 'DE00 1234 5678 9012 3456 78' })).statusCode).toBe(400);
    expect((await call('MH', 'POST', '/settings/bank-accounts', { name: 'Zweitkonto', iban: 'DE02 1203 0000 0000 2020 51' })).statusCode).toBe(200);
    expect((await call('MH', 'POST', '/settings/work-time-standards', { validFrom: '2025-06-01', weeklyMinutes: 2340 })).statusCode).toBe(409);
    expect((await call('MH', 'POST', '/settings/work-time-standards', { validFrom: '2030-01-01', weeklyMinutes: 2340 })).statusCode).toBe(200);
    const s = (await call('MH', 'GET', '/settings/company')).json();
    expect(s.workTimeStandards.map((w: { weeklyMinutes: number }) => w.weeklyMinutes)).toEqual([2400, 2340]);
    expect((await call('TW', 'GET', '/settings/company')).statusCode).toBe(403);
  });
});
