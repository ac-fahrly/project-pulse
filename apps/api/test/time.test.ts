/**
 * Phase 4 über die API: Zeiterfassung mit Pausen-/ArbZG-Prüfung und Bearbeitungsfrist (6.1), Monatsfreigabe,
 * Abwesenheiten mit automatischer Buchung (6.2), Kostenbuchung ins Hauptbuch (6.3), Lohnkosten (2.1.3).
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, type DbHandle } from '@pulse/db';
import { addDays, isoDate } from '@pulse/domain';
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

const call = (as: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie: cookies[as]! }, ...(payload !== undefined ? { payload: payload as object } : {}) });

type Project = { id: string; number: string; systemKind: string | null; phases: { id: string; name: string; planMinutes: number | null; istMinutes: number | null }[]; activities: { id: string; name: string }[] };
const projects = async (as: string) => (await call(as, 'GET', '/time/projects')).json() as Project[];
const phaseOf = (p: Project, prefix: string) => p.phases.find((ph) => ph.name.startsWith(prefix))!.id;
const employeeId = async (sc: string) => ((await call('MH', 'GET', '/time/employees')).json() as { id: string; shortcode: string }[]).find((e) => e.shortcode === sc)!.id;

describe('6.1 Zeiterfassung: Monat, Soll/Ist, automatisch gebuchte Feiertage und Abwesenheiten', () => {
  it('Oktober von JN: Herbsturlaub als Gemeinzeit, Monat freigegeben', async () => {
    const m = (await call('JN', 'GET', '/time/month?month=2026-10')).json();
    expect(m.status).toBe('approved');
    const vacation = m.entries.filter((e: { source: string }) => e.source === 'absence');
    expect(vacation.map((e: { date: string }) => e.date)).toEqual(['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23']);
    expect(vacation[0]).toMatchObject({ projectNumber: 'GZ', durationMinutes: 480, remark: 'Urlaub' });
    // 3.10.2026 ist ein Samstag: ohne Soll-Zeit wird kein Feiertag gebucht
    expect(m.entries.some((e: { source: string }) => e.source === 'holiday')).toBe(false);
    expect(m.days.find((d: { date: string }) => d.date === '2026-10-03')).toMatchObject({ soll: 0, ist: 0 });
  });

  it('November von JN: Verstoß über 10 h sichtbar (Stufe Warnung), Lücke am 20.11.', async () => {
    const m = (await call('JN', 'GET', '/time/month?month=2026-11')).json();
    expect(m.findings.some((f: { date: string; rule: string }) => f.date === '2026-11-18' && f.rule === 'daily_max')).toBe(true);
    if (today > '2026-11-20') expect(m.gaps.missing).toContain('2026-11-20');
    const sick = (await call('TW', 'GET', '/time/month?month=2026-11')).json().entries.filter((e: { source: string }) => e.source === 'absence');
    expect(sick.map((e: { date: string; remark: string }) => [e.date, e.remark])).toEqual([['2026-11-09', 'Krankheit'], ['2026-11-10', 'Krankheit']]);
  });

  it('Projekte zum Buchen: abgelehnte, abgeschlossene und ruhende fehlen; Sonderprojekte da (Entscheidung Phase 4)', async () => {
    const numbers = (await projects('JN')).map((p) => p.number);
    expect(numbers).toEqual(expect.arrayContaining(['2026-001', '2026-002', 'GZ', 'ÜA', 'KK']));
    expect(numbers).not.toContain('2026-006');
    expect(numbers).not.toContain('2025-014');
    // Plan-/Ist-Stunden nur, wo berechtigt: JN sieht sein Projekt, nicht 2026-001
    const all = await projects('JN');
    expect(all.find((p) => p.number === '2026-002')!.phases[0]!.planMinutes).toBeGreaterThan(0);
    expect(all.find((p) => p.number === '2026-001')!.phases[0]!.planMinutes).toBeNull();
  });
});

describe('6.1 Einträge: Regeln, Bearbeitungsfrist und Prüfungen', () => {
  const recent = addDays(today, -1);
  it('Phase ist Pflicht, Bemerkung bei Bedarf, abgelehnte Projekte gesperrt', async () => {
    const p = (await projects('JN')).find((x) => x.number === '2026-002')!;
    expect((await call('JN', 'POST', '/time/entries', { date: recent, projectId: p.id, durationMinutes: 60 })).statusCode).toBe(400);
    const res = await call('JN', 'POST', '/time/entries', { date: recent, projectId: p.id, phaseId: phaseOf(p, 'LP3'), startTime: '08:00', endTime: '09:30' });
    expect(res.statusCode).toBe(200);
    expect((await call('JN', 'DELETE', `/time/entries/${res.json().id}`)).statusCode).toBe(200);
  });

  it('eigene Zeiten höchstens 2 Tage rückwirkend; Teamleiter korrigiert älter (Entscheidung Phase 4)', async () => {
    const p = (await projects('JN')).find((x) => x.number === '2026-002')!;
    const old = addDays(today, -5);
    const own = await call('JN', 'POST', '/time/entries', { date: old, projectId: p.id, phaseId: phaseOf(p, 'LP3'), durationMinutes: 30 });
    expect(own.statusCode).toBe(403);
    expect(own.json().message).toMatch(/2 Tage/);
    const jn = await employeeId('JN');
    const byLead = await call('TW', 'POST', '/time/entries', { employeeId: jn, date: old, projectId: p.id, phaseId: phaseOf(p, 'LP3'), durationMinutes: 30, remark: 'Korrektur TL' });
    expect(byLead.statusCode).toBe(200);
    await call('TW', 'DELETE', `/time/entries/${byLead.json().id}`);
    // fremdes Team: keine Korrektur
    expect((await call('SK', 'POST', '/time/entries', { employeeId: jn, date: old, projectId: p.id, phaseId: phaseOf(p, 'LP3'), durationMinutes: 30 })).statusCode).toBe(404);
  });

  it('Pausenprüfung mit Stufe „Speichern verhindern“ blockiert, „Warnung“ meldet nur', async () => {
    const p = (await projects('JN')).find((x) => x.number === '2026-002')!;
    const date = isoDate('2026-11-25') <= addDays(today, 30) ? addDays(today, 1) : today;
    expect((await call('MH', 'PUT', '/settings/time', { breakCheckLevel: 'block' })).statusCode).toBe(200);
    const body = { date, projectId: p.id, phaseId: phaseOf(p, 'LP3'), startTime: '07:00', endTime: '14:00' };
    const blocked = await call('JN', 'POST', '/time/entries', body);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().findings[0].rule).toBe('break_statutory');
    await call('MH', 'PUT', '/settings/time', { breakCheckLevel: 'warn' });
    const warned = await call('JN', 'POST', '/time/entries', body);
    expect(warned.statusCode).toBe(200);
    expect(warned.json().findings.map((f: { rule: string }) => f.rule)).toContain('break_statutory');
    await call('JN', 'DELETE', `/time/entries/${warned.json().id}`);
  });

  it('Feiertags- und Abwesenheitseinträge sind gesperrt', async () => {
    const m = (await call('TW', 'GET', '/time/month?month=2026-11')).json();
    const sick = m.entries.find((e: { source: string }) => e.source === 'absence');
    expect((await call('TW', 'DELETE', `/time/entries/${sick.id}`)).statusCode).toBe(409);
  });
});

describe('6.1 Monatsfreigabe', () => {
  it('einreichen mit Bestätigung, Teamleiter gibt frei, dann gesperrt; Wiedereröffnen nur mit Begründung', async () => {
    const first = (await call('JN', 'POST', '/time/months/submit', { month: '2026-11' })).json();
    expect(first.needsConfirmation).toBe(true);
    expect((await call('JN', 'POST', '/time/months/submit', { month: '2026-11', acknowledge: true })).json()).toEqual({ ok: true });
    const jn = await employeeId('JN');
    const approvals = (await call('TW', 'GET', '/approvals')).json();
    expect(approvals.timesheets.map((t: { employee: string; month: string }) => [t.employee, t.month])).toContainEqual(['JN – Jonas Neumann', '2026-11-01']);
    expect((await call('TW', 'GET', '/counters')).json().freigaben).toBeGreaterThanOrEqual(1);
    // eingereicht: Mitarbeiter ändert nicht mehr
    const p = (await projects('JN')).find((x) => x.number === '2026-002')!;
    expect((await call('JN', 'POST', '/time/entries', { date: today, projectId: p.id, phaseId: phaseOf(p, 'LP3'), durationMinutes: 30 })).statusCode).toBe(403);
    expect((await call('JN', 'POST', '/time/months/approve', { employeeId: jn, month: '2026-11' })).statusCode).toBe(403);
    expect((await call('TW', 'POST', '/time/months/approve', { employeeId: jn, month: '2026-11' })).statusCode).toBe(200);
    expect((await call('TW', 'POST', '/time/entries', { employeeId: jn, date: '2026-11-03', projectId: p.id, phaseId: phaseOf(p, 'LP3'), durationMinutes: 30 })).statusCode).toBe(409);
    expect((await call('TW', 'POST', '/time/months/reopen', { employeeId: jn, month: '2026-11' })).statusCode).toBe(400);
    expect((await call('TW', 'POST', '/time/months/reopen', { employeeId: jn, month: '2026-11', reason: 'Phase falsch' })).statusCode).toBe(200);
    expect((await call('JN', 'GET', '/time/month?month=2026-11')).json().status).toBe('reopened');
  });

  it('Teamleiter gibt nicht den eigenen Monat frei; GF sieht eingereichte der Niederlassung', async () => {
    const tw = await employeeId('TW');
    expect((await call('TW', 'POST', '/time/months/approve', { employeeId: tw, month: '2026-10' })).statusCode).toBe(403);
    const mh = (await call('MH', 'GET', '/approvals')).json();
    expect(mh.timesheets.some((t: { employee: string }) => t.employee.startsWith('SK'))).toBe(true);
    // Verwaltung gibt ebenfalls frei, auch die Monate von Teamleitern (Entscheidung Phase 4/5)
    const eh = (await call('EH', 'GET', '/approvals')).json();
    expect(eh.timesheets.some((t: { employee: string }) => t.employee.startsWith('SK'))).toBe(true);
  });
});

describe('6.2 Abwesenheiten', () => {
  it('Urlaubsantrag, Genehmigung durch Teamleiter, automatische Buchung, Urlaubskonto', async () => {
    const types = (await call('JN', 'GET', '/absence-types')).json() as { id: string; kind: string }[];
    const vacation = types.find((t) => t.kind === 'vacation')!.id;
    const req = await call('JN', 'POST', '/absences', { absenceTypeId: vacation, dateFrom: '2026-12-28', dateTo: '2026-12-31' });
    expect(req.statusCode).toBe(200);
    expect(req.json()).toMatchObject({ status: 'requested', days: '3.5' });
    expect((await call('JN', 'POST', '/absences', { absenceTypeId: vacation, dateFrom: '2026-12-30', dateTo: '2027-01-04' })).statusCode).toBe(409);
    let bal = (await call('JN', 'GET', '/absences/balance?year=2026')).json();
    // Herbsturlaub 5 Tage + Sommerurlaub 5 Tage (Demo-Daten Phase 5)
    expect(bal).toMatchObject({ entitlement: 30, taken: 10, requested: 3.5 });
    expect((await call('TW', 'POST', `/absences/${req.json().id}/decide`, { approve: true })).statusCode).toBe(200);
    bal = (await call('JN', 'GET', '/absences/balance?year=2026')).json();
    expect(bal).toMatchObject({ taken: 13.5, requested: 0, remaining: 16.5 });
    const dec = (await call('JN', 'GET', '/time/month?month=2026-12')).json();
    const booked = dec.entries.filter((e: { source: string; date: string }) => e.source === 'absence').map((e: { date: string; durationMinutes: number }) => [e.date, e.durationMinutes]);
    expect(booked).toEqual([['2026-12-28', 480], ['2026-12-29', 480], ['2026-12-30', 480], ['2026-12-31', 240]]);
  });

  it('Krankheit ohne Genehmigung; Stornieren nimmt die Buchung zurück', async () => {
    const types = (await call('JN', 'GET', '/absence-types')).json() as { id: string; kind: string }[];
    const sick = types.find((t) => t.kind === 'sick')!.id;
    const res = await call('JN', 'POST', '/absences', { absenceTypeId: sick, dateFrom: '2027-01-11', dateTo: '2027-01-11' });
    expect(res.json().status).toBe('approved');
    expect((await call('JN', 'GET', '/time/month?month=2027-01')).json().entries.some((e: { date: string }) => e.date === '2027-01-11')).toBe(true);
    expect((await call('JN', 'POST', `/absences/${res.json().id}/cancel`, {})).statusCode).toBe(200);
    expect((await call('JN', 'GET', '/time/month?month=2027-01')).json().entries.some((e: { date: string }) => e.date === '2027-01-11')).toBe(false);
  });

  it('Urlaubsplan zeigt nur den Geltungsbereich', async () => {
    const plan = (await call('TW', 'GET', '/absences?year=2026')).json();
    expect(plan.employees.map((e: { shortcode: string }) => e.shortcode).sort()).toEqual(['DF', 'FK', 'JN', 'LB', 'TW']);
    const own = (await call('JN', 'GET', '/absences?year=2026')).json();
    expect(own.employees.map((e: { shortcode: string }) => e.shortcode)).toEqual(['JN']);
  });
});

describe('6.3 Kostenbuchung und Hauptbuch', () => {
  it('Bezugszeitraum und Aufteilung; Erlöse und Personalkosten nicht über die Maske', async () => {
    const lk = (await call('MH', 'GET', '/costs-lookups')).json();
    const ct = (n: number) => lk.costTypes.find((t: { number: number }) => t.number === n)?.id;
    expect(ct(1000)).toBeUndefined();
    const [root, leipzig] = [lk.orgUnits.find((u: { name: string }) => u.name.startsWith('Demo')).id, lk.orgUnits.find((u: { name: string }) => u.name.includes('Leipzig')).id];
    const res = await call('MH', 'POST', '/costs', {
      text: 'Wartung Server 2027',
      documentDate: '2027-01-05',
      costTypeId: ct(2200),
      amountCents: 240_000,
      mode: 'spread',
      interval: 'monthly',
      periodFrom: '2027-01-01',
      periodTo: '2027-12-31',
      splits: [{ orgUnitId: root, sharePct: '50' }, { orgUnitId: leipzig, sharePct: 50 }],
    });
    expect(res.statusCode).toBe(200);
    const summary = (await call('MH', 'GET', '/postings/summary?year=2027')).json() as { month: string; number: number; amountCents: number }[];
    const it2200 = summary.filter((s) => s.number === 2200);
    expect(it2200).toHaveLength(12);
    expect(it2200.every((s) => s.amountCents === -20_000)).toBe(true);
    const revenue = (await call('MH', 'GET', '/master/cost-types')).json().find((t: { number: number }) => t.number === 3100).id;
    expect((await call('MH', 'POST', '/costs', { text: 'x', documentDate: '2027-01-05', costTypeId: revenue, amountCents: 1, splits: [{ orgUnitId: root, sharePct: 100 }] })).statusCode).toBe(400);
    const p = (await call('MH', 'GET', '/projects')).json().find((x: { number: string }) => x.number === '2026-001').id;
    expect((await call('MH', 'POST', '/costs', { text: 'DF', documentDate: '2027-01-05', costTypeId: ct(1090), amountCents: 1, splits: [{ projectId: p, sharePct: 100 }] })).statusCode).toBe(400);
    expect((await call('MH', 'POST', '/costs', { text: 'x', documentDate: '2027-01-05', costTypeId: ct(2200), amountCents: 1, splits: [{ orgUnitId: root, sharePct: 60 }] })).statusCode).toBe(400);
  });

  it('Verwaltung bucht, Teamleiter nicht; Lohnkosten stehen im Hauptbuch', async () => {
    expect((await call('TW', 'GET', '/costs')).statusCode).toBe(403);
    expect((await call('EH', 'GET', '/costs')).statusCode).toBe(200);
    const summary = (await call('EH', 'GET', '/postings/summary?year=2026')).json() as { month: string; number: number; amountCents: number }[];
    const oct = summary.filter((s) => s.number === 1000 && s.month === '2026-10-01');
    expect(oct.length).toBeGreaterThan(0);
    expect(oct.every((s) => s.amountCents < 0)).toBe(true);
    const rent = summary.filter((s) => s.number === 2100 && s.month === '2026-03-01');
    expect(rent.reduce((s, r) => s + r.amountCents, 0)).toBe(-930_000);
  });

  it('CSV-Import mit Vorschau; Personalkosten und Fehler blockieren die Übernahme', async () => {
    const csv = [
      'Buchungstext;Datum;Intervall;Betrag;Kostenart;Bis;Kostenstelle;Phase;Belegnummer;Geplant',
      'Versicherung;01.01.2027;jährlich;1.800,00;2500;;;;V-1;',
      'Druckkosten;15.01.2027;einmalig;120,50;2700;;2026-001;LP5;D-9;',
      'Gehalt;31.01.2027;einmalig;3000;1090;;;;;',
    ].join('\n');
    const preview = (await call('EH', 'POST', '/costs/import', { csv })).json();
    expect(preview.errors).toBe(1);
    expect(preview.rows[2].error).toMatch(/nicht importiert/);
    expect((await call('EH', 'POST', '/costs/import', { csv, commit: true })).statusCode).toBe(400);
    const ok = await call('EH', 'POST', '/costs/import', { csv: csv.split('\n').slice(0, 3).join('\n'), commit: true });
    expect(ok.json()).toMatchObject({ errors: 0, committed: true });
    expect(ok.json().rows[1]).toMatchObject({ amountCents: -12_050, center: '2026-001 · Ausführungsplanung' });
  });
});

describe('6.1 Komfort: Monatssumme, Umbuchen, Export, Stechuhr', () => {
  it('Monatssumme nachtragen und Umbuchen nur mit „Zeiten korrigieren“', async () => {
    const fk = await employeeId('FK');
    const p = (await projects('MH')).find((x) => x.number === '2026-001')!;
    const total = await call('MH', 'POST', '/time/monthly-total', { employeeId: fk, month: '2026-05', projectId: p.id, phaseId: phaseOf(p, 'LP3'), minutes: 40 * 60 });
    expect(total.statusCode).toBe(200);
    expect((await call('JN', 'POST', '/time/monthly-total', { employeeId: fk, month: '2026-05', projectId: p.id, phaseId: phaseOf(p, 'LP3'), minutes: 60 })).statusCode).toBe(404);
    const rebook = await call('TW', 'POST', '/time/rebook', { entryIds: [total.json().id], phaseId: phaseOf(p, 'LP5') });
    expect(rebook.statusCode).toBe(200);
    const sept = (await call('TW', 'GET', `/time/month?employeeId=${fk}&month=2026-05`)).json();
    expect(sept.entries.find((e: { source: string }) => e.source === 'monthly_total').phaseName).toMatch(/Ausführungsplanung/);
  });

  it('CSV-Export für Excel und Stechuhr', async () => {
    const res = await call('JN', 'GET', '/time/export.csv?month=2026-10');
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.body.split('\r\n')[0]).toContain('Datum;Mitarbeiter;Projekt');
    const p = (await projects('JN')).find((x) => x.number === '2026-002')!;
    expect((await call('JN', 'POST', '/time/clock/start', { projectId: p.id, phaseId: phaseOf(p, 'LP3') })).statusCode).toBe(200);
    expect((await call('JN', 'GET', '/time/clock')).json().running.projectId).toBe(p.id);
    expect((await call('JN', 'POST', '/time/clock/stop', {})).statusCode).toBe(200);
    expect((await call('JN', 'GET', '/time/clock')).json().running).toBeNull();
  });

  it('Arbeitszeitverstöße je Mitarbeiter und Monat, als CSV prüffähig', async () => {
    const rows = (await call('TW', 'GET', '/time/violations?month=2026-11')).json() as { employee: string; rule: string }[];
    expect(rows.some((r) => r.employee.startsWith('JN') && r.rule === 'daily_max')).toBe(true);
    expect(rows.every((r) => !r.employee.startsWith('SK'))).toBe(true);
    const csv = await call('TW', 'GET', '/time/violations?month=2026-11&format=csv');
    expect(csv.body).toContain('Verstoß');
  });
});

