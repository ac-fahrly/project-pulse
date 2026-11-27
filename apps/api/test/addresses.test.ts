/**
 * Spec-Update 25.11.2026, Stufe 4a über die API (2.3 Adressdatenbank): Rollen je Projekt mit Rechnungsempfänger als
 * Schuldner, gespeicherte Filter (persönlich), Dublettenbereinigung mit Zusammenführen auch bei gesperrten Belegen,
 * CSV-Import mit Vorschau. Legt ein eigenes Projekt und eigene Adressen an.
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
  for (const sc of ['MH', 'JN', 'TW']) {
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

type Addr = { id: string; name: string; roles: string[]; city: string | null; phone: string | null };
const addresses = async () => (await call('MH', 'GET', '/addresses')).json() as Addr[];
const newAddress = async (p: Record<string, unknown>) => {
  const r = await call('MH', 'POST', '/addresses', { roles: [], ...p });
  expect(r.statusCode, r.body).toBe(200);
  return r.json().id as string;
};

let projectId = '';
let sommer = '';
let recipient = '';
let invoiceId = '';

describe('Stufe 4a: Adressdatenbank (2.3)', () => {
  it('Vorbereitung: beauftragtes Projekt mit Auftraggeber und Leistungsstand', async () => {
    const lk = (await call('MH', 'GET', '/projects-lookups')).json() as { nextNumber: string; employees: { id: string; shortcode: string }[] };
    projectId = (await call('MH', 'POST', '/projects', { number: lk.nextNumber, name: 'Adressen 4a', managerEmployeeId: lk.employees.find((e) => e.shortcode === 'JN')!.id, managerFrom: '2026-01-01' })).json().id;
    sommer = (await addresses()).find((a) => a.name === 'Familie Sommer')!.id;
    expect((await call('MH', 'PATCH', `/projects/${projectId}`, { clientAddressId: sommer })).statusCode).toBe(200);
    const calc = (await call('MH', 'POST', `/projects/${projectId}/fees`, { name: 'Hauptauftrag', mappingMode: 'auto' })).json().id;
    await call('MH', 'PUT', `/fee-calculations/${calc}/content`, { services: [{ id: randomUUID(), kind: 'hoai', profileKey: 'gebaeude', basisMode: 'manual', basis: '300000', zone: 3, ratePct: '0', textForm: true }], items: [] });
    expect((await call('MH', 'POST', `/projects/${projectId}/fees/apply`, {})).statusCode).toBe(200);
    expect((await call('MH', 'POST', `/projects/${projectId}/status`, { status: 'commissioned', effectiveDate: today })).statusCode).toBe(200);
    const phases = ((await call('MH', 'GET', `/projects/${projectId}/fees`)).json() as { phases: { id: string; code: string | null }[] }).phases;
    const pr = await call('MH', 'POST', `/projects/${projectId}/progress`, { date: today, entries: [{ phaseId: phases.find((p) => p.code === 'LP1')!.id, pct: '100' }] });
    expect(pr.statusCode, pr.body).toBe(200);
  });

  it('Rollen je Projekt: Rechnungsempfänger höchstens einmal, „sonstige“ braucht eine Bezeichnung, Adressrolle wird ergänzt', async () => {
    recipient = await newAddress({ name: 'Bauamt Teststadt GmbH', city: 'Teststadt', postalCode: '99999', phone: '+49 30 555123', paymentTermDays: 45 });
    const site = await newAddress({ name: 'Bauleitung Nord', city: 'Teststadt' });
    // Projektleiter pflegt die Rollen seines Projekts
    const r1 = await call('JN', 'POST', `/projects/${projectId}/address-roles`, { role: 'invoice_recipient', addressId: recipient });
    expect(r1.statusCode, r1.body).toBe(200);
    expect((await call('JN', 'POST', `/projects/${projectId}/address-roles`, { role: 'invoice_recipient', addressId: site })).statusCode).toBe(409);
    expect((await call('JN', 'POST', `/projects/${projectId}/address-roles`, { role: 'other', addressId: site })).statusCode).toBe(400);
    expect((await call('JN', 'POST', `/projects/${projectId}/address-roles`, { role: 'other', addressId: site, label: 'Prüfstatiker' })).statusCode).toBe(200);
    expect((await call('JN', 'POST', `/projects/${projectId}/address-roles`, { role: 'site_manager', addressId: site })).statusCode).toBe(200);
    // Ansprechpartner muss zur Adresse gehören
    const contact = (await call('MH', 'POST', `/addresses/${sommer}/contacts`, { lastName: 'Sommer' })).json().id;
    expect((await call('JN', 'POST', `/projects/${projectId}/address-roles`, { role: 'design_author', addressId: site, contactId: contact })).statusCode).toBe(400);
    // Teil-Update ändert nur die gesendeten Felder (Ansprechpartner, Zusatz bleiben)
    const site2 = (await call('JN', 'GET', `/projects/${projectId}/address-roles`)).json().roles.find((r: { role: string }) => r.role === 'other') as { id: string };
    expect((await call('JN', 'PATCH', `/projects/${projectId}/address-roles/${site2.id}`, { note: 'nur Statik' })).statusCode).toBe(200);
    const list = (await call('JN', 'GET', `/projects/${projectId}/address-roles`)).json() as { canEdit: boolean; roles: { role: string; roleLabel: string; addressName: string; note: string | null }[] };
    expect(list.roles.find((r) => r.role === 'other')).toMatchObject({ roleLabel: 'Prüfstatiker', note: 'nur Statik' });
    expect(list.canEdit).toBe(true);
    expect(list.roles.map((r) => r.roleLabel)).toEqual(['Rechnungsempfänger', 'Bauleiter', 'Prüfstatiker']);
    const all = await addresses();
    expect(all.find((a) => a.id === recipient)!.roles).toEqual(['client']);
    expect(all.find((a) => a.id === site)!.roles).toEqual(['participant']);
    // Adresse mit Projektrolle ist nicht löschbar
    expect((await call('MH', 'DELETE', `/addresses/${site}`)).statusCode).toBe(409);
  });

  it('Rechnungsempfänger ist Schuldner: neue Rechnung, Zahlungsziel und Empfänger bei Freigabe', async () => {
    invoiceId = (await call('JN', 'POST', '/invoices', { projectId, kind: 'progress' })).json().id;
    let d = (await call('MH', 'GET', `/invoices/${invoiceId}`)).json() as { client: { id: string; name: string } };
    expect(d.client).toMatchObject({ id: recipient, name: 'Bauamt Teststadt GmbH' });
    expect((await call('JN', 'POST', `/invoices/${invoiceId}/submit`)).statusCode).toBe(200);
    expect((await call('MH', 'POST', `/invoices/${invoiceId}/approve`)).statusCode).toBe(200);
    const det = (await call('MH', 'GET', `/invoices/${invoiceId}`)).json() as { client: { id: string }; dueDate: string; invoiceDate: string; recipientFrozen: boolean };
    expect(det.recipientFrozen).toBe(true);
    const days = (Date.parse(det.dueDate) - Date.parse(det.invoiceDate)) / 86_400_000;
    expect(days).toBe(45);
    // offene Posten laufen auf den Rechnungsempfänger
    const op = (await call('MH', 'GET', '/open-items')).json() as { items: { id: string; client: string | null }[] };
    expect(op.items.find((r) => r.id === invoiceId)?.client).toBe('Bauamt Teststadt GmbH');
    d = (await call('MH', 'GET', `/invoices/${invoiceId}`)).json();
    expect(d.client.id).toBe(recipient);
  });

  it('gespeicherte Filter sind persönlich; gleicher Name überschreibt', async () => {
    const a = await call('MH', 'POST', '/saved-filters', { scope: 'address', name: 'Auftraggeber Leipzig', definition: { search: 'Leipzig', role: 'client' } });
    expect(a.statusCode, a.body).toBe(200);
    await call('MH', 'POST', '/saved-filters', { scope: 'address', name: 'Auftraggeber Leipzig', definition: { search: 'Leipzig', role: 'client', groupBy: 'city' } });
    const mine = (await call('MH', 'GET', '/saved-filters?scope=address')).json() as { id: string; definition: Record<string, unknown> }[];
    expect(mine).toHaveLength(1);
    expect(mine[0]!.definition).toMatchObject({ groupBy: 'city' });
    expect((await call('JN', 'GET', '/saved-filters?scope=address')).json()).toEqual([]);
    // fremde Filter lassen sich nicht löschen
    await call('JN', 'DELETE', `/saved-filters/${mine[0]!.id}`);
    expect((await call('MH', 'GET', '/saved-filters?scope=address')).json()).toHaveLength(1);
    expect((await call('MH', 'DELETE', `/saved-filters/${mine[0]!.id}`)).statusCode).toBe(200);
    expect((await call('MH', 'GET', '/saved-filters?scope=address')).json()).toEqual([]);
  });

  let master = '';
  it('Dubletten: Vorschläge mit Gründen, „keine Dublette“ merken; nur mit „Stammdaten pflegen“', async () => {
    master = await newAddress({ name: 'Bauamt Teststadt', city: 'Teststadt', email: 'post@bauamt-test.de', roles: ['participant'] });
    const decoy = await newAddress({ name: 'Bauamt Teststadt Süd', city: 'Andernorts' });
    expect((await call('JN', 'GET', '/addresses/duplicates')).statusCode).toBe(403);
    type Group = { addresses: { id: string; usage: { projects: number; invoices: number } }[]; pairs: { a: string; b: string; reasonLabels: string[] }[] };
    let groups = (await call('MH', 'GET', '/addresses/duplicates')).json() as Group[];
    const g = groups.find((x) => x.addresses.some((a) => a.id === master))!;
    expect(g.addresses.map((a) => a.id).sort()).toEqual([master, recipient].sort());
    expect(g.pairs[0]!.reasonLabels).toEqual(['gleicher Name']);
    expect(g.addresses.find((a) => a.id === recipient)!.usage).toMatchObject({ projects: 1, invoices: 1 });
    expect(groups.some((x) => x.addresses.some((a) => a.id === decoy))).toBe(false);
    const other = await newAddress({ name: 'Ganz anders', phone: '030 555123' });
    groups = (await call('MH', 'GET', '/addresses/duplicates')).json() as Group[];
    expect(groups.find((x) => x.addresses.some((a) => a.id === other))!.pairs.find((p) => [p.a, p.b].includes(other))!.reasonLabels).toEqual(['gleiche Telefonnummer']);
    expect((await call('MH', 'POST', '/addresses/duplicates/ignore', { ids: [other, recipient] })).statusCode).toBe(200);
    groups = (await call('MH', 'GET', '/addresses/duplicates')).json() as Group[];
    expect(groups.some((x) => x.addresses.some((a) => a.id === other))).toBe(false);
  });

  it('Zusammenführen: Verweise (auch gesperrte Rechnung) wandern zur Hauptadresse, Belegempfänger bleibt, Dublette entfällt', async () => {
    expect((await call('JN', 'POST', `/addresses/${master}/merge`, { duplicateIds: [recipient] })).statusCode).toBe(403);
    const r = await call('MH', 'POST', `/addresses/${master}/merge`, { duplicateIds: [recipient] });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().moved).toMatchObject({ invoices: 1 });
    const all = await addresses();
    expect(all.some((a) => a.id === recipient)).toBe(false);
    const m = all.find((a) => a.id === master)!;
    // Rollen vereinigt, leere Felder ergänzt
    expect(m.roles).toEqual(['client', 'participant']);
    expect(m.phone).toBe('+49 30 555123');
    const roles = (await call('MH', 'GET', `/projects/${projectId}/address-roles`)).json().roles as { role: string; addressId: string }[];
    expect(roles.find((x) => x.role === 'invoice_recipient')!.addressId).toBe(master);
    const d = (await call('MH', 'GET', `/invoices/${invoiceId}`)).json() as { client: { id: string; name: string }; recipientFrozen: boolean };
    // der freigegebene Beleg zeigt den Empfänger zum Zeitpunkt der Freigabe
    expect(d.client).toMatchObject({ id: master, name: 'Bauamt Teststadt GmbH' });
    // außerhalb der Zusammenführung bleibt der Verweis gesperrter Rechnungen unveränderlich
    expect((await call('MH', 'PUT', `/invoices/${invoiceId}`, { recipientAddressId: sommer })).statusCode).toBeGreaterThanOrEqual(400);
  });

  it('CSV-Import: Vorschau mit Fehlern und Dubletten, Import ohne übersprungene Zeilen', async () => {
    const csv = ['Firma;Straße;PLZ;Ort;Rollen;Zahlungsziel', 'Neu Import GmbH;Weg 1;04109;Leipzig;Auftraggeber;30', 'Bauamt Teststadt;;;Teststadt;;', 'Kaputt AG;;;;Lieferant;', 'Neu Import;;04109;Leipzig;;'].join('\n');
    const prev = await call('MH', 'POST', '/addresses/import', { csv, defaultRoles: ['participant'] });
    expect(prev.statusCode, prev.body).toBe(200);
    const p = prev.json() as { rows: { line: number; duplicates: { id: string }[]; duplicateOfLine: number | null; address: { roles: string[] } }[]; errors: { line: number; message: string }[] };
    expect(p.errors).toEqual([{ line: 4, message: 'Rolle „Lieferant“ unbekannt' }]);
    expect(p.rows.map((r) => r.line)).toEqual([2, 3, 5]);
    expect(p.rows[0]!.address.roles).toEqual(['client']);
    expect(p.rows[1]!.duplicates.map((d) => d.id)).toEqual([master]);
    expect(p.rows[2]!.duplicateOfLine).toBe(2);
    // mit Fehlern kein Import
    expect((await call('MH', 'POST', '/addresses/import', { csv, commit: true })).statusCode).toBe(400);
    const fixed = csv.replace('Kaputt AG;;;;Lieferant;', 'Kaputt AG;;;;Nachunternehmer;');
    expect((await call('JN', 'POST', '/addresses/import', { csv: fixed, commit: true })).statusCode).toBe(403);
    const before = (await addresses()).length;
    const done = await call('MH', 'POST', '/addresses/import', { csv: fixed, commit: true, skipLines: [3, 5] });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json().imported).toBe(2);
    const after = await addresses();
    expect(after.length).toBe(before + 2);
    expect(after.find((a) => a.name === 'Kaputt AG')!.roles).toEqual(['subcontractor']);
  });
});
