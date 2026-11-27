import { randomUUID } from 'node:crypto';
/**
 * Phase 3 über die API: Projekte (4.1), Statushistorie, Beauftragung und Nachträge (4.3), Phasen (5.1),
 * Budgetierung (5.2), Fortschritt (5.5), Projektliste mit Mehrfachaktionen (11.1) und Rechte (1.4).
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
  for (const sc of ['MH', 'TW', 'SK', 'JN', 'EH']) {
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/dev-login', payload: { shortcode: sc, password: DEMO_PASSWORD } });
    cookies[sc] = cookieOf(res);
  }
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

const call = (as: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie: cookies[as]! }, ...(payload !== undefined ? { payload: payload as object } : {}) });

type ListItem = { id: string; number: string; teamName: string; agreedFeeCents: number | null; canEdit: boolean };
const list = async (as: string) => (await call(as, 'GET', '/projects')).json() as ListItem[];
const idOf = async (number: string) => (await list('MH')).find((p) => p.number === number)!.id;
const detail = async (as: string, id: string) => (await call(as, 'GET', `/projects/${id}`)).json();
const lookups = async () => (await call('MH', 'GET', '/projects-lookups')).json();
const employeeId = async (sc: string) => (await lookups()).employees.find((e: { shortcode: string }) => e.shortcode === sc).id;

describe('4.1 Projekte sehen: Geltungsbereich über Projektleiter → Team', () => {
  it('Geschäftsführung sieht alle, Teamleiter sein Team, Projektleiter sein Projekt', async () => {
    expect((await list('MH')).length).toBeGreaterThanOrEqual(9);
    const tw = (await list('TW')).map((p) => p.number).sort();
    expect(tw).toEqual(['2025-014', '2026-001', '2026-002', '2026-003']);
    const jn = await list('JN');
    expect(jn.map((p) => p.number)).toEqual(['2026-002']);
    expect(jn[0]!.agreedFeeCents).toBe(69_800_000);
    expect((await list('SK')).map((p) => p.number)).toEqual(['2026-004']);
  });

  it('Projekt mit geschachtelten Phasen: übergeordnete Phase = Summe, Fortschritt nach Honorar gewichtet', async () => {
    const p = await detail('MH', await idOf('2026-001'));
    expect(p.team.name).toBe('Team Hochbau');
    expect(p.totals.agreedFeeCents).toBe(42_000_000);
    const lp8 = p.phases.find((ph: { code: string }) => ph.code === 'LP8');
    expect(lp8).toMatchObject({ isLeaf: false, agreedFeeCents: 13_440_000 });
    expect(p.phases.filter((ph: { parentId: string | null }) => ph.parentId === lp8.id)).toHaveLength(2);
    // (2 + 7 + 15) × 100 % + 3 × 80 % + 25 × 15 % = 24 + 2,4 + 3,75 = 30,15 %
    expect(p.totals.progressPct).toBe('30.15');
    expect(p.orderIntakes.map((o: { kind: string; amountCents: number }) => [o.kind, o.amountCents])).toEqual([['commission', 42_000_000]]);
  });

  it('Mitarbeiter ohne Projektbezug sieht keine Projekte', async () => {
    const res = await call('JN', 'GET', `/projects/${await idOf('2026-001')}`);
    expect(res.statusCode).toBe(404);
  });
});

describe('4.3 Beauftragung, Nachträge und 5.2 Budgetierung', () => {
  let projectId: string;
  it('neues Projekt aus Vorlage mit Honorarverteilung und Marge aus der Mandantenvorgabe (20 %)', async () => {
    const lk = await lookups();
    const template = lk.templates.find((t: { name: string }) => t.name.startsWith('Leistungsphasen'));
    const res = await call('MH', 'POST', '/projects', {
      number: lk.nextNumber,
      name: 'Testbau Nord',
      managerEmployeeId: await employeeId('TW'),
      managerFrom: '2026-11-01',
      clientAddressId: lk.clients[0].id,
      templateId: template.id,
      totalFeeCents: 10_000_000,
    });
    expect(res.statusCode).toBe(200);
    projectId = res.json().id;
    const p = await detail('MH', projectId);
    expect(p.profitMarginPct).toBe('20.00');
    expect(p.status).toBe('offer_preparation');
    expect(p.phases).toHaveLength(9);
    expect(p.totals.agreedFeeCents).toBe(10_000_000);
    expect(p.phases.find((ph: { code: string }) => ph.code === 'LP3').agreedFeeCents).toBe(1_500_000);
  });

  it('Kundenprojekt geht nicht ohne Beauftragung in Bearbeitung; Absage braucht Grund', async () => {
    expect((await call('MH', 'POST', `/projects/${projectId}/status`, { status: 'in_progress', effectiveDate: '2026-11-10' })).statusCode).toBe(409);
    expect((await call('MH', 'POST', `/projects/${projectId}/status`, { status: 'rejected', effectiveDate: '2026-11-10' })).statusCode).toBe(409);
  });

  it('Beauftragung schreibt den Auftragseingang fest; danach Honorar nur per Nachtrag', async () => {
    expect((await call('MH', 'POST', `/projects/${projectId}/status`, { status: 'commissioned', effectiveDate: '2026-11-12' })).statusCode).toBe(200);
    let p = await detail('MH', projectId);
    expect(p.commissioned).toBe(true);
    expect(p.orderIntakes).toMatchObject([{ kind: 'commission', amountCents: 10_000_000, date: '2026-11-12' }]);
    const lp3 = p.phases.find((ph: { code: string }) => ph.code === 'LP3');
    expect((await call('MH', 'PATCH', `/projects/${projectId}/phases/${lp3.id}`, { agreedFeeCents: 1 })).statusCode).toBe(409);
    expect((await call('MH', 'POST', `/projects/${projectId}/status`, { status: 'commissioned', effectiveDate: '2026-11-13' })).statusCode).toBe(409);

    // 4.3 Nachtrag als eigener Ansatz (Spec-Update 25.11.2026): Nummer, Beauftragung → eigene Phasen und Auftragseingang
    const n = (await call('MH', 'POST', `/projects/${projectId}/fees`, { kind: 'addendum', name: 'Nachtrag 1', basis: 'free' })).json().id;
    const items = [
      { id: randomUUID(), kind: 'flat', label: 'Mehrleistung Entwurf', calc: 'flat', amountCents: 500_000 },
      { id: randomUUID(), kind: 'special', label: 'Besondere Leistungen', calc: 'flat', amountCents: 250_000 },
    ];
    expect((await call('MH', 'PUT', `/fee-calculations/${n}/content`, { services: [], items })).statusCode).toBe(200);
    expect((await call('MH', 'POST', `/fee-calculations/${n}/status`, { status: 'commissioned', date: '2026-11-20' })).statusCode).toBe(200);
    p = await detail('MH', projectId);
    expect(p.totals.agreedFeeCents).toBe(10_750_000);
    expect(p.addenda).toMatchObject([{ number: `${p.number}-N01`, status: 'commissioned' }]);
    expect(p.orderIntakes.map((o: { kind: string; amountCents: number; addendumNumber: string | null }) => [o.kind, o.amountCents, o.addendumNumber])).toEqual([
      ['commission', 10_000_000, null],
      ['addendum', 750_000, `${p.number}-N01`],
    ]);
    expect(p.phases.filter((ph: { code: string | null }) => ph.code?.startsWith('N01')).length).toBe(2);
    // beauftragt ist endgültig; Nachträge werden nicht gelöscht
    expect((await call('MH', 'PUT', `/fee-calculations/${n}/content`, { services: [], items: [] })).statusCode).toBe(409);
    expect((await call('MH', 'DELETE', `/fee-calculations/${n}`)).statusCode).toBe(409);
  });

  it('Budgetierung zum Projektstundensatz des Teamleiters (58,40 €/h) mit 20 % Marge', async () => {
    const res = await call('MH', 'POST', `/projects/${projectId}/budget`, {});
    expect(res.statusCode).toBe(200);
    const p = await detail('MH', projectId);
    expect(p.budgetBasis.rateCents).toBe(5840);
    const lp3 = p.phases.find((ph: { code: string }) => ph.code === 'LP3');
    // (15.000 € − 20 %) ÷ 58,40 €/h = 205,48 h → abgerundet 205 h; der Nachtrag hat eigene Phasen (4.3)
    expect(lp3).toMatchObject({ agreedFeeCents: 1_500_000, marginCents: 300_000, planMinutes: 205 * 60, budgetRateCents: 5840 });
    const n01 = p.phases.filter((ph: { code: string | null }) => ph.code?.startsWith('N01'));
    expect(n01.every((ph: { planMinutes: number }) => ph.planMinutes > 0)).toBe(true);
    expect(p.totals.planMinutes).toBe(p.phases.filter((ph: { isLeaf: boolean }) => ph.isLeaf).reduce((s: number, ph: { planMinutes: number }) => s + ph.planMinutes, 0));
  });

  it('Schalter PL aus löscht die Planung der Phase (5.1.1)', async () => {
    const p = await detail('MH', projectId);
    const lp8 = p.phases.find((ph: { code: string }) => ph.code === 'LP8');
    expect(lp8.planMinutes).toBeGreaterThan(0);
    await call('MH', 'PATCH', `/projects/${projectId}/phases/${lp8.id}`, { inPlanning: false });
    const after = (await detail('MH', projectId)).phases.find((ph: { code: string }) => ph.code === 'LP8');
    expect(after).toMatchObject({ inPlanning: false, planMinutes: 0, marginCents: null });
  });

  it('Zielmarge: Projektleiter nein, Teamleiter für sein Team ja, Team-Vorgabe gilt für neue Projekte', async () => {
    const isar = await idOf('2026-002');
    expect((await call('JN', 'PATCH', `/projects/${isar}/margin`, { profitMarginPct: '25' })).statusCode).toBe(403);
    expect((await call('TW', 'PATCH', `/projects/${isar}/margin`, { profitMarginPct: '25' })).statusCode).toBe(200);
    expect((await call('TW', 'PATCH', `/projects/${await idOf('2026-004')}/margin`, { profitMarginPct: '25' })).statusCode).toBe(404);
    const margins = (await call('TW', 'GET', '/margins')).json();
    const hochbau = margins.teams.find((t: { name: string }) => t.name === 'Team Hochbau');
    expect((await call('TW', 'PATCH', `/org/teams/${hochbau.id}/margin`, { marginPct: '15' })).statusCode).toBe(200);
    expect(margins.teams.some((t: { name: string }) => t.name === 'Team Leipzig')).toBe(false);
    const lk = await lookups();
    const res = await call('MH', 'POST', '/projects', { number: lk.nextNumber, name: 'Marge Team', managerEmployeeId: await employeeId('LB'), managerFrom: '2026-11-20' });
    expect((await detail('MH', res.json().id)).profitMarginPct).toBe('15.00');
    expect((await call('TW', 'PUT', '/settings/margin', { defaultMarginPct: '30' })).statusCode).toBe(403);
  });
});

describe('Projekte anlegen: Verwaltung, Geschäftsführung, Teamleiter (Entscheidung Phase 3)', () => {
  it('Teamleiter nur für Projektleiter seines Teams, Verwaltung mandantenweit, Projektleiter nicht', async () => {
    const lk = await lookups();
    const body = (pm: string, n: string) => ({ number: n, name: `Anlage ${n}`, managerFrom: '2026-11-24', managerEmployeeId: pm });
    const lb = await employeeId('LB');
    const sk = await employeeId('SK');
    expect((await call('TW', 'POST', '/projects', body(lb, 'T-1'))).statusCode).toBe(200);
    expect((await call('TW', 'POST', '/projects', body(sk, 'T-2'))).statusCode).toBe(403);
    expect((await call('EH', 'POST', '/projects', body(sk, 'T-3'))).statusCode).toBe(200);
    expect((await call('JN', 'POST', '/projects', body(lb, 'T-4'))).statusCode).toBe(403);
    expect(lk.nextNumber).toMatch(/^\d{4}-\d{3}$/);
  });
});

describe('5.1 Phasen und 5.5 Fortschritt', () => {
  it('Unterphasen nur unter Phasen ohne eigenes Honorar; Fortschritt nicht an übergeordneten Phasen', async () => {
    const id = await idOf('2026-003');
    const p = await detail('MH', id);
    const lp1 = p.phases.find((ph: { code: string }) => ph.code === 'LP1');
    expect((await call('MH', 'POST', `/projects/${id}/phases`, { parentId: lp1.id, name: 'Teil A' })).statusCode).toBe(409);
    // Honorar und Planung der Phase erst auf 0 – dann darf sie Unterphasen bekommen
    await call('MH', 'PATCH', `/projects/${id}/phases/${lp1.id}`, { agreedFeeCents: 0, inPlanning: false });
    expect((await call('MH', 'POST', `/projects/${id}/phases`, { parentId: lp1.id, name: 'Teil A', agreedFeeCents: 50_000 })).statusCode).toBe(200);
    expect((await call('MH', 'POST', `/projects/${id}/progress`, { date: '2026-11-20', entries: [{ phaseId: lp1.id, pct: 50 }] })).statusCode).toBe(400);
    const teilA = (await detail('MH', id)).phases.find((ph: { name: string }) => ph.name === 'Teil A');
    expect((await call('MH', 'POST', `/projects/${id}/progress`, { date: '2026-11-20', entries: [{ phaseId: teilA.id, pct: '50' }] })).statusCode).toBe(200);
    const after = (await detail('MH', id)).phases.find((ph: { code: string }) => ph.code === 'LP1');
    expect(after).toMatchObject({ isLeaf: false, agreedFeeCents: 50_000, progressPct: '50.00' });
    expect((await call('MH', 'POST', `/projects/${id}/progress`, { date: '2099-01-01', entries: [{ phaseId: teilA.id, pct: 60 }] })).statusCode).toBe(400);
  });

  it('Marker für viele Phasen auf einmal; Projektleiter pflegt Fortschritt seines Projekts', async () => {
    const id = await idOf('2026-002');
    const p = await detail('JN', id);
    const lk = await lookups();
    const marker = lk.markers.find((m: { name: string }) => m.name === 'LP 5–8');
    const ids = p.phases.filter((ph: { code: string }) => ['LP5', 'LP6', 'LP7', 'LP8'].includes(ph.code)).map((ph: { id: string }) => ph.id);
    expect((await call('JN', 'POST', `/projects/${id}/phase-markers`, { phaseIds: ids, markerId: marker.id, assign: true })).json().count).toBe(4);
    const lp5 = p.phases.find((ph: { code: string }) => ph.code === 'LP5');
    expect((await call('JN', 'POST', `/projects/${id}/progress`, { date: '2026-11-20', entries: [{ phaseId: lp5.id, pct: 10 }] })).statusCode).toBe(200);
    expect((await detail('JN', id)).phases.find((ph: { code: string }) => ph.code === 'LP5').markerIds).toContain(marker.id);
  });
});

describe('11.1 Projektliste: persönlicher Filter, Löschen, Mehrfachaktionen', () => {
  it('Favoriten je Nutzer', async () => {
    const id = await idOf('2026-001');
    await call('TW', 'PUT', `/projects/${id}/favorite`, { on: true });
    expect((await list('TW')).find((p) => p.id === id)).toMatchObject({});
    const mine = (await call('TW', 'GET', '/projects')).json().filter((p: { favorite: boolean }) => p.favorite);
    expect(mine.map((p: { number: string }) => p.number)).toEqual(['2026-001']);
    expect((await call('MH', 'GET', '/projects')).json().some((p: { favorite: boolean }) => p.favorite)).toBe(false);
  });

  it('beauftragte Projekte werden nicht gelöscht; Mehrfachaktion meldet je Projekt', async () => {
    expect((await call('MH', 'DELETE', `/projects/${await idOf('2026-001')}`)).statusCode).toBe(409);
    const ids = [await idOf('2026-004'), await idOf('2026-005')];
    const res = (await call('MH', 'POST', '/projects/bulk', { action: 'status', ids, status: 'paused', effectiveDate: '2026-11-22' })).json();
    expect(res.results.map((r: { ok: boolean }) => r.ok)).toEqual([true, false]);
    expect(res.results[1].error).toMatch(/beauftragt/);
  });

  it('Projektleiter wechseln („Verschieben“) ändert das Team ab Datum', async () => {
    const id = await idOf('2026-005');
    const res = await call('MH', 'POST', '/projects/bulk', { action: 'manager', ids: [id], employeeId: await employeeId('TW'), validFrom: '2026-11-23' });
    expect(res.json().results[0].ok).toBe(true);
    expect((await detail('MH', id)).team.name).toBe('Team Hochbau');
    expect((await call('JN', 'POST', '/projects/bulk', { action: 'delete', ids: [id] })).json().results[0].ok).toBe(false);
  });
});

describe('2.1.4 / 2.4 Projektbezogene Sätze und Tätigkeiten', () => {
  it('externer Satz je Projekt und Mitarbeiter; Tätigkeiten je Projekt erben von der OE', async () => {
    const id = await idOf('2026-004');
    const rate = await call('MH', 'POST', `/projects/${id}/external-rates`, { scope: 'project_employee', employeeId: await employeeId('MZ'), validFrom: '2026-12-01', rateCents: 9900 });
    expect(rate.statusCode).toBe(200);
    expect((await detail('MH', id)).externalRates).toHaveLength(1);
    const acts = (await call('MH', 'GET', `/projects/${id}/activities`)).json();
    expect(acts.inherited.map((a: { name: string }) => a.name)).toContain('Bestandsaufnahme');
    expect(acts.inherited.map((a: { name: string }) => a.name)).not.toContain('Fahrzeit');
    await call('MH', 'POST', `/projects/${id}/activities`, { name: 'Brandschutzabstimmung' });
    expect((await call('MH', 'GET', `/projects/${id}/activities`)).json().effective.map((a: { name: string }) => a.name)).toContain('Brandschutzabstimmung');
  });
});
