/**
 * 4.2.3 Angebotsbelege (Spec-Update 25.11.2026, Stufe 3a) über die API: Entwurf, Versand mit Nummer und festgehaltenem
 * Stand (GoBD 7.5), Ergebnis beauftragt (Projektstatus) / abgelehnt / Korrekturauftrag (neue Version), Nachtrag-Angebot,
 * Angebotsübersicht, Rechte. Legt eigene Projekte an.
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, schema, withContext, type DbHandle } from '@pulse/db';
import { eq } from 'drizzle-orm';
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
  for (const sc of ['MH', 'TW', 'EH']) {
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

type Offer = { id: string; number: string | null; status: string; outcome: string | null; version: number; netCents: number; validUntil: string; offerDate: string; correctionOfId: string | null };

async function projectWithCalc(name: string) {
  const lk = (await call('MH', 'GET', '/projects-lookups')).json() as { nextNumber: string; employees: { id: string; shortcode: string }[] };
  const id = (await call('MH', 'POST', '/projects', { number: lk.nextNumber, name, managerEmployeeId: lk.employees.find((e) => e.shortcode === 'JN')!.id, managerFrom: '2026-01-01' })).json().id as string;
  const sommer = ((await call('MH', 'GET', '/addresses')).json() as { id: string; name: string }[]).find((a) => a.name === 'Familie Sommer')!.id;
  expect((await call('MH', 'PATCH', `/projects/${id}`, { clientAddressId: sommer })).statusCode).toBe(200);
  const calc = (await call('MH', 'POST', `/projects/${id}/fees`, { name: 'Hauptauftrag' })).json().id as string;
  const put = await call('MH', 'PUT', `/fee-calculations/${calc}/content`, { services: [{ id: randomUUID(), kind: 'hoai', profileKey: 'gebaeude', basisMode: 'manual', basis: '400000', zone: 3, ratePct: '0', textForm: true }], items: [] });
  expect(put.statusCode).toBe(200);
  return { id, calc };
}
const offersOf = async (projectId: string) => ((await call('MH', 'GET', `/projects/${projectId}/offer-documents`)).json() as { offers: Offer[] }).offers;

describe('4.2.3 Angebotsbelege', () => {
  it('Entwurf → versendet: Nummer, Bindefrist, festgehaltener Stand; danach gesperrt (GoBD)', async () => {
    const { id, calc } = await projectWithCalc('Angebot Versand');
    const draft = await call('MH', 'POST', `/fee-calculations/${calc}/offer-documents`, {});
    expect(draft.statusCode).toBe(200);
    const offerId = draft.json().id as string;
    expect((await call('MH', 'POST', `/fee-calculations/${calc}/offer-documents`, {})).statusCode).toBe(409);
    let doc = (await call('MH', 'GET', `/offer-documents/${offerId}`)).json() as { offer: Offer & { intro: string }; content: { result: { agreedNetCents: number } } };
    expect(doc.offer).toMatchObject({ status: 'draft', number: null, version: 1 });
    expect(doc.content.result.agreedNetCents).toBe(5_144_052);
    expect(doc.offer.intro).toContain('{Anrede}');
    expect((await call('MH', 'PATCH', `/offer-documents/${offerId}`, { reference: 'Ihre Anfrage vom 1.11.2026', extraFields: [{ label: 'Ihr Zeichen', value: 'SO-1' }], printZone: true })).statusCode).toBe(200);
    expect((await call('MH', 'PATCH', `/offer-documents/${offerId}`, { validUntil: '2020-01-01' })).statusCode).toBe(400);
    const sent = await call('MH', 'POST', `/offer-documents/${offerId}/send`, { date: today });
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json().number).toMatch(/^AN-\d{4}-\d{4}$/);
    // Berechnung ändern → das versendete Angebot bleibt beim festgehaltenen Stand
    await call('MH', 'PUT', `/fee-calculations/${calc}/content`, { services: [{ id: randomUUID(), kind: 'hoai', profileKey: 'gebaeude', basisMode: 'manual', basis: '800000', zone: 3, ratePct: '0', textForm: true }], items: [] });
    doc = (await call('MH', 'GET', `/offer-documents/${offerId}`)).json();
    expect(doc.offer).toMatchObject({ status: 'sent', netCents: 5_144_052 });
    expect(doc.content.result.agreedNetCents).toBe(5_144_052);
    expect((await call('MH', 'PATCH', `/offer-documents/${offerId}`, { title: 'neu' })).statusCode).toBe(409);
    expect((await call('MH', 'DELETE', `/offer-documents/${offerId}`)).statusCode).toBe(409);
    const tenantId = (await call('MH', 'GET', '/me')).json().activeTenantId as string;
    await expect(withContext(handle.db, { userId: null, tenantId }, (tx) => tx.update(schema.offer).set({ netCents: 1 }).where(eq(schema.offer.id, offerId)))).rejects.toMatchObject({ cause: { constraint: 'offer_locked' } });
    await expect(withContext(handle.db, { userId: null, tenantId }, (tx) => tx.delete(schema.offer).where(eq(schema.offer.id, offerId)))).rejects.toMatchObject({ cause: { constraint: 'offer_locked' } });
    // GoBD auch in der Datenbank: Ansatz mit versendetem Angebot nicht löschbar
    expect((await call('MH', 'DELETE', `/fee-calculations/${calc}`)).statusCode).toBe(409);
    // Übersicht
    const list = (await call('MH', 'GET', `/offer-documents?status=sent&from=${today}`)).json() as { offers: (Offer & { project: { id: string }; recipientName: string })[] };
    expect(list.offers.find((o) => o.project.id === id)).toMatchObject({ recipientName: 'Familie Sommer' });
  });

  it('Korrekturauftrag erzeugt Version 2; „beauftragt“ setzt Projektstatus und Beauftragungsdatum; abschließen', async () => {
    const { id, calc } = await projectWithCalc('Angebot Beauftragung');
    const v1 = (await call('MH', 'POST', `/fee-calculations/${calc}/offer-documents`, {})).json().id as string;
    expect((await call('MH', 'POST', `/offer-documents/${v1}/decide`, { outcome: 'commissioned', date: today })).statusCode).toBe(409);
    expect((await call('MH', 'POST', `/offer-documents/${v1}/send`, {})).statusCode).toBe(200);
    const corr = await call('MH', 'POST', `/offer-documents/${v1}/decide`, { outcome: 'correction', date: today, note: 'Bauherr wünscht LPH 1–4' });
    expect(corr.statusCode).toBe(200);
    const v2 = corr.json().newId as string;
    let offers = await offersOf(id);
    expect(offers.find((o) => o.id === v1)).toMatchObject({ status: 'done', outcome: 'correction' });
    expect(offers.find((o) => o.id === v2)).toMatchObject({ status: 'draft', version: 2, correctionOfId: v1 });
    expect((await call('MH', 'POST', `/offer-documents/${v2}/send`, {})).statusCode).toBe(200);
    expect((await call('MH', 'POST', `/offer-documents/${v2}/decide`, { outcome: 'commissioned', date: today })).statusCode).toBe(200);
    const project = (await call('MH', 'GET', `/projects/${id}`)).json() as { status: string };
    expect(project.status).toBe('commissioned');
    expect((await call('MH', 'POST', `/offer-documents/${v2}/close`, {})).statusCode).toBe(200);
    offers = await offersOf(id);
    expect(offers.find((o) => o.id === v2)).toMatchObject({ status: 'closed', outcome: 'commissioned' });
  });

  it('Nachtrag-Angebot: Versand und Beauftragung steuern den Nachtrag-Status', async () => {
    const { id, calc } = await projectWithCalc('Angebot Nachtrag');
    const main = (await call('MH', 'POST', `/fee-calculations/${calc}/offer-documents`, {})).json().id as string;
    await call('MH', 'POST', `/offer-documents/${main}/send`, {});
    expect((await call('MH', 'POST', `/offer-documents/${main}/decide`, { outcome: 'commissioned', date: today })).statusCode).toBe(200);
    const nId = (await call('MH', 'POST', `/projects/${id}/fees`, { kind: 'addendum', basis: 'free', reason: 'extension' })).json().id as string;
    await call('MH', 'PUT', `/fee-calculations/${nId}/content`, { services: [], items: [{ id: randomUUID(), kind: 'flat', label: 'Carport', calc: 'flat', amountCents: 500_000 }] });
    const n = (await call('MH', 'POST', `/fee-calculations/${nId}/offer-documents`, {})).json().id as string;
    expect((await call('MH', 'POST', `/offer-documents/${n}/send`, {})).statusCode).toBe(200);
    type Fees = { calculations: { id: string; status: string | null }[]; phases: { code: string | null }[] };
    let f = (await call('MH', 'GET', `/projects/${id}/fees`)).json() as Fees;
    expect(f.calculations.find((c) => c.id === nId)!.status).toBe('sent');
    expect((await call('MH', 'POST', `/offer-documents/${n}/decide`, { outcome: 'commissioned', date: today })).statusCode).toBe(200);
    f = (await call('MH', 'GET', `/projects/${id}/fees`)).json() as Fees;
    expect(f.calculations.find((c) => c.id === nId)!.status).toBe('commissioned');
    expect(f.phases.some((p) => p.code?.startsWith('N01'))).toBe(true);
  });

  it('Rechte: Teamleiter fremder Teams sieht keine Belege; ohne Auftraggeber kein Versand', async () => {
    const lk = (await call('MH', 'GET', '/projects-lookups')).json() as { nextNumber: string; employees: { id: string; shortcode: string }[] };
    const id = (await call('MH', 'POST', '/projects', { number: lk.nextNumber, name: 'Angebot ohne Auftraggeber', managerEmployeeId: lk.employees.find((e) => e.shortcode === 'JN')!.id, managerFrom: '2026-01-01' })).json().id as string;
    const calc = (await call('MH', 'POST', `/projects/${id}/fees`, { name: 'Hauptauftrag' })).json().id as string;
    await call('MH', 'PUT', `/fee-calculations/${calc}/content`, { services: [], items: [{ id: randomUUID(), kind: 'flat', label: 'Studie', calc: 'flat', amountCents: 100_000 }] });
    const o = (await call('MH', 'POST', `/fee-calculations/${calc}/offer-documents`, {})).json().id as string;
    expect((await call('MH', 'POST', `/offer-documents/${o}/send`, {})).statusCode).toBe(409);
    expect((await call('EH', 'PATCH', `/offer-documents/${o}`, { title: 'x' })).statusCode).toBeGreaterThanOrEqual(403);
  });
});
