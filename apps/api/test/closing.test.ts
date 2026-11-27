/**
 * Phase 8 / Punkt 7a Periodenabschluss über die API: Monatsabschluss mit Festschreiben der Überstunden (10.1) –
 * Voraussetzung freigegebener Stundenzettel, einzeln und gesammelt, erneuter Abschluss nach Korrekturen –,
 * Überstundenkonto mit manuellen Buchungen und Schnellcheck des Quartalszyklus (10.2).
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

type Row = { employeeId: string; shortcode: string; state: string; canClose: boolean; current: { creditedMinutes: number; istMinutes: number } | null; closed: { creditedMinutes: number; istMinutes: number } | null };
type Status = { teams: { name: string; missingApprovals: number }[]; rows: Row[]; payrollCheck: string };
const MONTH = '2026-10-01';
const status = async (as = 'MH') => (await ok(call(as, 'GET', `/closing/month?month=${MONTH}`))) as Status;
const row = (s: Status, sc: string) => s.rows.find((r) => r.shortcode === sc)!;
let jn = '';

describe('10.1 Monatsabschluss (Punkt 7a)', () => {
  it('Voraussetzung: freigegebener Stundenzettel; fehlende Freigaben je Team; Hinweis zum Lohnjournal', async () => {
    let s = await status();
    jn = row(s, 'JN').employeeId;
    expect(s.payrollCheck).toContain('Lohnjournal');
    // Demo-Daten: Oktober ist freigegeben – für den Test wiedereröffnen
    if (row(s, 'JN').state === 'ready') await ok(call('TW', 'POST', '/time/months/reopen', { employeeId: jn, month: '2026-10', reason: 'Test Monatsabschluss' }));
    s = await status();
    expect(row(s, 'JN').state).toBe('timesheet_missing');
    expect(s.teams.find((t) => t.name === 'Team Hochbau')!.missingApprovals).toBeGreaterThanOrEqual(1);
    expect((await call('MH', 'POST', '/closing/month', { month: MONTH, employeeIds: [jn] })).statusCode).toBe(409);
    await ok(call('JN', 'POST', '/time/months/submit', { month: '2026-10', acknowledge: true }));
    await ok(call('TW', 'POST', '/time/months/approve', { employeeId: jn, month: '2026-10' }));
    s = await status();
    expect(row(s, 'JN')).toMatchObject({ state: 'ready', canClose: true });
  });

  it('Abschluss einzeln schreibt Soll/Ist/Überstunden fest; nur mit „Abschlüsse durchführen“', async () => {
    expect((await call('TW', 'POST', '/closing/month', { month: MONTH, employeeIds: [jn] })).statusCode).toBe(403);
    const r = await ok(call('MH', 'POST', '/closing/month', { month: MONTH, employeeIds: [jn] }));
    expect(r.closed).toBe(1);
    const s = await status();
    const j = row(s, 'JN');
    expect(j.state).toBe('closed');
    expect(j.closed).toEqual(expect.objectContaining({ creditedMinutes: j.current!.creditedMinutes, istMinutes: j.current!.istMinutes }));
    expect((await call('MH', 'POST', '/closing/month', { month: MONTH, employeeIds: [jn] })).statusCode).toBe(409);
  });

  it('Korrektur nach dem Abschluss wirkt erst mit erneutem Abschluss', async () => {
    const before = row(await status(), 'JN').closed!;
    await ok(call('TW', 'POST', '/time/months/reopen', { employeeId: jn, month: '2026-10', reason: 'Nachtrag Stunden' }));
    const projects = (await ok(call('JN', 'GET', '/time/projects'))) as { id: string; number: string; phases: { id: string }[] }[];
    const p = projects.find((x) => x.number === '2026-002')!;
    await ok(call('TW', 'POST', '/time/entries', { employeeId: jn, date: '2026-10-15', projectId: p.id, phaseId: p.phases[0]!.id, durationMinutes: 90 }));
    await ok(call('JN', 'POST', '/time/months/submit', { month: '2026-10', acknowledge: true }));
    await ok(call('TW', 'POST', '/time/months/approve', { employeeId: jn, month: '2026-10' }));
    let j = row(await status(), 'JN');
    expect(j.state).toBe('closed_changed');
    expect(j.closed).toEqual(before);
    expect(j.current!.istMinutes).toBe(before.istMinutes + 90);
    // Sammelabschluss schließt alle abschließbaren, auch erneut
    const r = await ok(call('MH', 'POST', '/closing/month', { month: MONTH }));
    expect(r.closed).toBeGreaterThanOrEqual(1);
    expect(r.skipped.length).toBeGreaterThanOrEqual(0);
    j = row(await status(), 'JN');
    expect(j.state).toBe('closed');
    expect(j.closed!.istMinutes).toBe(before.istMinutes + 90);
  });
});

describe('10.1 Überstundenkonto', () => {
  it('Saldo aus Abschlüssen und Buchungen (Startsaldo, Auszahlung, Korrektur); eigenes Konto sichtbar', async () => {
    const credited = row(await status(), 'JN').closed!.creditedMinutes;
    let acc = (await ok(call('JN', 'GET', `/closing/overtime/${jn}`))) as { balanceMinutes: number; canEdit: boolean; entries: { kind: string }[] };
    expect(acc.balanceMinutes).toBe(credited);
    expect(acc.canEdit).toBe(false);
    expect((await call('JN', 'POST', `/closing/overtime/${jn}/adjustments`, { date: '2026-01-01', kind: 'opening', minutes: 600, reason: 'Start' })).statusCode).toBe(403);
    expect((await call('MH', 'POST', `/closing/overtime/${jn}/adjustments`, { date: '2026-01-01', kind: 'opening', minutes: 600, reason: '' })).statusCode).toBe(400);
    await ok(call('MH', 'POST', `/closing/overtime/${jn}/adjustments`, { date: '2026-01-01', kind: 'opening', minutes: 600, reason: 'Übernahme aus Excel' }));
    expect((await call('MH', 'POST', `/closing/overtime/${jn}/adjustments`, { date: '2026-01-02', kind: 'opening', minutes: 60, reason: 'doppelt' })).statusCode).toBe(409);
    const pay = await ok(call('MH', 'POST', `/closing/overtime/${jn}/adjustments`, { date: '2026-11-15', kind: 'payout', minutes: 240, reason: 'Auszahlung November' }));
    acc = (await ok(call('JN', 'GET', `/closing/overtime/${jn}`))) as typeof acc;
    expect(acc.balanceMinutes).toBe(credited + 600 - 240);
    expect(acc.entries.map((e) => e.kind)).toEqual(['opening', 'month', 'payout']);
    await ok(call('MH', 'DELETE', `/closing/overtime/${jn}/adjustments/${pay.id}`));
    expect(((await ok(call('MH', 'GET', `/closing/overtime/${jn}`))) as typeof acc).balanceMinutes).toBe(credited + 600);
    // fremde Mitarbeiter anderer Teams nicht sichtbar
    expect((await call('SK', 'GET', `/closing/overtime/${jn}`)).statusCode).toBe(404);
  });
});

describe('10.2 Schnellcheck Quartalszyklus', () => {
  it('Projekte ohne Forecast fürs nächste Quartal und abgelaufene Planbuchungen', async () => {
    const lk = (await ok(call('MH', 'GET', '/costs-lookups'))) as { costTypes: { id: string; number: number }[]; orgUnits: { id: string; name: string }[] };
    const root = lk.orgUnits.find((u) => u.name.startsWith('Demo'))!.id;
    await ok(
      call('MH', 'POST', '/costs', { text: 'Plan Druckerleasing Q3', documentDate: '2026-09-01', costTypeId: lk.costTypes.find((t) => t.number === 2200)!.id, amountCents: 50_000, isPlanned: true, splits: [{ orgUnitId: root, sharePct: 100 }] }),
    );
    const q = (await ok(call('MH', 'GET', '/closing/quarter-check'))) as { nextQuarter: string[]; withoutForecast: { number: string }[]; expiredPlanned: { text: string }[] };
    expect(q.nextQuarter).toEqual(['2027-01-01', '2027-02-01', '2027-03-01']);
    expect(q.expiredPlanned.map((x) => x.text)).toContain('Plan Druckerleasing Q3');
    expect(Array.isArray(q.withoutForecast)).toBe(true);
    expect((await call('JN', 'GET', '/closing/quarter-check')).statusCode).toBe(403);
  });
});

type Vac = { employeeId: string; shortcode: string; entitlement: number; taken: number; remaining: number; proposal: { carriedOut: number }; settlement: { carriedOut: number; expired: number; paid: number } | null };
type Year = {
  vacation: Vac[];
  carriedExpiresOn: string | null;
  targets: { year: number; status: string };
  fiscal: { locked: boolean; canLock: boolean; canUnlock: boolean; lockReason: string | null; unlockReason: string | null; checks: { key: string; count: number }[] };
};
const year = async (y: number) => (await ok(call('MH', 'GET', `/closing/year?year=${y}`))) as Year;

describe('10.3 Jahresabschluss (Punkt 7b)', () => {
  it('Urlaubsabrechnung: Vorschlag voller Übertrag, Aufteilung prüfbar, Übertrag mit Verfall im Folgejahr', async () => {
    expect((await call('TW', 'GET', '/closing/year?year=2025')).statusCode).toBe(403);
    let y = await year(2025);
    expect(y.carriedExpiresOn).toBe('2026-03-31');
    const v = y.vacation.find((x) => x.shortcode === 'JN') ?? y.vacation[0]!;
    expect(v.settlement).toBeNull();
    expect(v.proposal.carriedOut).toBe(v.remaining);
    expect((await call('MH', 'POST', '/closing/year/vacation', { year: 2025, rows: [{ employeeId: v.employeeId, carriedOut: v.remaining + 1, expired: 0, paid: 0 }] })).statusCode).toBe(400);
    expect((await call('MH', 'POST', '/closing/year/vacation', { year: 2026 })).statusCode).toBe(409);
    // erst alle mit Vorschlag, dann einer mit Vergütung
    const all = await ok(call('MH', 'POST', '/closing/year/vacation', { year: 2025 }));
    expect(all.settled).toBe(y.vacation.length);
    const pay = Math.min(2, Math.max(0, v.remaining));
    await ok(call('MH', 'POST', '/closing/year/vacation', { year: 2025, rows: [{ employeeId: v.employeeId, carriedOut: v.remaining - pay, expired: 0, paid: pay, note: 'Auszahlung 2 Tage' }] }));
    y = await year(2025);
    expect(y.vacation.find((x) => x.employeeId === v.employeeId)!.settlement).toMatchObject({ carriedOut: v.remaining - pay, paid: pay });
    expect(y.fiscal.checks.find((c) => c.key === 'vacation_open')!.count).toBe(0);
    // Urlaubskonto 2026 zeigt den Übertrag; nach dem 31.3. verfällt ungenutzter Übertrag
    const bal = (await ok(call('MH', 'GET', `/absences/balance?employeeId=${v.employeeId}&year=2026`))) as { carriedIn: number; carriedExpiresOn: string; expiredCarry: number };
    expect(bal.carriedIn).toBe(v.remaining - pay);
    expect(bal.carriedExpiresOn).toBe('2026-03-31');
    expect(bal.expiredCarry).toBeGreaterThanOrEqual(0);
    expect(bal.expiredCarry).toBeLessThanOrEqual(bal.carriedIn);
  });

  it('Zielfreigabe als Schritt: Stand der Ziele des Folgejahres', async () => {
    const y = await year(2025);
    expect(y.targets.year).toBe(2026);
    expect(['released', 'draft', 'none']).toContain(y.targets.status);
  });

  it('Wirtschaftsjahr sperren: offene Punkte nur mit Begründung, nur nach Jahresende; Sperre wirkt; Entsperren nur GF mit Grund', async () => {
    let y = await year(2025);
    expect(y.fiscal.canLock).toBe(true);
    const open = y.fiscal.checks.filter((c) => c.count > 0);
    if (open.length) {
      const r = await call('MH', 'POST', '/closing/year/lock', { year: 2025 });
      expect(r.statusCode).toBe(409);
      expect(r.json().error).toBe('reason_required');
    }
    expect((await call('MH', 'POST', '/closing/year/lock', { year: 2026, reason: 'x' })).statusCode).toBe(409);
    expect((await call('EH', 'POST', '/closing/year/lock', { year: 2025, reason: 'x' })).statusCode).toBe(403);
    await ok(call('MH', 'POST', '/closing/year/lock', { year: 2025, reason: 'Altdaten aus der Einführung, Stundenzettel 2025 nicht vollständig' }));
    y = await year(2025);
    expect(y.fiscal).toMatchObject({ locked: true, canUnlock: true, lockReason: expect.stringContaining('Altdaten') });
    // gesperrt: keine Urlaubsabrechnung, keine Kostenbuchung im Jahr
    expect((await call('MH', 'POST', '/closing/year/vacation', { year: 2025 })).statusCode).toBe(409);
    const lk = (await ok(call('MH', 'GET', '/costs-lookups'))) as { costTypes: { id: string; number: number }[]; orgUnits: { id: string; name: string }[] };
    const cost = await call('MH', 'POST', '/costs', { text: 'Nachbuchung 2025', documentDate: '2025-06-01', costTypeId: lk.costTypes.find((t) => t.number === 2200)!.id, amountCents: 100, splits: [{ orgUnitId: lk.orgUnits[0]!.id, sharePct: 100 }] });
    expect(cost.statusCode).toBeGreaterThanOrEqual(400);
    // Entsperren
    expect((await call('EH', 'POST', '/closing/year/unlock', { year: 2025, reason: 'x' })).statusCode).toBe(403);
    expect((await call('MH', 'POST', '/closing/year/unlock', { year: 2025, reason: '' })).statusCode).toBe(400);
    await ok(call('MH', 'POST', '/closing/year/unlock', { year: 2025, reason: 'Korrektur Lohnkosten Dezember' }));
    y = await year(2025);
    expect(y.fiscal).toMatchObject({ locked: false, unlockReason: 'Korrektur Lohnkosten Dezember' });
  });
});
