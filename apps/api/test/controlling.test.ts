/**
 * Phase 5 über die API: Sätze (8.1), Bewertung (8.2), Projektkennzahlen (8.3), Projektstände, Kostenstellendetails,
 * aktive Warnungen und Abschlussprüfung (9.3).
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, schema, withContext, type DbHandle } from '@pulse/db';
import { addDays } from '@pulse/domain';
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

const call = (as: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1${url}`, headers: { cookie: cookies[as]! }, ...(payload !== undefined ? { payload: payload as object } : {}) });

interface Row {
  id: string;
  number: string;
  isOverheadProject: boolean;
  canSeeFees: boolean;
  canSeeCosts: boolean;
  totals: { agreedFeeCents: number | null; actualMinutes: number; planMinutes: number; personnelCents: number | null; light: string; kpis: Record<string, number | string | null> };
  phases: { id: string | null; code: string | null; isLeaf: boolean; actualMinutes: number; light: string }[];
  warnings: { phaseId: string | null; kind: string; detail: string }[];
}
const status = async (as: string) => (await call(as, 'GET', '/controlling/projects')).json() as { rows: Row[]; options: { trafficYellowPct: number } };
const employeeId = async (sc: string) => ((await call('MH', 'GET', '/time/employees')).json() as { id: string; shortcode: string }[]).find((e) => e.shortcode === sc)!.id;
const projectId = async (number: string) => (await status('MH')).rows.find((r) => r.number === number)!.id;

describe('9.3 Projektstände', () => {
  it('GF: alle Kunden- und Gemeinkostenprojekte mit Kennzahlen, ohne Sonderprojekte', async () => {
    const { rows, options } = await status('MH');
    expect(options.trafficYellowPct).toBe(80);
    const numbers = rows.map((r) => r.number);
    expect(numbers).toEqual(expect.arrayContaining(['2026-001', '2026-002', '2026-004', '9000', '9001']));
    expect(numbers).not.toContain('GZ');
    const p1 = rows.find((r) => r.number === '2026-001')!;
    expect(p1.canSeeFees && p1.canSeeCosts).toBe(true);
    expect(p1.totals.actualMinutes).toBeGreaterThan(0);
    // 8.3: Kostensumme = Personalkosten + direkte Kosten; Kosten negativ
    const k = p1.totals.kpis;
    expect(k.costSumCents).toBe((k.personnelCostCents as number) + (k.directCostCents as number));
    expect(k.costSumCents as number).toBeLessThan(0);
    // seit Phase 7: abgerechnetes Honorar aus den Rechnungen (Demo: zwei Abschläge)
    expect(k.billedCents as number).toBeGreaterThan(0);
    expect(k.resultCurrentCents).toBe((k.billedCents as number) + (k.costSumCents as number));
    expect(k.costReserveCents).toBe((p1.totals.agreedFeeCents as number) + (k.costSumCents as number));
    // Gemeinkostenprojekte: keine Ampel, keine Warnungen
    const gk = rows.find((r) => r.number === '9001')!;
    expect(gk.totals.light).toBe('none');
    expect(gk.warnings).toEqual([]);
  });

  it('Warnungen der Demo: Stundenreserve negativ und Budget verbraucht auf 2026-001, Fortschritt veraltet auf 2026-004', async () => {
    const { rows } = await status('MH');
    const p1 = rows.find((r) => r.number === '2026-001')!;
    expect(p1.warnings.map((w) => w.kind)).toEqual(expect.arrayContaining(['hours_reserve_negative', 'budget_consumed']));
    const p4 = rows.find((r) => r.number === '2026-004')!;
    expect(p4.warnings.some((w) => w.kind === 'progress_stale' && w.phaseId !== null)).toBe(true);
  });

  it('Verwaltung sieht Stunden, aber keine Honorare und Kosten; Projektleiter nur sein Projekt', async () => {
    const eh = (await status('EH')).rows.find((r) => r.number === '2026-001')!;
    expect(eh.totals.actualMinutes).toBeGreaterThan(0);
    expect(eh.totals.agreedFeeCents).toBeNull();
    expect(eh.totals.personnelCents).toBeNull();
    expect(eh.totals.kpis.resultForecastCents).toBeNull();
    expect(eh.totals.kpis.hoursForecastMinutes).not.toBeNull();
    const jn = (await status('JN')).rows;
    expect(jn.map((r) => r.number)).toEqual(['2026-002']);
    expect(jn[0]!.canSeeCosts).toBe(true);
  });
});

describe('8.1/8.2 Sätze und Bewertung', () => {
  it('Herleitung je Mitarbeiter: Summe der gerundeten Terme; nur mit „Stammdaten pflegen“', async () => {
    const fk = await employeeId('FK');
    const res = (await call('MH', 'GET', `/employees/${fk}/rates?months=3`)).json();
    expect(res.windowMonths).toBe(3);
    const nov = res.months.find((m: { month: string }) => m.month === '2026-11-01');
    expect(nov.window).toEqual(['2026-08-01', '2026-09-01', '2026-10-01']);
    const t = nov.derivation.terms;
    expect(nov.derivation.projectRateCents).toBe(t.grossProject + t.grossOverhead + t.social + t.office);
    expect(nov.project).toEqual({ rateCents: nov.derivation.projectRateCents, source: 'calculated' });
    expect(nov.employeeCost.source).toBe('calculated');
    expect((await call('JN', 'GET', `/employees/${fk}/rates`)).statusCode).toBe(403);
  });

  it('Overhead-Mitarbeiter ohne Projektstundensatz; freier Mitarbeiter mit vereinbartem Satz + Sach-/Overhead-Anteil', async () => {
    const mh = (await call('MH', 'GET', `/employees/${await employeeId('MH')}/rates?months=1`)).json();
    expect(mh.months[0].project).toEqual({ rateCents: null, source: 'none' });
    const df = (await call('MH', 'GET', `/employees/${await employeeId('DF')}/rates?months=2`)).json();
    const nov = df.months.find((m: { month: string }) => m.month === '2026-11-01');
    expect(nov.project).toEqual({ rateCents: 6500 + nov.officeShareCents, source: 'freelancer' });
  });

  it('Projektstunden × Projektstundensatz des Monats; Gemeinkostenprojekt × Mitarbeiterkostensatz', async () => {
    const jn = await employeeId('JN');
    const rates = (await call('MH', 'GET', `/employees/${jn}/rates?months=3`)).json();
    const novRate = rates.months.find((m: { month: string }) => m.month === '2026-11-01').project.rateCents;
    const d = (await call('MH', 'GET', `/projects/${await projectId('2026-002')}/controlling?from=2026-11-01&to=2026-11-30`)).json();
    const rows = d.period.hours.filter((h: { employeeId: string }) => h.employeeId === jn);
    expect(rows.length).toBeGreaterThan(0);
    for (const h of rows) {
      expect(h).toMatchObject({ month: '2026-11-01', rateKind: 'project', rateCents: novRate });
      expect(h.amountCents).toBe(-Math.round((novRate * h.minutes) / 60));
    }
    const gk = (await call('MH', 'GET', `/projects/${await projectId('9001')}/controlling`)).json();
    const rated = gk.period.hours.filter((h: { rateSource: string }) => h.rateSource !== 'missing');
    expect(rated.length).toBeGreaterThan(0);
    expect(rated.every((h: { rateKind: string }) => h.rateKind === 'employee_cost')).toBe(true);
  });

  it('entfällt das Gemeinkostenkennzeichen, werden alle Stunden mit dem Projektstundensatz neu bewertet', async () => {
    const id = await projectId('9000');
    const before = (await call('MH', 'GET', `/projects/${id}/controlling`)).json();
    // Juni = erster Monat mit Zeiten: ggf. kein Mitarbeiterkostensatz bestimmbar („Satz fehlt“, Domain-Test);
    // ob ein OE-Durchschnitt existiert, hängt davon ab, ob andere Testdateien schon Zeiten für Mai angelegt haben
    const rated = (rows: { rateKind: string; rateSource: string }[]) => rows.filter((h) => h.rateSource !== 'missing');
    expect(rated(before.period.hours).every((h) => h.rateKind === 'employee_cost')).toBe(true);
    expect((await call('MH', 'PATCH', `/projects/${id}`, { isOverheadProject: false })).statusCode).toBe(200);
    const after = (await call('MH', 'GET', `/projects/${id}/controlling`)).json();
    expect(after.period.hours.every((h: { rateKind: string }) => h.rateKind === 'project')).toBe(true);
    expect(after.totals.personnelCents).toBeLessThan(before.totals.personnelCents);
    // zurück nur direkt in der Datenbank (über die API ist das Kennzeichen nach der Beauftragung endgültig weg, 4.3)
    const me = (await call('MH', 'GET', '/me')).json();
    await withContext(handle.db, { userId: null, tenantId: me.activeTenantId }, (tx) => tx.update(schema.project).set({ isOverheadProject: true }).where(eq(schema.project.id, id)));
  });
});

describe('9.3 Kostenstellendetails', () => {
  it('Einzelbuchungen im Zeitraum, kalkulierte vs. geleistete Stunden, Nachkalkulation je Messgröße', async () => {
    const d = (await call('TW', 'GET', `/projects/${await projectId('2026-001')}/controlling?from=2026-06-01&to=2026-06-30`)).json();
    expect(d.period.postings.map((p: { text: string }) => p.text)).toEqual(['Plotkosten Entwurf']);
    expect(d.period.hours.length).toBeGreaterThan(0);
    expect(d.period.hours.every((h: { month: string }) => h.month === '2026-06-01')).toBe(true);
    expect(d.hoursMatrix.length).toBeGreaterThan(0);
    const lp5 = d.phases.find((p: { code: string }) => p.code === 'LP5');
    const sum = d.hoursMatrix.reduce((s: number, e: { byPhase: Record<string, number> }) => s + (e.byPhase[lp5.id] ?? 0), 0);
    expect(sum).toBe(lp5.actualMinutes);
    expect(d.measures.map((m: { key: string }) => m.key)).toEqual(expect.arrayContaining(['bgf', 'bri']));
    // 7.3 offene Forderungen (Demo: zweiter Abschlag teilweise bezahlt)
    expect(d.openReceivablesCents).toBeGreaterThan(0);
    expect(d.invoices.every((i: { openCents: number }) => i.openCents > 0)).toBe(true);
  });
});

describe('9.3 Aktive Warnungen: Meldungsliste', () => {
  it('Projektleiter sieht seine Meldungen; Teamleiter erst nach einer Woche ohne Reaktion', async () => {
    const mine = async (as: string) => (await call(as, 'GET', '/warnings')).json().warnings as { id: string; projectId: string; projectNumber: string; recipient: string; acknowledgedAt: string | null }[];
    const tw = await mine('TW');
    expect(tw.some((w) => w.projectNumber === '2026-001' && w.recipient === 'project_lead')).toBe(true);
    expect(tw.some((w) => w.projectNumber === '2026-002')).toBe(false);
    const jn = await mine('JN');
    expect(jn.length).toBeGreaterThan(0);
    expect(jn.every((w) => w.projectNumber === '2026-002')).toBe(true);

    // eine Woche ohne Reaktion: Teamleiter (TW, Team Hochbau) wird zusätzlich Empfänger
    const me = (await call('MH', 'GET', '/me')).json();
    await withContext(handle.db, { userId: null, tenantId: me.activeTenantId }, (tx) =>
      tx.update(schema.projectWarning).set({ detectedOn: addDays(today, -8) }).where(eq(schema.projectWarning.projectId, jn[0]!.projectId)),
    );
    const escalated = (await mine('TW')).filter((w) => w.projectNumber === '2026-002');
    expect(escalated.length).toBeGreaterThan(0);
    expect(escalated.every((w) => w.recipient === 'team_lead')).toBe(true);

    // Reaktion des Projektleiters: Teamleiter-Eskalation entfällt
    for (const w of jn) expect((await call('JN', 'POST', `/warnings/${w.id}/acknowledge`, {})).statusCode).toBe(200);
    expect((await mine('TW')).some((w) => w.projectNumber === '2026-002')).toBe(false);
    expect((await call('JN', 'POST', `/warnings/${tw[0]!.id}/acknowledge`, {})).statusCode).toBe(403);
    expect((await call('JN', 'GET', '/warnings/count')).json()).toEqual({ mine: 0 });
  });
});

describe('9.3 Projektabschluss', () => {
  it('offene Punkte werden angezeigt; Abschluss nur mit Begründung', async () => {
    const id = await projectId('2026-002');
    const checks = (await call('JN', 'GET', `/projects/${id}/closing-check`)).json().checks as { key: string; ok: boolean | null }[];
    expect(checks.find((c) => c.key === 'progress')!.ok).toBe(false);
    expect(checks.find((c) => c.key === 'timesheets')!.ok).toBe(false);
    expect(checks.find((c) => c.key === 'final_invoice')!.ok).toBe(false);
    // seit Punkt 4 prüfbar: 2026-002 hat keine Nachunternehmer-Aufträge → erfüllt
    expect(checks.find((c) => c.key === 'subcontractors')!.ok).toBe(true);
    const res = await call('JN', 'POST', `/projects/${id}/status`, { status: 'completed', effectiveDate: today });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'closing_open_points' });
    expect(res.json().findings).toHaveLength(5);
    expect(res.json().findings.filter((f: { ok: boolean | null }) => f.ok === null)).toHaveLength(0);
  });
});

describe('8.1/9.3 Optionen', () => {
  it('nur mit „Einrichtung ändern“; Ampel Gelb ≤ Rot', async () => {
    expect((await call('TW', 'GET', '/settings/controlling')).statusCode).toBe(403);
    expect((await call('MH', 'GET', '/settings/controlling')).json()).toMatchObject({ rateWindowMonths: 3, trafficYellowPct: 80, trafficRedPct: 100 });
    expect((await call('MH', 'PUT', '/settings/controlling', { trafficYellowPct: 120, trafficRedPct: 110 })).statusCode).toBe(409);
    expect((await call('MH', 'PUT', '/settings/controlling', { warnProgressStaleDays: 45 })).statusCode).toBe(200);
    expect((await call('MH', 'GET', '/settings/controlling')).json().warnProgressStaleDays).toBe(45);
    expect((await call('MH', 'PUT', '/settings/controlling', { warnProgressStaleDays: 30 })).statusCode).toBe(200);
  });
});
