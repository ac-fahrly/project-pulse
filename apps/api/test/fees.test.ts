/**
 * Phase 8 / Punkt 2 über die API: Honorarmodul (4.2) mit HOAI-2021-Tafeln, Kostenermittlung (4.2.2), Honorarzuordnung
 * „keine“/„automatisch“ (5.1.2) – nach der Beauftragung als Nachtrag –, Angebotsbeleg, Sicherheitseinbehalt in der
 * Rechnung, Meldung „Leistungsstand fehlt“.
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, type DbHandle } from '@pulse/db';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { randomUUID } from 'node:crypto';
import { addDays } from '@pulse/domain';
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
  for (const sc of ['MH', 'TW', 'JN', 'EH']) {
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
type Svc = { id: string; basis: { value: string; rule: string; steps: string[] }; zone: number; table: { feeCents: number | null; source: string }; phases: { lp: number; agreedCents: number; deliveredCents: number }[] };
type Fees = {
  project: { commissioned: boolean };
  canEdit: boolean;
  calculations: { id: string; mappingMode: string; mappingPending: boolean; rows: { id: string; kind: string }[]; result: { netCents: number; agreedNetCents: number; deliveredNetCents: number; grossCents: number; services: Svc[]; lines: { key: string; agreedCents: number }[]; hints: { code: string }[] } }[];
  phases: { id: string; code: string | null; agreedFeeCents: number; feeSource: string }[];
  sources: { id: string; stage: string }[];
};
const fees = async (number: string, as = 'MH') => (await call(as, 'GET', `/projects/${await projectId(number)}/fees`)).json() as Fees;
const uuid = () => randomUUID();
/** Leistungsbild Gebäude im neuen Format (Stufe 2a) */
const gebaeude = (over: Record<string, unknown> = {}) => ({ id: uuid(), kind: 'hoai', profileKey: 'gebaeude', label: 'Wohnanlage', basisMode: 'manual', basis: '600000', zone: 3, ratePct: '0', textForm: true, ...over });

describe('4.2.1 Zentrale Vorlage HOAI 2021', () => {
  it('alle Leistungsbilder der Teile 2–4 und der Anlage 1', async () => {
    const all = (await call('TW', 'GET', '/hoai/profiles')).json() as { key: string; zones: string[]; unit: string; ruleSet: string | null }[];
    const p = all.filter((x) => x.ruleSet === 'HOAI 2021');
    expect(p).toHaveLength(21);
    expect(p.find((x) => x.key === 'gebaeude')).toMatchObject({ zones: ['I', 'II', 'III', 'IV', 'V'], unit: 'eur' });
    expect(p.find((x) => x.key === 'bplan')).toMatchObject({ zones: ['I', 'II', 'III'], unit: 'ha' });
    expect(p.find((x) => x.key === 'vermessung_planung')!.unit).toBe('ve');
  });
});

describe('4.2 Honorarberechnung im Projekt', () => {
  it('Demo-Angebot: anrechenbare Kosten aus der Kostenquelle (§ 33), Zone per Punkte, Ergebnis, Zuordnung noch offen', async () => {
    const f = await fees('2026-003');
    expect(f.canEdit).toBe(true);
    const c = f.calculations[0]!;
    expect(c).toMatchObject({ mappingMode: 'auto', mappingPending: true });
    const geb = c.result.services[0]!;
    // KG 300 180.000 €, KG 400 60.000 € → 180.000 + 45.000 + 7.500 (§ 33 Abs. 2)
    expect(geb.basis).toMatchObject({ value: '232500', rule: 'GEB_33' });
    expect(geb.zone).toBe(3);
    expect(geb.table).toMatchObject({ source: 'hoai' });
    expect(c.result.agreedNetCents).toBe(c.result.lines.reduce((s, l) => s + l.agreedCents, 0));
    expect(c.result.hints.map((h) => h.code)).toContain('KEINE_KOSTENBERECHNUNG');
  });

  it('Rechte: Teamleiter sieht, ändert nicht; ohne „Honorare sehen“ kein Zugriff', async () => {
    expect((await fees('2026-003', 'TW')).canEdit).toBe(false);
    expect((await call('EH', 'GET', `/projects/${await projectId('2026-003')}/fees`)).statusCode).toBe(403);
    const calc = (await fees('2026-003')).calculations[0]!.id;
    expect((await call('TW', 'PUT', `/fee-calculations/${calc}/content`, { services: [], items: [] })).statusCode).toBe(403);
  });

  /** eigenes Projekt je Test, damit die Demo-Projekte für andere Testdateien unverändert bleiben */
  const newProject = async (name: string) => {
    const lk = (await call('MH', 'GET', '/projects-lookups')).json() as { nextNumber: string; employees: { id: string; shortcode: string }[] };
    const res = await call('MH', 'POST', '/projects', { number: lk.nextNumber, name, managerEmployeeId: lk.employees.find((e) => e.shortcode === 'JN')!.id, managerFrom: '2026-01-01' });
    expect(res.statusCode).toBe(200);
    return res.json().id as string;
  };
  const autoCalc = async (id: string, extra: Record<string, unknown> = {}) => {
    const calc = (await call('MH', 'POST', `/projects/${id}/fees`, { name: 'Hauptauftrag', mappingMode: 'auto', ...extra })).json().id as string;
    const put = await call('MH', 'PUT', `/fee-calculations/${calc}/content`, { services: [gebaeude({ basisMode: 'costs' })], items: [] });
    expect(put.statusCode).toBe(200);
    return calc;
  };
  const feesOf = async (id: string) => (await call('MH', 'GET', `/projects/${id}/fees`)).json() as Fees;

  it('5.1.2 automatisch vor der Beauftragung: Leistungsphasen angelegt, Honorar an den Phasen gesperrt', async () => {
    const id = await newProject('Honorar automatisch');
    await autoCalc(id);
    expect((await feesOf(id)).calculations[0]!.mappingPending).toBe(true);
    expect((await call('MH', 'POST', `/projects/${id}/fees/apply`, {})).statusCode).toBe(200);
    const f = await feesOf(id);
    expect(f.calculations[0]!.mappingPending).toBe(false);
    expect(f.phases.map((p) => p.code)).toEqual(['LP1', 'LP2', 'LP3', 'LP4', 'LP5', 'LP6', 'LP7', 'LP8', 'LP9']);
    expect(f.phases.every((p) => p.feeSource === 'fee_calc')).toBe(true);
    expect(f.phases.reduce((s, p) => s + p.agreedFeeCents, 0)).toBe(f.calculations[0]!.result.netCents);
    const lp3 = f.phases.find((p) => p.code === 'LP3')!;
    expect((await call('MH', 'PATCH', `/projects/${id}/phases/${lp3.id}`, { agreedFeeCents: 1 })).statusCode).toBe(409);
  });

  it('4.2.2 Kostenquellen: Kostenberechnung vor Kostenschätzung (§ 6); Anrechenbarkeit je KG; Teilleistungen als Leistungsstand', async () => {
    const id = await newProject('Honorar Kostenermittlung');
    const calc = await autoCalc(id);
    // ohne Kostenquelle: vereinbarter Bezugswert
    expect((await feesOf(id)).calculations[0]!.result.services[0]!.basis.value).toBe('600000');
    await call('MH', 'PUT', `/projects/${id}/cost-estimates/estimate`, { date: today, lines: [{ code: '300', amountCents: 18_000_000 }, { code: '400', amountCents: 6_000_000 }] });
    expect((await feesOf(id)).calculations[0]!.result.services[0]!.basis.value).toBe('232500');
    // Untergruppen und Doppelzählung
    expect((await call('MH', 'PUT', `/projects/${id}/cost-estimates/calculation`, { date: today, lines: [{ code: '330', amountCents: 1 }, { code: '331', amountCents: 1 }] })).statusCode).toBe(400);
    const put = await call('MH', 'PUT', `/projects/${id}/cost-estimates/calculation`, { date: today, lines: [{ code: '331', amountCents: 20_000_000 }, { code: '331.1', label: 'Tragende Wände Bestand', amountCents: 0, mvbCents: 1_000_000 }, { code: '400', amountCents: 5_000_000 }] });
    expect(put.statusCode).toBe(200);
    let f = await feesOf(id);
    // 200.000 + 50.000 (unter 25 %) + mvB 10.000
    expect(f.calculations[0]!.result.services[0]!.basis.value).toBe('260000');
    // Anrechenbarkeit KG 400 zu 50 % und LPH 3 nur mit Teilleistungen a und b
    const svc = gebaeude({ basisMode: 'costs', costOptions: { chargeability: { '400': 50 } }, phases: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((lp) => ({ lp, pct: String([2, 7, 15, 3, 25, 10, 4, 32, 2][lp - 1]), teilleistungen: lp === 3 ? ['a', 'b'] : null })) });
    expect((await call('MH', 'PUT', `/fee-calculations/${calc}/content`, { services: [svc], items: [] })).statusCode).toBe(200);
    f = await feesOf(id);
    expect(f.calculations[0]!.result.services[0]!.basis.value).toBe('235000');
    expect((await call('MH', 'POST', `/projects/${id}/fees/apply`, {})).statusCode).toBe(200);
    // 5.5 Fortschritt je Teilleistung → Phasenfortschritt gewichtet → „erbracht“ im Honorarmodul
    f = await feesOf(id);
    const lp3 = f.phases.find((p) => p.code === 'LP3')!;
    const struct = (await call('MH', 'GET', `/projects/${id}/progress-structure`)).json() as { phases: { phaseId: string; items: { k: string; weight: number }[] }[] };
    const s3 = struct.phases.find((p) => p.phaseId === lp3.id)!;
    expect(s3.items.map((i) => i.k)).toEqual(['a', 'b']);
    expect((await call('MH', 'POST', `/projects/${id}/progress`, { date: today, entries: [{ phaseId: lp3.id, pct: '0', items: { a: 100 } }] })).statusCode).toBe(200);
    f = await feesOf(id);
    const ph3 = f.calculations[0]!.result.services[0]!.phases.find((p) => p.lp === 3)!;
    const wa = s3.items[0]!.weight;
    const wb = s3.items[1]!.weight;
    expect(ph3.deliveredCents).toBe(Math.round(ph3.agreedCents * (wa / (wa + wb))));
    expect(f.calculations[0]!.result.deliveredNetCents).toBeGreaterThan(0);
  });

  it('Spec-Update 4.3/7.1: Nachtrag als eigener Ansatz mit eigener Rechnungsfolge, Einbehalt mit Auflösung, Empfänger-Snapshot, Nummernmuster', async () => {
    const id = await newProject('Honorar Nachtrag');
    const sommer = ((await call('MH', 'GET', '/addresses')).json() as { id: string; name: string }[]).find((a) => a.name === 'Familie Sommer')!.id;
    expect((await call('MH', 'PATCH', `/projects/${id}`, { clientAddressId: sommer })).statusCode).toBe(200);
    // Hauptvertrag mit 10 % Einbehalt (kumuliert), vor der Beauftragung an die Phasen übernommen
    const main = await autoCalc(id, { retentionMode: 'cumulative', retentionPct: '10' });
    expect((await call('MH', 'POST', `/projects/${id}/fees/apply`, {})).statusCode).toBe(200);
    expect((await call('MH', 'POST', `/projects/${id}/status`, { status: 'commissioned', effectiveDate: '2026-11-02' })).statusCode).toBe(200);
    // danach ändert sich der Hauptvertrag nicht mehr – Änderungen als Nachtrag
    await call('MH', 'PUT', `/fee-calculations/${main}/content`, { services: [gebaeude({ basis: '700000' })], items: [] });
    const apply = await call('MH', 'POST', `/projects/${id}/fees/apply`, {});
    expect(apply.statusCode).toBe(409);
    expect(apply.json().error).toBe('addendum_required');

    // Nachtrag N01: Entwurf → beauftragt; erst dann Phasen und Auftragseingang
    const nId = (await call('MH', 'POST', `/projects/${id}/fees`, { kind: 'addendum', basis: 'free', reason: 'extension', retentionMode: 'cumulative', retentionPct: '10' })).json().id;
    expect((await call('MH', 'PUT', `/fee-calculations/${nId}/content`, { services: [], items: [{ id: uuid(), kind: 'flat', label: 'Tiefgarage', calc: 'flat', amountCents: 1_000_000 }] })).statusCode).toBe(200);
    let f = await feesOf(id);
    expect(f.phases.some((p) => p.code?.startsWith('N01'))).toBe(false);
    expect((await call('MH', 'POST', `/fee-calculations/${nId}/status`, { status: 'sent' })).statusCode).toBe(200);
    expect((await call('MH', 'POST', `/fee-calculations/${nId}/status`, { status: 'commissioned', date: today })).statusCode).toBe(200);
    f = await feesOf(id);
    const n01 = f.phases.find((p) => p.code === 'N01')!;
    expect(n01.agreedFeeCents).toBe(1_000_000);
    const detail = (await call('MH', 'GET', `/projects/${id}`)).json() as { number: string; addenda: { number: string }[]; orderIntakes: { kind: string; amountCents: number; date: string; addendumNumber: string | null }[] };
    expect(detail.addenda[0]!.number).toBe(`${detail.number}-N01`);
    expect(detail.orderIntakes.find((o) => o.kind === 'addendum')).toMatchObject({ amountCents: 1_000_000, date: today, addendumNumber: `${detail.number}-N01` });

    // Nummernmuster mit Monat, Fälligkeit nach Zahlungsziel des Auftraggebers
    expect((await call('MH', 'PUT', '/settings/billing', { invoiceNumberPattern: 'RE-{XX}' })).statusCode).toBe(400);
    expect((await call('MH', 'PUT', '/settings/billing', { invoiceNumberPattern: 'AR-{JJ}{MM}-{NNN}' })).statusCode).toBe(200);
    try {
      // Hauptvertrag: Abschlag auf LP 2 (50 %), nur Phasen des Hauptvertrags
      const lp2 = f.phases.find((p) => p.code === 'LP2')!;
      expect((await call('MH', 'POST', `/projects/${id}/progress`, { date: today, entries: [{ phaseId: lp2.id, pct: '50' }, { phaseId: n01.id, pct: '100' }] })).statusCode).toBe(200);
      const inv = (await call('JN', 'POST', '/invoices', { projectId: id, kind: 'progress' })).json().id;
      let d = (await call('JN', 'GET', `/invoices/${inv}`)).json();
      expect(d.contract.label).toBe('Hauptvertrag');
      expect(d.lines.every((l: { description: string }) => !l.description.startsWith('N01'))).toBe(true);
      expect(d.retentionCents).toBe(Math.round(d.grossCents * 0.1));
      expect(d.payableCents).toBe(d.grossCents - d.retentionCents);
      expect((await call('JN', 'POST', `/invoices/${inv}/submit`)).statusCode).toBe(200);
      expect((await call('MH', 'POST', `/invoices/${inv}/approve`)).statusCode).toBe(200);
      d = (await call('JN', 'GET', `/invoices/${inv}`)).json();
      expect(d.number).toMatch(new RegExp(`^AR-${today.slice(2, 4)}${today.slice(5, 7)}-\\d{3}$`));
      expect(d.dueDate).toBe(addDays(today, 14));
      expect(d.recipientFrozen).toBe(true);
      // 7.5 spätere Adressänderung ändert den Beleg nicht
      const addr = (await call('MH', 'GET', `/addresses/${sommer}`)).json();
      expect((await call('MH', 'PATCH', `/addresses/${sommer}`, { name: 'Familie Sommer-Neu' })).statusCode).toBe(200);
      expect((await call('JN', 'GET', `/invoices/${inv}`)).json().client.name).toBe(addr.name);
      await call('MH', 'PATCH', `/addresses/${sommer}`, { name: addr.name });
      const open = (await call('MH', 'GET', '/open-items')).json().items.find((i: { id: string }) => i.id === inv);
      expect(open.openCents).toBe(d.payableCents);

      // Schlussrechnung des Hauptvertrags löst den offenen Einbehalt auf
      const fin = (await call('JN', 'POST', '/invoices', { projectId: id, kind: 'final' })).json().id;
      expect((await call('JN', 'GET', `/invoices/${fin}`)).json().retentionCents).toBe(-d.retentionCents);
      expect((await call('JN', 'DELETE', `/invoices/${fin}`)).statusCode).toBe(200);

      // Nachtrag: eigene Folge, nur N01-Phasen, eigener Einbehalt
      const ni = (await call('JN', 'POST', '/invoices', { projectId: id, kind: 'progress', addendumId: nId })).json().id;
      const nd = (await call('JN', 'GET', `/invoices/${ni}`)).json();
      expect(nd.contract.label).toBe(`Nachtrag ${detail.number}-N01`);
      expect(nd.netCents).toBe(1_000_000);
      expect(nd.retentionCents).toBe(119_000);
      expect((await call('JN', 'DELETE', `/invoices/${ni}`)).statusCode).toBe(200);
    } finally {
      await call('MH', 'PUT', '/settings/billing', { invoiceNumberPattern: 'RE-{JJJJ}-{NNNN}' });
    }
  });

  it('Angebotsbeleg je Ansatz mit Rechenweg; Angebotssumme in der Angebotsverfolgung', async () => {
    const f = await fees('2026-003');
    const offer = (await call('MH', 'GET', `/fee-calculations/${f.calculations[0]!.id}/offer`)).json();
    expect(offer.services[0]).toMatchObject({ section: '§ 34', zoneLabel: 'III', basis: { rule: 'GEB_33' } });
    expect(offer.services[0].basis.steps.length).toBeGreaterThan(0);
    expect(offer.result.agreedNetCents).toBe(f.calculations[0]!.result.agreedNetCents);
    const offers = (await call('MH', 'GET', '/offers')).json().offers as { number: string; amountCents: number }[];
    expect(offers.find((o) => o.number === '2026-003')!.amountCents).toBe(f.calculations[0]!.result.agreedNetCents);
  });
;
});

describe('Leistungsstand monatlich: Meldung an den Projektleiter', () => {
  it('fehlt der Leistungsstand für den Vormonat nach dem 5., meldet das Programm', async () => {
    if (Number(today.slice(8, 10)) <= 5) return;
    const rows = (await call('MH', 'GET', '/controlling/projects')).json().rows as { number: string; status: string; warnings: { kind: string; detail: string }[] }[];
    // Demo: mehrere laufende Projekte ohne Leistungsstand seit Anfang des Vormonats (2026-004 ruht ggf. nach anderen Tests – dann keine Meldung)
    const w = rows.flatMap((r) => r.warnings).filter((x) => x.kind === 'performance_missing');
    expect(w.length).toBeGreaterThan(0);
    expect(w[0]!.detail).toMatch(/Leistungsstand für \d{2}\/\d{4} fehlt/);
  });
});
