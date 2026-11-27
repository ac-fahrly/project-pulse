/**
 * Phase 8 / Punkt 4 über die API: Nachunternehmer (5.4) – Auftrag mit Positionen je Phase (Budgetierung 5.2),
 * Statushistorie, Eingangsrechnungen mit Freigabe (PL; über der Grenze zusätzlich GF; nie der Erfasser),
 * Kostenbuchung 2998, GoBD-Sperre, Dokumente, Abschlussprüfung, Liquidität, Auftragsübersicht.
 * Daten ändernde Tests laufen auf einem eigenen Projekt (Demo-Daten bleiben für andere Testdateien unverändert).
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, schema, withContext, type DbHandle } from '@pulse/db';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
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
  for (const sc of ['MH', 'TW', 'JN', 'EH', 'SK']) {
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

const projectId = async (number: string) => ((await call('MH', 'GET', '/projects')).json() as { id: string; number: string }[]).find((p) => p.number === number)!.id;

type Sub = {
  canEdit: boolean;
  orders: { id: string; status: string; history: { status: string; date: string }[]; positions: { id: string; phaseId: string; orderedCents: number; approvedCents: number; pendingCents: number; restCents: number }[]; totals: { orderedCents: number; approvedCents: number; pendingCents: number; restCents: number }; invoices: { id: string; status: string }[]; documents: { id: string }[] }[];
  phases: { id: string; code: string | null; subcontractorCents: number }[];
  subcontractors: { id: string; name: string; contacts: { id: string }[] }[];
};
const subs = async (id: string, as = 'MH') => (await call(as, 'GET', `/projects/${id}/subcontracts`)).json() as Sub;

describe('5.4 Demo: Aufträge entsprechen dem bisherigen NU-Budget', () => {
  it('2026-001 TGA bei Haustechnik Meier, Rechnung wartet auf den Projektleiter', async () => {
    const s = await subs(await projectId('2026-001'), 'TW');
    expect(s.canEdit).toBe(true);
    expect(s.orders).toHaveLength(1);
    expect(s.orders[0]!.totals).toMatchObject({ orderedCents: 1_200_000, pendingCents: 400_000, restCents: 800_000 });
    expect(s.phases.find((p) => p.code === 'LP5')!.subcontractorCents).toBe(1_200_000);
    const count = (await call('TW', 'GET', '/incoming-invoices-count')).json();
    expect(count.approvals).toBeGreaterThanOrEqual(1);
  });

  it('Mitarbeiter ohne Projektbezug sieht keine Nachunternehmer; Verwaltung sieht alle', async () => {
    expect((await call('SK', 'GET', `/projects/${await projectId('2026-001')}/subcontracts`)).statusCode).toBe(404);
    const all = (await call('EH', 'GET', '/subcontracts')).json() as { project: { number: string } }[];
    expect(all.map((o) => o.project.number)).toEqual(expect.arrayContaining(['2026-001', '2026-004']));
  });
});

describe('5.4 Nachunternehmer: Auftrag, Positionen, Eingangsrechnungen', () => {
  let pid = '';
  let orderId = '';
  let lp2 = '';
  let lp3 = '';
  let meier = '';

  beforeAll(async () => {
    const lk = (await call('MH', 'GET', '/projects-lookups')).json() as { nextNumber: string; employees: { id: string; shortcode: string }[]; templates?: { id: string }[] };
    const res = await call('MH', 'POST', '/projects', { number: lk.nextNumber, name: 'NU-Test', managerEmployeeId: lk.employees.find((e) => e.shortcode === 'JN')!.id, managerFrom: '2026-01-01' });
    pid = res.json().id;
    for (const code of ['LP2', 'LP3']) await call('MH', 'POST', `/projects/${pid}/phases`, { code, name: code === 'LP2' ? 'Vorplanung' : 'Entwurfsplanung', agreedFeeCents: 10_000_000 });
    const s = await subs(pid);
    lp2 = s.phases.find((p) => p.code === 'LP2')!.id;
    lp3 = s.phases.find((p) => p.code === 'LP3')!.id;
    meier = s.subcontractors.find((a) => a.name === 'Haustechnik Meier GmbH')!.id;
  });

  it('5.4.1 nur Adressen mit Rolle Nachunternehmer und Ansprechpartner', async () => {
    const s = await subs(pid);
    const client = (await call('MH', 'GET', '/addresses')).json() as { id: string; name: string }[];
    const sommer = client.find((a) => a.name === 'Familie Sommer')!.id;
    expect((await call('MH', 'POST', `/projects/${pid}/subcontracts`, { addressId: sommer, title: 'x' })).statusCode).toBe(400);
    const res = await call('MH', 'POST', `/projects/${pid}/subcontracts`, { addressId: meier, contactId: s.subcontractors.find((a) => a.id === meier)!.contacts[0]!.id, title: 'TGA-Planung', number: 'NU-T-1' });
    expect(res.statusCode).toBe(200);
    orderId = res.json().id;
  });

  it('5.4.2/5.2 Positionen je Phase fließen in die Budgetierung; dort gesperrt', async () => {
    const put = await call('MH', 'PUT', `/subcontracts/${orderId}/positions`, {
      positions: [
        { phaseId: lp2, description: 'Vorplanung TGA', amountCents: 2_000_000 },
        { phaseId: lp3, description: 'Entwurf TGA', amountCents: 6_000_000 },
      ],
    });
    expect(put.statusCode).toBe(200);
    const s = await subs(pid);
    expect(s.phases.find((p) => p.id === lp3)!.subcontractorCents).toBe(6_000_000);
    expect((await call('MH', 'PATCH', `/projects/${pid}/phases/${lp3}`, { subcontractorCents: 1 })).statusCode).toBe(409);
    // ohne Beauftragung keine Rechnung
    const early = await call('EH', 'POST', '/incoming-invoices', { orderId, documentNo: 'R-0', invoiceDate: today, lines: [{ positionId: s.orders[0]!.positions[0]!.id, netCents: 100 }] });
    expect(early.statusCode).toBe(409);
  });

  it('5.4.2 Status mit automatischem Datum; Storno nimmt den Wert aus dem Budget', async () => {
    expect((await call('MH', 'POST', `/subcontracts/${orderId}/status`, { status: 'completed' })).statusCode).toBe(409);
    expect((await call('MH', 'POST', `/subcontracts/${orderId}/status`, { status: 'cancelled' })).statusCode).toBe(200);
    expect((await subs(pid)).phases.find((p) => p.id === lp3)!.subcontractorCents).toBe(0);
    expect((await call('MH', 'POST', `/subcontracts/${orderId}/status`, { status: 'offer' })).statusCode).toBe(200);
    expect((await call('MH', 'POST', `/subcontracts/${orderId}/status`, { status: 'ordered', date: '2026-11-02' })).statusCode).toBe(200);
    const o = (await subs(pid)).orders[0]!;
    expect(o.history.map((h) => h.status)).toEqual(['offer', 'cancelled', 'offer', 'ordered']);
    expect(o.history.at(-1)!.date).toBe('2026-11-02');
    expect((await subs(pid)).phases.find((p) => p.id === lp3)!.subcontractorCents).toBe(6_000_000);
  });

  it('5.4.3 Freigabe bis zur Grenze durch den PL; nie der Erfasser; Kostenbuchung 2998; GoBD-Sperre', async () => {
    const pos = (await subs(pid)).orders[0]!.positions;
    const res = await call('EH', 'POST', '/incoming-invoices', { orderId, documentNo: 'HTM-T-1', invoiceDate: today, dueDate: today, lines: [{ positionId: pos[0]!.id, netCents: 1_500_000 }] });
    expect(res.statusCode).toBe(200);
    const id = res.json().id;
    // dieselbe Belegnummer desselben Nachunternehmers wird erkannt (6.5)
    const dup = await call('EH', 'POST', '/incoming-invoices', { orderId, documentNo: 'HTM-T-1', invoiceDate: today, lines: [{ positionId: pos[0]!.id, netCents: 1 }] });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().message).toMatch(/bereits erfasst/);
    expect((await call('EH', 'POST', `/incoming-invoices/${id}/approve`)).statusCode).toBe(403);
    const d = (await call('JN', 'GET', `/incoming-invoices/${id}`)).json();
    expect(d).toMatchObject({ netCents: 1_500_000, vatCents: 285_000, grossCents: 1_785_000, canAdvance: true, large: false });
    expect((await call('JN', 'POST', `/incoming-invoices/${id}/approve`)).json().status).toBe('approved');
    const tenantId = (await call('MH', 'GET', '/me')).json().activeTenantId as string;
    const asTenant = <T>(fn: Parameters<typeof withContext<T>>[2]) => withContext(handle.db, { tenantId, userId: null }, fn);
    const [posting] = await asTenant((tx) => tx.select().from(schema.posting).where(eq(schema.posting.sourceId, id)));
    expect(posting).toMatchObject({ amountCents: -1_500_000, phaseId: lp2, sourceType: 'incoming_invoice' });
    expect((await call('EH', 'PATCH', `/incoming-invoices/${id}`, { note: 'x' })).statusCode).toBe(409);
    expect((await call('EH', 'DELETE', `/incoming-invoices/${id}`)).statusCode).toBe(409);
    await expect(asTenant((tx) => tx.update(schema.incomingInvoice).set({ netCents: 1 }).where(eq(schema.incomingInvoice.id, id)))).rejects.toThrow();
    // Abrechnungsstand: freigegeben, Rest; Überschreitung erkennbar
    const p = (await subs(pid)).orders[0]!.positions.find((x) => x.phaseId === lp2)!;
    expect(p).toMatchObject({ approvedCents: 1_500_000, restCents: 500_000 });
    // bezahlt (Verwaltung), nicht in der Zukunft
    expect((await call('JN', 'POST', `/incoming-invoices/${id}/paid`, { paidOn: today })).statusCode).toBe(403);
    expect((await call('EH', 'POST', `/incoming-invoices/${id}/paid`, { paidOn: '2099-01-01' })).statusCode).toBe(400);
    expect((await call('EH', 'POST', `/incoming-invoices/${id}/paid`, { paidOn: today })).statusCode).toBe(200);
  });

  it('über der Grenze: PL prüft, GF gibt frei (nicht dieselbe Person); Schlussrechnung schließt den Auftrag', async () => {
    const pos = (await subs(pid)).orders[0]!.positions;
    const res = await call('EH', 'POST', '/incoming-invoices', { orderId, documentNo: 'HTM-T-2', kind: 'final', invoiceDate: today, lines: [{ positionId: pos.find((x) => x.phaseId === lp3)!.id, netCents: 5_500_000 }] });
    const id = res.json().id;
    expect((await call('JN', 'POST', `/incoming-invoices/${id}/approve`)).json().status).toBe('checked');
    expect((await call('JN', 'POST', `/incoming-invoices/${id}/approve`)).statusCode).toBe(403);
    // Abschlussprüfung: Rechnung in Prüfung → nicht abgerechnet
    const st = (await call('MH', 'GET', `/projects/${pid}/closing-check`)).json();
    expect(((Array.isArray(st) ? st : st.checks) as { key: string; ok: boolean }[]).find((c) => c.key === 'subcontractors')!.ok).toBe(false);
    // Rückgabe mit Kommentar, erneute Prüfung
    expect((await call('MH', 'POST', `/incoming-invoices/${id}/return`, { comment: 'Aufmaß fehlt' })).statusCode).toBe(200);
    expect((await call('JN', 'GET', `/incoming-invoices/${id}`)).json()).toMatchObject({ status: 'received', returnComment: 'Aufmaß fehlt' });
    expect((await call('JN', 'POST', `/incoming-invoices/${id}/approve`)).json().status).toBe('checked');
    expect((await call('MH', 'POST', `/incoming-invoices/${id}/approve`)).json().status).toBe('approved');
    const o = (await subs(pid)).orders[0]!;
    expect(o.status).toBe('completed');
    expect(o.totals).toMatchObject({ orderedCents: 8_000_000, approvedCents: 7_000_000, pendingCents: 0, restCents: 1_000_000 });
  });

  it('Dokumente: Vergleichsangebot am Auftrag; Original einer freigegebenen Rechnung gesperrt', async () => {
    const pdf = Buffer.from('%PDF-1.4\n% Test\n').toString('base64');
    expect((await call('MH', 'POST', '/documents', { ownerType: 'subcontract_order', ownerId: orderId, fileName: 'x.pdf', mimeType: 'application/pdf', data: Buffer.from('kein pdf').toString('base64') })).statusCode).toBe(400);
    const up = await call('MH', 'POST', '/documents', { ownerType: 'subcontract_order', ownerId: orderId, fileName: 'Vergleichsangebot.pdf', mimeType: 'application/pdf', data: pdf });
    expect(up.statusCode).toBe(200);
    const get = await call('JN', 'GET', `/documents/${up.json().id}`);
    expect(get.headers['content-type']).toBe('application/pdf');
    expect(get.body.startsWith('%PDF-')).toBe(true);
    expect((await call('SK', 'GET', `/documents/${up.json().id}`)).statusCode).toBe(404);
    expect((await call('MH', 'DELETE', `/documents/${up.json().id}`)).statusCode).toBe(200);
    const inv = (await subs(pid)).orders[0]!.invoices[0]!.id;
    const orig = await call('EH', 'POST', '/documents', { ownerType: 'incoming_invoice', ownerId: inv, fileName: 'HTM-T-1.pdf', mimeType: 'application/pdf', data: pdf });
    expect(orig.statusCode).toBe(200);
    expect((await call('MH', 'DELETE', `/documents/${orig.json().id}`)).statusCode).toBe(409);
    // Auftrag mit Rechnungen bleibt erhalten
    expect((await call('MH', 'DELETE', `/subcontracts/${orderId}`)).statusCode).toBe(409);
  });

  it('9.3 Abschlussprüfung „Nachunternehmer abgerechnet“ und 9.4 Liquidität', async () => {
    const st = (await call('MH', 'GET', `/projects/${pid}/closing-check`)).json();
    const checks = (Array.isArray(st) ? st : st.checks) as { key: string; ok: boolean | null }[];
    expect(checks.find((c) => c.key === 'subcontractors')!.ok).toBe(true);
    const liq = (await call('MH', 'GET', '/liquidity?view=payments')).json() as { rows: { key: string; values: number[] }[]; months: string[] };
    expect(liq.rows.find((r) => r.key === 'out_costs')).toBeDefined();
  });
});
