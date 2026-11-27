/**
 * Spec-Update 25.11.2026, Stufe 3b über die API: USt nach Leistungszeitraum mit Nachversteuerung (7.1), Brutto-Zu-/
 * Abschläge und durchlaufende Posten, manuelle Rechnung, Teilstorno, Zahlungsausfall (mindert den Erlös), Inkasso,
 * Zahlungsbeleg, Mahnnummern und gemeinsame Mahnung je Ansatz (7.3/7.4), GDPdU-Export und Verfahrensdokumentation (7.5).
 * Legt ein eigenes Projekt an.
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, type DbHandle } from '@pulse/db';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { todayBerlin } from '../src/context';
import { unzip } from '../src/lib/zip';

let handle: DbHandle;
let app: FastifyInstance;
const cookies: Record<string, string> = {};
const today = todayBerlin();

beforeAll(async () => {
  loadRootEnv();
  const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: requireEnv('TEST_DATABASE_URL'), AUTH_MODE: 'dev' });
  handle = createDb(config.DATABASE_URL, 4);
  app = await buildApp({ db: handle.db, config });
  for (const sc of ['MH', 'JN', 'EH']) {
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

type Line = { id: string; kind: string; netCents: number; phaseId: string | null };
type Detail = {
  id: string;
  number: string | null;
  status: string;
  vatRatePct: string;
  netCents: number;
  vatCents: number;
  grossCents: number;
  vatAdjustmentCents: number;
  grossAdjustmentCents: number;
  passThroughCents: number;
  payableCents: number;
  retentionCents: number;
  invoiceDate: string;
  lines: Line[];
  state: { openCents: number; docStatus: string | null; paidVatCents: number; writeOffCents: number } | null;
  passThroughAvailable: { id: string; selected: boolean }[];
};
const detail = async (id: string) => (await call('MH', 'GET', `/invoices/${id}`)).json() as Detail;
const approve = async (id: string) => {
  expect((await call('JN', 'POST', `/invoices/${id}/submit`)).statusCode).toBe(200);
  const r = await call('MH', 'POST', `/invoices/${id}/approve`);
  expect(r.statusCode, r.body).toBe(200);
  return r.json().number as string;
};

let projectId = '';
let projectNumber = '';
let phases: { id: string; code: string | null }[] = [];
const billed = async () => ((await call('MH', 'GET', '/controlling/projects')).json().rows as { number: string; totals: { kpis: { billedCents: number } } }[]).find((r) => r.number === projectNumber)!.totals.kpis.billedCents;

describe('Stufe 3b: Rechnungen, Zahlungen, Mahnungen, GoBD', () => {
  it('Vorbereitung: beauftragtes Projekt mit Phasen aus der Honorarberechnung und Leistungsstand', async () => {
    const lk = (await call('MH', 'GET', '/projects-lookups')).json() as { nextNumber: string; employees: { id: string; shortcode: string }[] };
    projectNumber = lk.nextNumber;
    projectId = (await call('MH', 'POST', '/projects', { number: projectNumber, name: 'Rechnungen 3b', managerEmployeeId: lk.employees.find((e) => e.shortcode === 'JN')!.id, managerFrom: '2026-01-01' })).json().id;
    const sommer = ((await call('MH', 'GET', '/addresses')).json() as { id: string; name: string }[]).find((a) => a.name === 'Familie Sommer')!.id;
    const patch = await call('MH', 'PATCH', `/projects/${projectId}`, { clientAddressId: sommer, vatMode: 'standard' });
    expect(patch.statusCode, patch.body).toBe(200);
    const calc = (await call('MH', 'POST', `/projects/${projectId}/fees`, { name: 'Hauptauftrag', mappingMode: 'auto' })).json().id;
    await call('MH', 'PUT', `/fee-calculations/${calc}/content`, { services: [{ id: randomUUID(), kind: 'hoai', profileKey: 'gebaeude', basisMode: 'manual', basis: '400000', zone: 3, ratePct: '0', textForm: true }], items: [] });
    const apply = await call('MH', 'POST', `/projects/${projectId}/fees/apply`, {});
    expect(apply.statusCode, apply.body).toBe(200);
    const st = await call('MH', 'POST', `/projects/${projectId}/status`, { status: 'commissioned', effectiveDate: today });
    expect(st.statusCode, st.body).toBe(200);
    phases = ((await call('MH', 'GET', `/projects/${projectId}/fees`)).json() as { phases: { id: string; code: string | null }[] }).phases;
    const lp = (c: string) => phases.find((p) => p.code === c)!.id;
    const pr = await call('MH', 'POST', `/projects/${projectId}/progress`, { date: today, entries: [{ phaseId: lp('LP1'), pct: '100' }, { phaseId: lp('LP2'), pct: '100' }, { phaseId: lp('LP3'), pct: '50' }] });
    expect(pr.statusCode, pr.body).toBe(200);
  });

  let first = '';
  let firstNet = 0;
  it('7.1 USt nach Leistungszeitraum: Leistung bis 31.12.2020 → 16 %; zurück auf heute → 19 %', async () => {
    const lp = (c: string) => phases.find((p) => p.code === c)!.id;
    first = (await call('JN', 'POST', '/invoices', { projectId, kind: 'progress' })).json().id;
    const lp1 = (await detail(first)).lines.find((l) => l.phaseId === lp('LP1'))!;
    // nur LP1 und LP2 abrechnen, Leistung bis Ende 2020
    expect((await call('JN', 'PUT', `/invoices/${first}`, { serviceFrom: '2020-07-01', serviceUntil: '2020-12-31', phases: [{ phaseId: lp('LP1'), cumulativeCents: lp1.netCents }] })).statusCode).toBe(200);
    let d = await detail(first);
    expect(Number(d.vatRatePct)).toBe(16);
    expect(d.vatCents).toBe(Math.round(d.netCents * 0.16));
    expect((await call('JN', 'PUT', `/invoices/${first}`, { serviceUntil: today })).statusCode).toBe(200);
    expect(Number((await detail(first)).vatRatePct)).toBe(19);
    expect((await call('JN', 'PUT', `/invoices/${first}`, { serviceUntil: '2020-12-31' })).statusCode).toBe(200);
    await approve(first);
    d = await detail(first);
    firstNet = d.netCents;
    expect(Number(d.vatRatePct)).toBe(16);
  });

  let second = '';
  let itemId = '';
  it('7.1 Nachversteuerung der Vorrechnung, Brutto-Abzug (nur Zahlbetrag) und durchlaufender Posten', async () => {
    itemId = (await call('JN', 'POST', `/projects/${projectId}/pass-through-items`, { date: today, description: 'Baugenehmigungsgebühr', receiptNo: 'GEB-1', amountCents: 25_000 })).json().id;
    second = (await call('JN', 'POST', '/invoices', { projectId, kind: 'progress' })).json().id;
    expect((await detail(second)).passThroughAvailable.map((x) => x.id)).toContain(itemId);
    const put = await call('JN', 'PUT', `/invoices/${second}`, { serviceUntil: today, passThroughIds: [itemId], extras: [{ kind: 'gross_adjustment', description: 'Förderanteil', phaseId: null, netCents: -100_000 }] });
    expect(put.statusCode, put.body).toBe(200);
    const before = await billed();
    const d0 = await detail(second);
    // Vorrechnung (16 %) wird mit 19 % nachversteuert
    expect(d0.vatAdjustmentCents).toBe(Math.round(firstNet * 0.03));
    expect(d0.vatCents).toBe(Math.round(d0.netCents * 0.19) + d0.vatAdjustmentCents);
    expect(d0.payableCents).toBe(d0.grossCents - d0.retentionCents - 100_000 + 25_000);
    await approve(second);
    // Erlös nur netto (ohne Brutto-Abzug und durchlaufende Posten)
    expect(await billed()).toBe(before + d0.netCents);
    const items = (await call('MH', 'GET', `/projects/${projectId}/pass-through-items`)).json().items as { id: string; status: string }[];
    expect(items.find((x) => x.id === itemId)!.status).toBe('invoiced');
    // Zahlung mit Belegnummer: Teilzahlung mit anteiliger USt
    const pay = await call('MH', 'POST', '/payments', { date: today, amountCents: 50_000, receiptNo: 'KA-4711', printNote: 'Danke', allocations: [{ invoiceId: second, amountCents: 50_000 }] });
    expect(pay.statusCode, pay.body).toBe(200);
    const d1 = await detail(second);
    expect(d1.state).toMatchObject({ docStatus: 'partial' });
    expect(d1.state!.paidVatCents).toBe(Math.round((50_000 * d1.vatCents) / d1.grossCents));
  });

  it('7.1 Teilstorno: Position teilweise zurücknehmen; Rechnung bleibt gültig, offener Betrag und Erlös sinken', async () => {
    const d = await detail(first);
    const line = d.lines.find((l) => l.kind === 'fee')!;
    const openBefore = d.state!.openCents;
    const before = await billed();
    expect((await call('MH', 'POST', `/invoices/${first}/partial-cancel`, { reason: 'Teilleistung entfällt', lines: [{ lineId: line.id, netCents: line.netCents + 1 }] })).statusCode).toBe(400);
    const r = await call('MH', 'POST', `/invoices/${first}/partial-cancel`, { reason: 'Teilleistung entfällt', lines: [{ lineId: line.id, netCents: 10_000 }] });
    expect(r.statusCode, r.body).toBe(200);
    const doc = await detail(r.json().id);
    expect(doc).toMatchObject({ status: 'released', netCents: -10_000, vatCents: -1_600 });
    expect(doc.state!.docStatus).toBe('settled');
    expect((await detail(first)).state!.openCents).toBe(openBefore - 11_600);
    expect(await billed()).toBe(before - 10_000);
  });

  let manualA = '';
  let manualB = '';
  it('7.1 manuelle Rechnung: externe Nummer und Datum, Vier-Augen-Freigabe; Nummer nicht doppelt', async () => {
    const lp = (c: string) => phases.find((p) => p.code === c)!.id;
    manualA = (await call('JN', 'POST', '/invoices', { projectId, kind: 'progress', manual: { externalNumber: 'EXT-77', invoiceDate: '2026-01-02' } })).json().id;
    const base = (await call('JN', 'GET', `/projects/${projectId}/invoice-basis`)).json().phases as { phaseId: string; previousCents: number; agreedFeeCents: number }[];
    const lp3 = base.find((b) => b.phaseId === lp('LP3'))!;
    expect((await call('JN', 'PUT', `/invoices/${manualA}`, { phases: [{ phaseId: lp3.phaseId, cumulativeCents: lp3.previousCents + 200_000 }] })).statusCode).toBe(200);
    expect(await approve(manualA)).toBe('EXT-77');
    const d = await detail(manualA);
    expect(d.invoiceDate).toBe('2026-01-02');
    manualB = (await call('JN', 'POST', '/invoices', { projectId, kind: 'progress', manual: { externalNumber: 'EXT-77', invoiceDate: '2026-01-03' } })).json().id;
    expect((await call('JN', 'PUT', `/invoices/${manualB}`, { phases: [{ phaseId: lp3.phaseId, cumulativeCents: lp3.previousCents + 300_000 }], dunningDays: 0 })).statusCode).toBe(200);
    expect((await call('JN', 'POST', `/invoices/${manualB}/submit`)).statusCode).toBe(200);
    expect((await call('MH', 'POST', `/invoices/${manualB}/approve`)).statusCode).toBe(409);
    await call('MH', 'POST', `/invoices/${manualB}/return`, { comment: 'Nummer' });
    expect((await call('JN', 'PUT', `/invoices/${manualB}`, { externalNumber: 'EXT-78' })).statusCode).toBe(200);
    expect(await approve(manualB)).toBe('EXT-78');
  });

  it('7.4 Mahnnummer und gemeinsame Mahnung je Ansatz; rechnungsspezifische Frist hat Vorrang', async () => {
    const bank = ((await call('MH', 'GET', '/bank-balances')).json() as { accounts: { id: string }[] }).accounts[0]!.id;
    expect((await call('MH', 'POST', '/bank-balances', { bankAccountId: bank, date: today, balanceCents: 1_000_000 })).statusCode).toBe(200);
    const proposal = (await call('MH', 'GET', '/dunning/proposal')).json() as { rows: { invoiceId: string; next: { level: number } | null }[] };
    const a = proposal.rows.find((x) => x.invoiceId === manualA)!;
    const b = proposal.rows.find((x) => x.invoiceId === manualB)!;
    expect(a.next?.level).toBe(1);
    expect(b.next?.level).toBe(1);
    const r = await call('MH', 'POST', '/dunning', { invoiceIds: [manualA, manualB], joint: true });
    expect(r.statusCode, r.body).toBe(200);
    const list = (await call('MH', 'GET', '/dunnings')).json() as { id: string; invoiceId: string; number: string | null }[];
    const own = list.filter((x) => x.invoiceId === manualA || x.invoiceId === manualB);
    expect(own).toHaveLength(2);
    expect(own[0]!.number).toMatch(/^MA-\d{4}-\d{4}$/);
    expect(own[0]!.number).toBe(own[1]!.number);
    const print = (await call('MH', 'GET', `/dunnings/${own[0]!.id}`)).json() as { others: unknown[] };
    expect(print.others).toHaveLength(1);
    expect((await detail(manualA)).state!.docStatus).toBe('reminder');
  });

  it('7.3 Inkasso und Zahlungsausfall: Status, kein Mahnvorschlag mehr, Ausfall mindert den Erlös', async () => {
    expect((await call('EH', 'POST', `/invoices/${manualB}/collection`, { since: today, note: 'Inkassobüro' })).statusCode).toBe(200);
    expect((await detail(manualB)).state!.docStatus).toBe('collection');
    const proposal = (await call('MH', 'GET', '/dunning/proposal')).json() as { rows: { invoiceId: string }[] };
    expect(proposal.rows.some((x) => x.invoiceId === manualB)).toBe(false);
    const before = await billed();
    const d = await detail(manualA);
    expect((await call('EH', 'POST', `/invoices/${manualA}/write-off`, { date: today, amountCents: d.state!.openCents + 1, reason: 'Insolvenz' })).statusCode).toBe(400);
    expect((await call('EH', 'POST', `/invoices/${manualA}/write-off`, { date: today, amountCents: 119_000, reason: 'Insolvenz' })).statusCode).toBe(200);
    const after = await detail(manualA);
    expect(after.state).toMatchObject({ docStatus: 'write_off_partial', writeOffCents: 119_000, openCents: d.state!.openCents - 119_000 });
    expect(await billed()).toBe(before - 100_000);
    expect((await call('EH', 'POST', `/invoices/${manualA}/write-off`, { date: today, reason: 'Rest uneinbringlich' })).statusCode).toBe(200);
    expect((await detail(manualA)).state!.docStatus).toBe('write_off');
  });

  it('7.5 GDPdU-Export (ZIP mit index.xml und Tabellen) und Verfahrensdokumentation; Rechte', async () => {
    expect((await call('JN', 'GET', `/gdpdu-export?from=2026-01-01&to=${today}`)).statusCode).toBe(403);
    const r = await call('MH', 'GET', `/gdpdu-export?from=2020-01-01&to=${today}`);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('application/zip');
    const files = unzip(r.rawPayload);
    expect(files.map((f) => f.name)).toEqual(expect.arrayContaining(['index.xml', 'belegliste.csv', 'rechnungen.csv', 'rechnungspositionen.csv', 'zahlungen.csv', 'mahnungen.csv', 'angebote.csv']));
    expect(files.every((f) => f.crcOk)).toBe(true);
    const index = files.find((f) => f.name === 'index.xml')!.data.toString('utf8');
    expect(index).toContain('<!DOCTYPE DataSet SYSTEM "gdpdu-01-09-2004.dtd">');
    expect(index).toContain('<URL>rechnungen.csv</URL>');
    const rechnungen = files.find((f) => f.name === 'rechnungen.csv')!.data.toString('utf8');
    expect(rechnungen).toContain('"EXT-77"');
    expect(rechnungen).toContain('"Teilstornorechnung"');
    expect(files.find((f) => f.name === 'zahlungen.csv')!.data.toString('utf8')).toContain('"KA-4711"');
    const proc = (await call('MH', 'GET', '/gobd/procedure')).json() as { permissions: { code: string; roles: string[] }[] };
    expect(proc.permissions.find((p) => p.code === 'invoice_out.approve')!.roles.length).toBeGreaterThan(0);
  });
});
