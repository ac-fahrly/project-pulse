/**
 * Spec-Update 25.11.2026, Stufe 4b über die API: Projektstände mit Auftragssumme getrennt nach Hauptvertrag und Nachträgen
 * und offenen Nachträgen (9.3), Honorarstatistik (9.5), USt-Sätze je Land (Sitzland des Mandanten, je Projekt umstellbar).
 * Legt ein eigenes Projekt an.
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, type DbHandle } from '@pulse/db';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { todayBerlin } from '../src/context';

let handle: DbHandle;
let app: FastifyInstance;
const cookies: Record<string, string> = {};
const today = todayBerlin();

beforeAll(async () => {
  loadRootEnv();
  const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: requireEnv('TEST_DATABASE_URL'), AUTH_MODE: 'dev' });
  handle = createDb(config.DATABASE_URL, 4);
  app = await buildApp({ db: handle.db, config });
  for (const sc of ['MH', 'JN']) {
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
const call = (as: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie: cookies[as]! }, ...(payload !== undefined ? { payload: payload as object } : {}) });

type Row = { id: string; orderSumCents: number; mainOrderCents: number; addendaOrderCents: number; openAddendaCents: number; openAddendaCount: number };
const statusRow = async (id: string) => ((await call('MH', 'GET', '/controlling/projects')).json().rows as Row[]).find((r) => r.id === id)!;

type Stats = {
  profiles: { key: string; name: string; projectCount: number; phases: Record<string, { agreedCents: number; deliveredCents: number }>; total: { agreedCents: number; deliveredCents: number } }[];
  other: { label: string; amounts: { agreedCents: number } }[];
  projects: { projectId: string; number: string; total: { agreedCents: number; deliveredCents: number } }[];
};
const stats = async (query = '') => (await call('MH', 'GET', `/reports/fee-statistics${query}`)).json() as Stats;

let projectId = '';
let mainNet = 0;
let addendumId = '';
let addendumOffer = '';

describe('Stufe 4b: Projektstände, Honorarstatistik, USt je Land', () => {
  it('Vorbereitung: beauftragtes Projekt mit Gebäudeplanung und Leistungsstand LPH 1', async () => {
    const lk = (await call('MH', 'GET', '/projects-lookups')).json() as { nextNumber: string; employees: { id: string; shortcode: string }[] };
    projectId = (await call('MH', 'POST', '/projects', { number: lk.nextNumber, name: 'Auswertung 4b', managerEmployeeId: lk.employees.find((e) => e.shortcode === 'JN')!.id, managerFrom: '2026-01-01' })).json().id;
    const sommer = ((await call('MH', 'GET', '/addresses')).json() as { id: string; name: string }[]).find((a) => a.name === 'Familie Sommer')!.id;
    expect((await call('MH', 'PATCH', `/projects/${projectId}`, { clientAddressId: sommer })).statusCode).toBe(200);
    const calc = (await call('MH', 'POST', `/projects/${projectId}/fees`, { name: 'Hauptauftrag', mappingMode: 'auto' })).json().id;
    await call('MH', 'PUT', `/fee-calculations/${calc}/content`, { services: [{ id: randomUUID(), kind: 'hoai', profileKey: 'gebaeude', basisMode: 'manual', basis: '500000', zone: 3, ratePct: '0', textForm: true }], items: [] });
    expect((await call('MH', 'POST', `/projects/${projectId}/fees/apply`, {})).statusCode).toBe(200);
    expect((await call('MH', 'POST', `/projects/${projectId}/status`, { status: 'commissioned', effectiveDate: today })).statusCode).toBe(200);
    const phases = ((await call('MH', 'GET', `/projects/${projectId}/fees`)).json() as { phases: { id: string; code: string | null }[] }).phases;
    expect((await call('MH', 'POST', `/projects/${projectId}/progress`, { date: today, entries: [{ phaseId: phases.find((p) => p.code === 'LP1')!.id, pct: '100' }] })).statusCode).toBe(200);
    const row = await statusRow(projectId);
    mainNet = row.orderSumCents;
    expect(mainNet).toBeGreaterThan(0);
    expect(row).toMatchObject({ mainOrderCents: mainNet, addendaOrderCents: 0, openAddendaCents: 0, openAddendaCount: 0 });
  });

  it('9.3 offene Nachträge: versendetes Nachtragsangebot ohne Entscheidung; nach Beauftragung in der Auftragssumme (Nachträge)', async () => {
    addendumId = (await call('MH', 'POST', `/projects/${projectId}/fees`, { kind: 'addendum', basis: 'free', reason: 'extension' })).json().id;
    await call('MH', 'PUT', `/fee-calculations/${addendumId}/content`, { services: [], items: [{ id: randomUUID(), kind: 'flat', label: 'Carport', calc: 'flat', amountCents: 400_000 }] });
    addendumOffer = (await call('MH', 'POST', `/fee-calculations/${addendumId}/offer-documents`, {})).json().id;
    // Entwurf zählt nicht
    expect((await statusRow(projectId)).openAddendaCount).toBe(0);
    expect((await call('MH', 'POST', `/offer-documents/${addendumOffer}/send`, { date: today })).statusCode).toBe(200);
    let row = await statusRow(projectId);
    expect(row).toMatchObject({ openAddendaCents: 400_000, openAddendaCount: 1, addendaOrderCents: 0 });
    expect((await call('MH', 'POST', `/offer-documents/${addendumOffer}/decide`, { outcome: 'commissioned', date: today })).statusCode).toBe(200);
    row = await statusRow(projectId);
    expect(row).toMatchObject({ openAddendaCents: 0, openAddendaCount: 0, addendaOrderCents: 400_000, mainOrderCents: mainNet });
    expect(row.orderSumCents).toBe(mainNet + 400_000);
  });

  it('9.5 Honorarstatistik: nach Leistungsbild und LPH, vereinbart und erbracht; Nachtrag als weitere Position; Filter', async () => {
    const st = await stats();
    const own = st.projects.find((p) => p.projectId === projectId)!;
    expect(own.total.agreedCents).toBe(mainNet + 400_000);
    const lp1 = (await stats()).profiles.find((p) => p.key === 'gebaeude')!;
    expect(lp1.name).toMatch(/Gebäude/);
    expect(lp1.phases['1']!.agreedCents).toBeGreaterThan(0);
    expect(st.other.find((o) => o.label === 'Carport')!.amounts.agreedCents).toBeGreaterThanOrEqual(400_000);
    // erbracht: LPH 1 zu 100 %
    const mine = await stats(`?year=${today.slice(0, 4)}&status=running`);
    expect(mine.projects.some((p) => p.projectId === projectId)).toBe(true);
    expect(mine.projects.find((p) => p.projectId === projectId)!.total.deliveredCents).toBeGreaterThan(0);
    expect((await stats('?status=completed')).projects.some((p) => p.projectId === projectId)).toBe(false);
    expect((await stats('?year=2001')).projects.some((p) => p.projectId === projectId)).toBe(false);
    // Projektleiter sieht nur Projekte, in denen er „Honorare sehen“ hat (seine eigenen)
    const jn = await call('JN', 'GET', '/reports/fee-statistics');
    expect(jn.statusCode).toBe(200);
    const jnIds = (jn.json() as Stats).projects.map((p) => p.projectId);
    expect(jnIds).toContain(projectId);
    expect(jnIds.length).toBeLessThan(st.projects.length);
  });

  it('USt je Land: Vorgabe Sitzland (DE), am Projekt Polen mit 23 %/8 %/5 %; Rechnung nimmt den Satz des Landes', async () => {
    const vat = (await call('MH', 'GET', '/vat-rates')).json() as { tenantCountry: string; rates: { country: string; kind: string; ratePct: string; checked: boolean }[] };
    expect(vat.tenantCountry).toBe('DE');
    expect(vat.rates.filter((r) => r.country === 'PL').map((r) => [r.kind, Number(r.ratePct), r.checked])).toEqual(
      expect.arrayContaining([
        ['standard', 23, false],
        ['reduced', 8, false],
        ['reduced2', 5, false],
      ]),
    );
    expect((await call('MH', 'PATCH', `/projects/${projectId}`, { vatCountry: 'PL', vatMode: 'reduced2' })).statusCode).toBe(200);
    let p = (await call('MH', 'GET', `/projects/${projectId}`)).json() as { vatCountry: string; vatMode: string; vatRatePct: string };
    expect(p).toMatchObject({ vatCountry: 'PL', vatMode: 'reduced2' });
    expect(Number(p.vatRatePct)).toBe(5);
    expect((await call('MH', 'PATCH', `/projects/${projectId}`, { vatMode: 'standard' })).statusCode).toBe(200);
    const inv = (await call('JN', 'POST', '/invoices', { projectId, kind: 'progress' })).json().id as string;
    expect((await call('JN', 'PUT', `/invoices/${inv}`, { serviceUntil: today })).statusCode).toBe(200);
    expect(Number(((await call('MH', 'GET', `/invoices/${inv}`)).json() as { vatRatePct: string }).vatRatePct)).toBe(23);
    // zurück ins Sitzland
    expect((await call('MH', 'PATCH', `/projects/${projectId}`, { vatCountry: null })).statusCode).toBe(200);
    p = (await call('MH', 'GET', `/projects/${projectId}`)).json();
    expect(Number(p.vatRatePct)).toBe(19);
    expect((await call('MH', 'PATCH', `/projects/${projectId}`, { vatCountry: 'pl' })).statusCode).toBe(400);
  });
});
