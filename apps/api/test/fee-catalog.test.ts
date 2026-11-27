/**
 * 2.4 Vorlagen und Kataloge des Honorarmoduls (Spec-Update 25.11.2026, Stufe 2b) über die API: Bürotafeln mit
 * Zurücksetzen, „Entwurf live, Auftrag fest“, Teilleistungsbewertung je Büro, weitere Regelwerke, Leistungstext-Vorlagen.
 * Setzt alle Bürowerte am Ende zurück (nachfolgende Testdateien rechnen mit HOAI-Werten).
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, type DbHandle } from '@pulse/db';
import { tableByKey, TEILLEISTUNGEN } from '@pulse/domain';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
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
  for (const sc of ['MH', 'TW']) {
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/dev-login', payload: { shortcode: sc, password: DEMO_PASSWORD } });
    cookies[sc] = cookieOf(res);
  }
});

afterAll(async () => {
  for (const kind of ['tables', 'rift', 'teilleistungen']) await call('MH', 'DELETE', `/fee-catalog/${kind}/gebaeude`);
  await app?.close();
  await handle?.close();
});

function cookieOf(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name === 'pulse_session');
  if (!c) throw new Error(`kein Sitzungscookie: ${res.body}`);
  return `pulse_session=${c.value}`;
}
const call = (as: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie: cookies[as]! }, ...(payload !== undefined ? { payload: payload as object } : {}) });

type Catalog = {
  canEdit: boolean;
  overrides: { kind: string; key: string }[];
  ruleSets: { id: string; builtinKey: string | null; name: string; hoaiProfile: string | null; profiles: { id: string; key: string; zones: number; phases: { lp: number; name: string; pct: number }[]; rows: number[][]; unchecked: boolean; usedIn: number }[] }[];
};
type Svc = { baseFeeCents: number; phases: { lp: number; agreedPct: string }[] };
type Fees = { calculations: { id: string; result: { agreedNetCents: number; services: Svc[]; hints: { code: string }[] } }[] };

const newProject = async (name: string) => {
  const lk = (await call('MH', 'GET', '/projects-lookups')).json() as { nextNumber: string; employees: { id: string; shortcode: string }[] };
  const res = await call('MH', 'POST', '/projects', { number: lk.nextNumber, name, managerEmployeeId: lk.employees.find((e) => e.shortcode === 'JN')!.id, managerFrom: '2026-01-01' });
  expect(res.statusCode).toBe(200);
  return res.json().id as string;
};
const calcWith = async (projectId: string, service: Record<string, unknown>) => {
  const calc = (await call('MH', 'POST', `/projects/${projectId}/fees`, { name: 'Hauptauftrag' })).json().id as string;
  const put = await call('MH', 'PUT', `/fee-calculations/${calc}/content`, { services: [{ id: randomUUID(), kind: 'hoai', basisMode: 'manual', zone: 3, ratePct: '0', textForm: true, ...service }], items: [] });
  expect(put.statusCode, put.body).toBe(200);
  return calc;
};
const feesOf = async (id: string) => (await call('MH', 'GET', `/projects/${id}/fees`)).json() as Fees;
const raised = () => tableByKey('gebaeude')!.rows.map((r) => r.map((v, i) => (i === 0 ? v : Math.round(v * 110) / 100)));

describe('2.4 Honorartafeln je Mandant', () => {
  it('Rechte: lesen mit „Honorare sehen“, ändern nur mit „Stammdaten pflegen“', async () => {
    const tw = await call('TW', 'GET', '/fee-catalog');
    expect(tw.statusCode).toBe(200);
    expect((tw.json() as Catalog).canEdit).toBe(false);
    expect((await call('TW', 'PUT', '/fee-catalog/tables/gebaeude', { rows: raised() })).statusCode).toBe(403);
    expect(((await call('MH', 'GET', '/fee-catalog')).json() as Catalog).canEdit).toBe(true);
  });

  it('Bürotafel: Entwürfe rechnen sofort damit, Prüfung der Werte, Zurücksetzen auf die HOAI', async () => {
    const id = await newProject('Bürotafel Entwurf');
    await calcWith(id, { profileKey: 'gebaeude', basis: '400000' });
    expect((await feesOf(id)).calculations[0]!.result.services[0]!.baseFeeCents).toBe(5_144_050);
    const bad = raised().map((r, i) => (i === 1 ? [1, ...r.slice(1)] : r));
    expect((await call('MH', 'PUT', '/fee-catalog/tables/gebaeude', { rows: bad })).statusCode).toBe(400);
    expect((await call('MH', 'PUT', '/fee-catalog/tables/gebaeude', { rows: raised() })).statusCode).toBe(200);
    let c = (await feesOf(id)).calculations[0]!;
    expect(c.result.services[0]!.baseFeeCents).toBe(Math.round(5_144_050 * 1.1));
    expect(c.result.hints.map((h) => h.code)).toContain('BUEROTAFEL');
    const profiles = (await call('MH', 'GET', '/hoai/profiles')).json() as { key: string; tableSource: string }[];
    expect(profiles.find((p) => p.key === 'innenraeume')!.tableSource).toBe('office');
    expect((await call('MH', 'DELETE', '/fee-catalog/tables/gebaeude')).statusCode).toBe(200);
    c = (await feesOf(id)).calculations[0]!;
    expect(c.result.services[0]!.baseFeeCents).toBe(5_144_050);
  });

  it('Auftrag fest: der beauftragte Hauptvertrag behält die Tafelwerte vom Beauftragen', async () => {
    const id = await newProject('Bürotafel Auftrag');
    await calcWith(id, { profileKey: 'gebaeude', basis: '400000' });
    expect((await call('MH', 'POST', `/projects/${id}/status`, { status: 'commissioned', effectiveDate: '2026-11-02' })).statusCode).toBe(200);
    expect((await call('MH', 'PUT', '/fee-catalog/tables/gebaeude', { rows: raised() })).statusCode).toBe(200);
    expect((await feesOf(id)).calculations[0]!.result.services[0]!.baseFeeCents).toBe(5_144_050);
    expect((await call('MH', 'DELETE', '/fee-catalog/tables/gebaeude')).statusCode).toBe(200);
  });
});

describe('2.4 Teilleistungsbewertung je Büro und je Ansatz', () => {
  it('Bürowerte ersetzen Siemon, je Ansatz überschreibbar; Zurücksetzen', async () => {
    const lp1 = TEILLEISTUNGEN.gebaeude!['1']!.map(([k, t]) => [k, t, 0.4]);
    expect((await call('MH', 'PUT', '/fee-catalog/teilleistungen/gebaeude', { lps: { '1': [['a', 'x', 1], ['a', 'y', 1]] } })).statusCode).toBe(400);
    expect((await call('MH', 'PUT', '/fee-catalog/teilleistungen/gebaeude', { lps: { '1': lp1 } })).statusCode).toBe(200);
    const id = await newProject('Teilleistungen Büro');
    await calcWith(id, { profileKey: 'gebaeude', basis: '400000', phases: [{ lp: 1, pct: '2', teilleistungen: ['a', 'b'], tlPct: { a: '1' } }] });
    expect(Number((await feesOf(id)).calculations[0]!.result.services[0]!.phases[0]!.agreedPct)).toBe(1.4);
    expect((await call('MH', 'DELETE', '/fee-catalog/teilleistungen/gebaeude')).statusCode).toBe(200);
    const siemon = TEILLEISTUNGEN.gebaeude!['1']!.find((x) => x[0] === 'b')![2];
    expect(Number((await feesOf(id)).calculations[0]!.result.services[0]!.phases[0]!.agreedPct)).toBe(1 + siemon);
  });
});

describe('4.2.1 weitere Regelwerke', () => {
  it('Gerüst: AHO, BDVI, VSB, AKBW ohne Werte, „bitte prüfen“; Heft 3/23 ≙ HOAI', async () => {
    const c = (await call('MH', 'GET', '/fee-catalog')).json() as Catalog;
    expect(c.ruleSets.map((r) => r.builtinKey)).toEqual(['aho3', 'aho9', 'aho11', 'aho15', 'aho17', 'aho23', 'aho40', 'bdvi', 'vsb', 'akbw']);
    expect(c.ruleSets.find((r) => r.builtinKey === 'aho3')!.hoaiProfile).toBe('tragwerk');
    const ps = c.ruleSets.find((r) => r.builtinKey === 'aho9')!.profiles[0]!;
    expect(ps).toMatchObject({ unchecked: true, rows: [], zones: 5 });
    expect(ps.phases.every((p) => p.pct === 0)).toBe(true);
    expect((await call('MH', 'DELETE', `/fee-catalog/rule-sets/${c.ruleSets[1]!.id}`)).statusCode).toBe(409);
  });

  it('Büro pflegt Tafel und Phasen; Leistungsbild rechnet im Ansatz; verwendete Zonen/Phasen bleiben', async () => {
    const c = (await call('MH', 'GET', '/fee-catalog')).json() as Catalog;
    const rs = (await call('MH', 'POST', '/fee-catalog/rule-sets', { name: 'Eigene Empfehlung' })).json().id as string;
    const created = (await call('MH', 'POST', `/fee-catalog/rule-sets/${rs}/profiles`, { section: 'Eigen', name: 'Gutachten', unit: 'eur', unitLabel: 'Wert (€)', zones: 1, phases: [{ lp: 1, name: 'Gutachten', pct: 100 }], rows: [[100000, 1000, 2000], [200000, 1500, 3000]] })).json() as { id: string; key: string };
    const id = await newProject('Regelwerk eigen');
    await calcWith(id, { profileKey: created.key, basis: '150000', zone: 1 });
    const f = (await feesOf(id)).calculations[0]!;
    expect(f.result.services[0]!.baseFeeCents).toBe(125_000);
    expect(f.result.agreedNetCents).toBe(125_000);
    const groups = (await call('MH', 'GET', '/hoai/profiles')).json() as { key: string; group: string; custom: boolean }[];
    expect(groups.find((p) => p.key === created.key)).toMatchObject({ group: 'Eigene Empfehlung', custom: true });
    // Phase 1 verwendet → darf nicht entfallen; Leistungsbild/Regelwerk nicht löschbar
    const put = await call('MH', 'PUT', `/fee-catalog/profiles/${created.id}`, { section: 'Eigen', name: 'Gutachten', unit: 'eur', zones: 1, phases: [{ lp: 2, name: 'Neu', pct: 100 }], rows: [] });
    expect(put.statusCode).toBe(409);
    expect((await call('MH', 'DELETE', `/fee-catalog/profiles/${created.id}`)).statusCode).toBe(409);
    expect((await call('MH', 'DELETE', `/fee-catalog/rule-sets/${rs}`)).statusCode).toBe(409);
    // Gerüst ohne Tafel: Hinweis, freies Grundhonorar
    const aho9 = c.ruleSets.find((r) => r.builtinKey === 'aho9')!.profiles[0]!;
    const id2 = await newProject('Regelwerk AHO 9');
    await calcWith(id2, { profileKey: aho9.key, basis: '1000000', zone: 1, fixedBaseFeeCents: 2_000_000, phases: [{ lp: 1, pct: '10' }] });
    const g = (await feesOf(id2)).calculations[0]!.result;
    expect(g.agreedNetCents).toBe(200_000);
    expect(g.hints.map((h) => h.code)).toContain('REGELWERK_UNGEPRUEFT');
  });
});

describe('2.4 Leistungstext-Vorlagen', () => {
  it('eigene Vorlagen mit Unterpositionen (zwei Ebenen); ändern nur mit „Stammdaten pflegen“', async () => {
    const parent = (await call('MH', 'POST', '/fee-text-templates', { category: 'Studien', kind: 'special', label: 'Machbarkeitsstudie', calc: 'flat', amountCents: 0, lps: [1] })).json().id as string;
    const child = await call('MH', 'POST', '/fee-text-templates', { parentId: parent, category: 'Studien', kind: 'special', label: 'Ingenieurstunden', calc: 'qty', qty: '20', unit: 'h', unitPriceCents: 11_000 });
    expect(child.statusCode).toBe(200);
    expect((await call('MH', 'POST', '/fee-text-templates', { parentId: child.json().id, category: 'Studien', kind: 'special', label: 'zu tief', calc: 'flat' })).statusCode).toBe(400);
    expect((await call('TW', 'POST', '/fee-text-templates', { category: 'x', kind: 'special', label: 'x', calc: 'flat' })).statusCode).toBe(403);
    const list = (await call('TW', 'GET', '/fee-text-templates')).json() as { templates: { id: string; parentId: string | null }[] };
    expect(list.templates.filter((t) => t.parentId === parent)).toHaveLength(1);
    expect((await call('MH', 'DELETE', `/fee-text-templates/${parent}`)).statusCode).toBe(200);
    expect(((await call('MH', 'GET', '/fee-text-templates')).json() as { templates: unknown[] }).templates).toHaveLength(0);
  });
});
