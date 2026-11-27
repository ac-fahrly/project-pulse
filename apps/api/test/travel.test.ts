/**
 * Phase 8 / Punkt 5a Reisekosten (6.4) über die API: Fahrzeugstamm und Länderliste (2.4), Reise mit automatischer
 * Verpflegungspauschale und Kürzung, Kilometer (Privat-/Firmenwagen), Ticket mit USt, Belege, Einreichen, Rückgabe,
 * Freigabe durch den Teamleiter (nie selbst) mit Buchung aufs Projekt und Archivierung der Belege.
 * JN (Team Hochbau) erfasst, TW (Teamleiter Hochbau) gibt frei.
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
  for (const sc of ['MH', 'JN', 'TW', 'SK', 'EH']) {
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
const ok = async (p: Promise<LightMyRequestResponse>) => {
  const r = await p;
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
};

type Item = { id: string; kind: string; date: string; grossCents: number; netCents: number; reimburseCents: number; breakfast: boolean; documents: { id: string; lockedAt: string | null }[] };
type Detail = { report: { status: string; returnComment: string | null }; items: Item[]; totals: { reimburseCents: number; netCents: number }; canEdit: boolean; canApprove: boolean; missingRate: boolean };
const detail = async (as: string, id: string) => (await ok(call(as, 'GET', `/travel/reports/${id}`))) as Detail;

let projectId = '';
let privateCar = '';
let companyCar = '';
let tripId = '';
const directCosts = async () => ((await call('MH', 'GET', '/controlling/projects')).json().rows as { id: string; totals: { directCents: number } }[]).find((r) => r.id === projectId)!.totals.directCents;

describe('6.4 Reisekosten (Punkt 5a)', () => {
  it('Stammdaten: Fahrzeuge und Länderliste (Inland vorbelegt „bitte prüfen“, CSV-Import), nur mit „Stammdaten pflegen“', async () => {
    projectId = ((await ok(call('JN', 'GET', '/projects'))) as { id: string; number: string }[] | { rows: { id: string; number: string }[] }) instanceof Array
      ? ((await ok(call('JN', 'GET', '/projects'))) as { id: string; number: string }[]).find((p) => p.number === '2026-002')!.id
      : ((await ok(call('JN', 'GET', '/projects'))) as { rows: { id: string; number: string }[] }).rows.find((p) => p.number === '2026-002')!.id;
    expect((await call('JN', 'POST', '/travel/vehicles', { name: 'Privat', kind: 'private' })).statusCode).toBe(403);
    privateCar = (await ok(call('MH', 'POST', '/travel/vehicles', { name: 'Privatwagen JN', plate: 'M-JN 1', kind: 'private' }))).id;
    companyCar = (await ok(call('MH', 'POST', '/travel/vehicles', { name: 'Firmenwagen', plate: 'M-PP 7', kind: 'company', kmRateCents: 45 }))).id;
    const vs = (await ok(call('JN', 'GET', '/travel/vehicles'))) as { id: string; kmRateCents: number }[];
    expect(vs.find((v) => v.id === privateCar)!.kmRateCents).toBe(30);
    const rates = (await ok(call('MH', 'GET', '/travel/rates'))) as { country: string; fullDayCents: number; partialDayCents: number; overnightCents: number; checked: boolean }[];
    expect(rates.find((r) => r.country === 'DE')).toMatchObject({ fullDayCents: 2800, partialDayCents: 1400, overnightCents: 2000, checked: false });
    const csv = 'Land;gültig ab;24 h;An-/Abreise;Übernachtung\nPL;01.01.2026;29,00;20,00;105,00\nXX;kaputt;1;1;1\n';
    const prev = await ok(call('MH', 'POST', '/travel/rates/import', { csv }));
    expect(prev.errors).toHaveLength(1);
    expect((await call('MH', 'POST', '/travel/rates/import', { csv, commit: true })).statusCode).toBe(400);
    expect((await ok(call('MH', 'POST', '/travel/rates/import', { csv: csv.replace('XX;kaputt;1;1;1\n', ''), commit: true }))).imported).toBe(1);
    expect((await call('JN', 'POST', '/travel/rates/import', { csv, commit: true })).statusCode).toBe(403);
  });

  it('Reise: Verpflegungspauschale je Tag aus Abreise/Rückkehr, Kürzung für Frühstück; Pauschale nicht löschbar', async () => {
    tripId = (await ok(call('JN', 'POST', '/travel/reports', { kind: 'trip', title: 'Baustelle Freising', departureAt: '2026-03-02T07:00', returnAt: '2026-03-04T18:00', country: 'DE', destination: 'Freising', projectId }))).id;
    let d = await detail('JN', tripId);
    const pd = d.items.filter((i) => i.kind === 'per_diem');
    expect(pd.map((i) => [i.date, i.grossCents])).toEqual([
      ['2026-03-02', 1400],
      ['2026-03-03', 2800],
      ['2026-03-04', 1400],
    ]);
    await ok(call('JN', 'PATCH', `/travel/items/${pd[1]!.id}`, { breakfast: true }));
    expect((await call('JN', 'PATCH', `/travel/items/${pd[1]!.id}`, { amountCents: 99_999 })).statusCode).toBe(400);
    expect((await call('JN', 'DELETE', `/travel/items/${pd[0]!.id}`)).statusCode).toBe(400);
    // Rückreise einen Tag früher: Pauschale des 4.3. entfällt, Kürzung am 3.3. bleibt
    await ok(call('JN', 'PATCH', `/travel/reports/${tripId}`, { returnAt: '2026-03-03T20:00' }));
    d = await detail('JN', tripId);
    expect(d.items.filter((i) => i.kind === 'per_diem').map((i) => [i.date, i.grossCents, i.breakfast])).toEqual([
      ['2026-03-02', 1400, false],
      ['2026-03-03', 1400 - 560, true],
    ]);
    await ok(call('JN', 'PATCH', `/travel/reports/${tripId}`, { returnAt: '2026-03-04T18:00' }));
    d = await detail('JN', tripId);
    expect(d.items.filter((i) => i.kind === 'per_diem').map((i) => i.grossCents)).toEqual([1400, 2240, 1400]);
  });

  let ticket = '';
  it('Positionen: Privatwagen (Kilometerstand), Firmenwagen ohne Erstattung, Ticket mit USt, Beleg als PDF', async () => {
    await ok(call('JN', 'POST', `/travel/reports/${tripId}/items`, { date: '2026-03-02', kind: 'km', vehicleId: privateCar, kmStart: 52_000, kmEnd: 52_100, description: 'Hinfahrt' }));
    await ok(call('JN', 'POST', `/travel/reports/${tripId}/items`, { date: '2026-03-03', kind: 'km', vehicleId: companyCar, km: 100, description: 'Baustellenfahrten' }));
    ticket = (await ok(call('JN', 'POST', `/travel/reports/${tripId}/items`, { date: '2026-03-04', kind: 'ticket', amountCents: 11_900, vatRatePct: '19', description: 'Bahn zurück' }))).id;
    expect((await call('JN', 'POST', `/travel/reports/${tripId}/items`, { date: '2026-03-04', kind: 'km', km: 10 })).statusCode).toBe(400);
    expect((await call('JN', 'POST', `/travel/reports/${tripId}/items`, { date: '2026-03-04', kind: 'per_diem', amountCents: 1 })).statusCode).toBe(400);
    const pdf = Buffer.from('%PDF-1.4\n% Beleg\n').toString('base64');
    await ok(call('JN', 'POST', '/documents', { ownerType: 'travel_item', ownerId: ticket, fileName: 'bahn.pdf', mimeType: 'application/pdf', data: pdf }));
    const d = await detail('JN', tripId);
    const byKind = (k: string) => d.items.filter((i) => i.kind === k);
    expect(byKind('km').map((i) => [i.grossCents, i.reimburseCents])).toEqual([
      [3000, 3000],
      [4500, 0],
    ]);
    expect(byKind('ticket')[0]).toMatchObject({ grossCents: 11_900, netCents: 10_000, reimburseCents: 11_900 });
    expect(byKind('ticket')[0]!.documents).toHaveLength(1);
    expect(d.totals).toEqual({ reimburseCents: 1400 + 2240 + 1400 + 3000 + 11_900, grossCents: 1400 + 2240 + 1400 + 3000 + 4500 + 11_900, netCents: 1400 + 2240 + 1400 + 3000 + 4500 + 10_000 });
    // andere Mitarbeiter sehen die Reise nicht
    expect((await call('SK', 'GET', `/travel/reports/${tripId}`)).statusCode).toBe(404);
  });

  it('Ablauf: Einreichen sperrt, nur der Teamleiter gibt frei (nie selbst), Rückgabe mit Grund, Zähler', async () => {
    await ok(call('JN', 'POST', `/travel/reports/${tripId}/submit`));
    expect((await call('JN', 'POST', `/travel/reports/${tripId}/items`, { date: '2026-03-04', kind: 'flat', amountCents: 500 })).statusCode).toBe(409);
    expect((await call('JN', 'POST', `/travel/reports/${tripId}/approve`)).statusCode).toBe(403);
    expect((await ok(call('TW', 'GET', '/counters'))).freigaben).toBeGreaterThanOrEqual(1);
    const list = (await ok(call('TW', 'GET', '/travel/reports?scope=approve'))) as { id: string; reimburseCents: number }[];
    expect(list.find((r) => r.id === tripId)!.reimburseCents).toBe(19_940);
    expect((await call('TW', 'POST', `/travel/reports/${tripId}/return`, { comment: '' })).statusCode).toBe(400);
    await ok(call('TW', 'POST', `/travel/reports/${tripId}/return`, { comment: 'Beleg Hotel fehlt?' }));
    const d = await detail('JN', tripId);
    expect(d.report).toMatchObject({ status: 'draft', returnComment: 'Beleg Hotel fehlt?' });
    await ok(call('JN', 'POST', `/travel/reports/${tripId}/submit`));
  });

  it('Freigabe bucht Kosten netto aufs Projekt (Firmenwagen entlastet die OE), Belege archiviert', async () => {
    const before = await directCosts();
    const r = await ok(call('TW', 'POST', `/travel/reports/${tripId}/approve`));
    expect(r.postings).toBe(7);
    expect(await directCosts()).toBe(before - (1400 + 2240 + 1400 + 3000 + 4500 + 10_000));
    const d = await detail('JN', tripId);
    expect(d.report.status).toBe('approved');
    const doc = d.items.find((i) => i.id === ticket)!.documents[0]!;
    expect(doc.lockedAt).not.toBeNull();
    expect((await call('JN', 'DELETE', `/documents/${doc.id}`)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await call('TW', 'POST', `/travel/reports/${tripId}/approve`)).statusCode).toBe(409);
  });

  it('Monatsabrechnung: Positionen nur im Monat; Ausland ohne Pauschalen lässt sich nicht einreichen', async () => {
    const m = (await ok(call('JN', 'POST', '/travel/reports', { kind: 'month', title: 'Fahrten März', month: '2026-03-01', projectId }))).id;
    expect((await call('JN', 'POST', `/travel/reports/${m}/items`, { date: '2026-04-01', kind: 'km', vehicleId: privateCar, km: 12 })).statusCode).toBe(400);
    await ok(call('JN', 'POST', `/travel/reports/${m}/items`, { date: '2026-03-20', kind: 'quantity', quantity: '3', unitPriceCents: 250, description: 'Parkscheine' }));
    expect((await detail('JN', m)).items[0]!.grossCents).toBe(750);
    const fr = (await ok(call('JN', 'POST', '/travel/reports', { kind: 'trip', title: 'Messe Paris', departureAt: '2026-05-04T06:00', returnAt: '2026-05-05T22:00', country: 'FR', projectId }))).id;
    expect((await detail('JN', fr)).missingRate).toBe(true);
    expect((await call('JN', 'POST', `/travel/reports/${fr}/submit`)).statusCode).toBe(409);
    await ok(call('JN', 'DELETE', `/travel/reports/${fr}`));
    const own = (await ok(call('JN', 'GET', '/travel/reports'))) as { id: string }[];
    expect(own.map((r) => r.id)).toEqual(expect.arrayContaining([tripId, m]));
    expect(own.some((r) => r.id === fr)).toBe(false);
  });
});

describe('6.4 Erstattung, Export, Belege und Übernahme in Rechnungen (Punkt 5b)', () => {
  it('Verwaltungsliste nur mit „Reisekosten verwalten“ (Verwaltung)', async () => {
    const list = (await ok(call('EH', 'GET', '/travel/admin?status=approved'))) as { id: string; personnelNo: string; receiptNo: string; reimburseCents: number; exportedAt: string | null }[];
    const row = list.find((r) => r.id === tripId)!;
    expect(row).toMatchObject({ reimburseCents: 19_940, exportedAt: null, receiptNo: 'RK-JN-20260302' });
    expect((await call('JN', 'GET', '/travel/admin')).statusCode).toBe(403);
    expect((await call('TW', 'GET', '/travel/admin')).statusCode).toBe(403);
  });

  it('Lohn-CSV: erst mit Lohnarten; markiert „exportiert“, erneuter Export nur bewusst', async () => {
    expect((await call('EH', 'POST', '/travel/export', { kind: 'payroll', reportIds: [tripId] })).statusCode).toBe(409);
    await ok(call('EH', 'PUT', '/travel/export-settings', { payrollTaxFree: '700', payrollTaxable: '701' }));
    const r = await call('EH', 'POST', '/travel/export', { kind: 'payroll', reportIds: [tripId] });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['content-disposition']).toContain('reisekosten-lohn-');
    const lines = r.body.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe('Personalnummer;Name;Monat;Lohnart;Betrag;steuerpflichtig');
    expect(lines[1]).toMatch(/^\d+;"Neumann, Jonas";03\/2026;700;199,40;nein$/);
    expect(lines).toHaveLength(2);
    expect((await call('EH', 'POST', '/travel/export', { kind: 'payroll', reportIds: [tripId] })).statusCode).toBe(409);
    expect((await call('EH', 'POST', '/travel/export', { kind: 'payroll', reportIds: [tripId], again: true })).statusCode).toBe(200);
    // Teil-Update der Einstellungen behält die übrigen Werte
    await ok(call('EH', 'PUT', '/travel/export-settings', { consultantNo: '1234567' }));
    const st = (await ok(call('EH', 'GET', '/travel/export-settings'))) as { settings: { payrollTaxFree: string }; payrollErrors: string[] };
    expect(st.settings.payrollTaxFree).toBe('700');
    expect(st.payrollErrors).toEqual([]);
  });

  it('DATEV-Buchungsstapel: erst mit Konten; Erstattungsbuchungen ohne Firmenwagen', async () => {
    const miss = await call('EH', 'POST', '/travel/export', { kind: 'datev', reportIds: [tripId] });
    expect(miss.statusCode).toBe(409);
    expect(miss.json().message).toContain('Mandantennummer');
    await ok(
      call('EH', 'PUT', '/travel/export-settings', {
        clientNo: '10001',
        accountLength: 4,
        offsetAccount: '1755',
        accounts: { km: '4673', km_company: '4570', ticket: '4673', hotel: '4676', per_diem: '4674', flat: '4670', quantity: '4670' },
      }),
    );
    const r = await call('EH', 'POST', '/travel/export', { kind: 'datev', reportIds: [tripId] });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['content-type']).toContain('windows-1252');
    const lines = r.rawPayload.toString('latin1').trim().split('\r\n');
    expect(lines[0]!.startsWith('"EXTF";700;21;"Buchungsstapel"')).toBe(true);
    // 3 Pauschalen, Privatwagen, Ticket (Firmenwagen ohne Erstattung entfällt)
    expect(lines).toHaveLength(2 + 5);
    expect(lines.find((l) => l.startsWith('119,00'))).toContain(';4673;1755;"9";0403;"RK-JN-20260302"');
  });

  it('Erstattet separat mit Datum; Abrechnungsbeleg für eigene und Verwaltung', async () => {
    await ok(call('EH', 'POST', '/travel/reimburse', { reportIds: [tripId], date: '2026-03-31' }));
    expect((await detail('JN', tripId)).report.status).toBe('reimbursed');
    expect((await call('EH', 'POST', '/travel/reimburse', { reportIds: [tripId], date: '2026-03-31' })).statusCode).toBe(409);
    const rec = (await ok(call('EH', 'GET', `/travel/receipts?ids=${tripId}`))) as { reports: { report: { receiptNo: string }; totals: { reimburseCents: number } }[] };
    expect(rec.reports[0]).toMatchObject({ report: { receiptNo: 'RK-JN-20260302' }, totals: { reimburseCents: 19_940 } });
    expect((await call('JN', 'GET', `/travel/receipts?ids=${tripId}`)).statusCode).toBe(200);
    expect((await call('SK', 'GET', `/travel/receipts?ids=${tripId}`)).statusCode).toBe(404);
  });

  it('7.1 Übernahme weiterberechenbarer Reisekosten als Nebenkosten, nur einmal abrechenbar', async () => {
    const t2 = (await ok(call('JN', 'POST', '/travel/reports', { kind: 'month', title: 'Plotkosten April', month: '2026-04-01', projectId }))).id;
    const item = (await ok(call('JN', 'POST', `/travel/reports/${t2}/items`, { date: '2026-04-10', kind: 'flat', amountCents: 11_900, vatRatePct: '19', description: 'Plots Bauantrag', billable: true }))).id;
    await ok(call('JN', 'POST', `/travel/reports/${t2}/submit`));
    await ok(call('TW', 'POST', `/travel/reports/${t2}/approve`));
    const a = (await ok(call('JN', 'POST', '/invoices', { projectId, kind: 'progress' }))).id;
    type Inv = { travelAvailable: { id: string; netCents: number; selected: boolean }[]; lines: { kind: string; netCents: number; travelItemId: string | null; description: string }[]; netCents: number };
    let d = (await ok(call('JN', 'GET', `/invoices/${a}`))) as Inv;
    expect(d.travelAvailable.find((x) => x.id === item)).toMatchObject({ netCents: 10_000, selected: false });
    const netBefore = d.netCents;
    await ok(call('JN', 'PUT', `/invoices/${a}`, { travelItemIds: [item] }));
    d = (await ok(call('JN', 'GET', `/invoices/${a}`))) as Inv;
    const line = d.lines.find((l) => l.travelItemId === item)!;
    expect(line).toMatchObject({ kind: 'additional_cost', netCents: 10_000 });
    expect(line.description).toContain('Plots Bauantrag');
    expect(d.netCents).toBe(netBefore + 10_000);
    // andere Änderungen am Entwurf behalten die Übernahme
    await ok(call('JN', 'PUT', `/invoices/${a}`, { note: 'mit Plotkosten' }));
    expect(((await ok(call('JN', 'GET', `/invoices/${a}`))) as Inv).lines.some((l) => l.travelItemId === item)).toBe(true);
    const b = (await ok(call('JN', 'POST', '/invoices', { projectId, kind: 'progress' }))).id;
    expect(((await ok(call('JN', 'GET', `/invoices/${b}`))) as Inv).travelAvailable.some((x) => x.id === item)).toBe(false);
    expect((await call('JN', 'PUT', `/invoices/${b}`, { travelItemIds: [item] })).statusCode).toBe(409);
    await ok(call('JN', 'PUT', `/invoices/${a}`, { travelItemIds: [] }));
    expect(((await ok(call('JN', 'GET', `/invoices/${b}`))) as Inv).travelAvailable.some((x) => x.id === item)).toBe(true);
    // nicht weiterberechenbare Positionen erscheinen nicht
    const d2 = (await ok(call('JN', 'GET', `/invoices/${b}`))) as Inv;
    expect(d2.travelAvailable.every((x) => x.id === item)).toBe(true);
    await ok(call('JN', 'DELETE', `/invoices/${a}`));
    await ok(call('JN', 'DELETE', `/invoices/${b}`));
  });
});
