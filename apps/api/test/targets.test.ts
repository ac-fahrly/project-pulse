/**
 * Phase 6 über die API: Jahresziele mit Freigabe und Versionen (3.2–3.4), automatische Anpassung bei FTE-Änderungen,
 * Forecast-Fassungen (5.6), Angebotsverfolgung (4.2.3), Zielkontrolle (9.2, 8.5), Dashboard (9.1, 8.4).
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, type DbHandle } from '@pulse/db';
import { addMonths, isoDate, monthStart } from '@pulse/domain';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { todayBerlin } from '../src/context';

let handle: DbHandle;
let app: FastifyInstance;
const cookies: Record<string, string> = {};
const today = todayBerlin();
const year = Number(today.slice(0, 4));
const current = monthStart(today);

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

interface TeamTargets {
  teamId: string;
  teamName: string;
  avgTargetFte: string;
  fteMonths: { month: string; targetFte: string; storedFte: string | null; frozen: boolean }[];
  values: Record<string, { perFteCents: number | null; yearCents: number; monthly: number[] }>;
  acquisition: { revenueTargetCents: number; plannedFeeCents: number; needCents: number; proposalPerFteCents: number | null };
}
const targets = async (as = 'MH') => (await call(as, 'GET', `/targets/${year}`)).json() as { canEdit: boolean; sets: { versionNo: number; status: string; validFrom: string }[]; teams: TeamTargets[]; log: { teamName: string; cause: string; employee: string | null; month: string }[] };
const projectId = async (number: string) => ((await call('MH', 'GET', '/projects')).json() as { id: string; number: string }[]).find((p) => p.number === number)!.id;
const employeeId = async (sc: string) => ((await call('MH', 'GET', '/employees')).json() as { id: string; shortcode: string }[]).find((e) => e.shortcode === sc)!.id;

describe('3 Jahresziele', () => {
  it('freigegebene Ziele je FTE; Monatsziel = Ziel je FTE ÷ 12 × Ziel-FTE (3.2), Jahr = Summe', async () => {
    const t = await targets();
    expect(t.canEdit).toBe(true);
    expect(t.sets).toEqual([expect.objectContaining({ versionNo: 1, status: 'released', validFrom: `${year}-01-01` })]);
    expect(t.teams.map((x) => x.teamName)).toEqual(['Team Hochbau', 'Team Leipzig', 'Team Städtebau']);
    const hb = t.teams.find((x) => x.teamName === 'Team Hochbau')!;
    expect(hb.values.revenue!.perFteCents).toBe(15_000_000);
    expect(hb.values.revenue!.yearCents).toBe(hb.values.revenue!.monthly.reduce((a, b) => a + b, 0));
    const nov = hb.fteMonths.findIndex((m) => m.month === current);
    expect(hb.values.revenue!.monthly[nov]).toBe(Math.round((15_000_000 / 12) * Number(hb.fteMonths[nov]!.targetFte)));
    // 3.3 Akquisebedarf = Umsatzziel − geplanter Honoraranteil
    expect(hb.acquisition.needCents).toBe(Math.max(0, hb.acquisition.revenueTargetCents - hb.acquisition.plannedFeeCents));
  });

  it('Teamleiter sieht nur sein Team und ändert nichts; Mitarbeiter ohne Zielrecht', async () => {
    const t = await targets('TW');
    expect(t.canEdit).toBe(false);
    expect(t.teams.map((x) => x.teamName)).toEqual(['Team Hochbau']);
    expect((await call('TW', 'PUT', `/targets/${year}/draft`, { values: [] })).statusCode).toBe(403);
    expect((await call('JN', 'GET', `/targets/${year}`)).statusCode).toBe(403);
  });

  it('3.4 neue Version: gilt frühestens ab dem laufenden Monat, braucht Begründung; abgelaufene Monate bleiben', async () => {
    const before = (await targets()).teams.find((x) => x.teamName === 'Team Hochbau')!;
    expect((await call('MH', 'PUT', `/targets/${year}/draft`, { validFrom: `${year}-01-01`, values: [] })).statusCode).toBe(409);
    expect((await call('MH', 'DELETE', `/targets/${year}/draft`)).statusCode).toBe(200);
    const draft = await call('MH', 'PUT', `/targets/${year}/draft`, { validFrom: current, values: [{ teamId: before.teamId, kpi: 'revenue', amountPerFteCents: 18_000_000 }] });
    expect(draft.statusCode).toBe(200);
    expect((await call('MH', 'POST', `/targets/${year}/release`)).statusCode).toBe(409);
    expect((await call('MH', 'PUT', `/targets/${year}/draft`, { reason: 'Großauftrag Kita, Umsatzziel angehoben', values: [] })).statusCode).toBe(200);
    expect((await call('MH', 'POST', `/targets/${year}/release`)).statusCode).toBe(200);
    const after = await targets();
    expect(after.sets.map((s) => `${s.versionNo}:${s.status}`)).toEqual(['1:released', '2:released']);
    const hb = after.teams.find((x) => x.teamName === 'Team Hochbau')!;
    const idx = hb.fteMonths.findIndex((m) => m.month === current);
    expect(hb.values.revenue!.monthly.slice(0, idx)).toEqual(before.values.revenue!.monthly.slice(0, idx));
    expect(hb.values.revenue!.monthly[idx]).toBe(Math.round((18_000_000 / 12) * Number(hb.fteMonths[idx]!.targetFte)));
    expect(after.log.some((l) => l.cause === 'target_version' && l.teamName === 'Team Hochbau' && l.month === current)).toBe(true);
  });

  it('3.2 Nr. 3: Teamwechsel ab nächstem Monat passt die Ziele beider Teams an und wird protokolliert', async () => {
    const next = addMonths(isoDate(current), 1);
    if (next.slice(0, 4) !== String(year)) return; // im Dezember liegt der Folgemonat im nächsten Jahr
    const hochbau = (await targets()).teams.find((x) => x.teamName === 'Team Hochbau')!.teamId;
    const res = await call('MH', 'POST', `/employees/${await employeeId('CW')}/team-assignments`, { teamId: hochbau, validFrom: next });
    expect(res.statusCode).toBe(200);
    const t = await targets();
    const logs = t.log.filter((l) => l.month === next && l.employee === 'CW');
    expect(logs.map((l) => l.teamName).sort()).toEqual(['Team Hochbau', 'Team Städtebau']);
    expect(logs.every((l) => l.cause === 'team_change')).toBe(true);
  });
});

describe('5.6 Forecast', () => {
  it('Projektleiter pflegt den Rechnungsplan seines Projekts; eine Fassung je Tag', async () => {
    const p1 = await projectId('2026-001');
    const list = (await call('TW', 'GET', '/forecast')).json() as { horizon: string[]; rows: { projectId: string; number: string; canEdit: boolean; latest: { createdOn: string } | null }[] };
    expect(list.horizon[0]).toBe(current);
    expect(list.rows.find((r) => r.number === '2026-001')!.canEdit).toBe(true);
    const lines = list.horizon.map((m) => ({ month: m, amountCents: 3_000_000 }));
    expect((await call('TW', 'PUT', `/projects/${p1}/forecast`, { lines })).statusCode).toBe(200);
    expect((await call('TW', 'PUT', `/projects/${p1}/forecast`, { lines: lines.slice(0, 2), note: 'korrigiert' })).statusCode).toBe(200);
    const versions = (await call('TW', 'GET', `/projects/${p1}/forecast`)).json().versions as { createdOn: string; lines: Record<string, number>; note: string | null }[];
    expect(versions.filter((v) => v.createdOn === today)).toHaveLength(1);
    expect(versions[0]).toMatchObject({ createdOn: today, note: 'korrigiert' });
    expect(Object.keys(versions[0]!.lines)).toHaveLength(2);
    // ältere Fassungen bleiben
    expect(versions.some((v) => v.createdOn === '2026-09-28')).toBe(true);
    expect((await call('TW', 'PUT', `/projects/${p1}/forecast`, { lines: [{ month: `${Number(year) - 1}-01-01`, amountCents: 1 }] })).statusCode).toBe(400);
    expect((await call('JN', 'PUT', `/projects/${p1}/forecast`, { lines })).statusCode).toBe(403);
    const jn = (await call('JN', 'GET', '/forecast')).json().rows as { number: string; canEdit: boolean }[];
    expect(jn.map((r) => r.number)).toEqual(['2026-002']);
  });
});

describe('4.2.3 Angebotsverfolgung', () => {
  it('Wahrscheinlichkeit als Vorschlag je Status, änderbar; gewichtetes Volumen', async () => {
    const offers = async () => (await call('MH', 'GET', '/offers')).json().offers as { number: string; amountCents: number; probabilityPct: string; probabilityIsProposal: boolean; weightedCents: number; followUpDue: boolean }[];
    const o5 = (await offers()).find((o) => o.number === '2026-005')!;
    expect(o5).toMatchObject({ probabilityPct: '10', probabilityIsProposal: true, weightedCents: Math.round(o5.amountCents / 10) });
    expect((await call('MH', 'PUT', `/projects/${await projectId('2026-005')}/offer-tracking`, { probabilityPct: 25 })).statusCode).toBe(200);
    const o5b = (await offers()).find((o) => o.number === '2026-005')!;
    expect(o5b).toMatchObject({ probabilityPct: '25.00', probabilityIsProposal: false, weightedCents: Math.round(o5.amountCents / 4) });
    expect((await offers()).find((o) => o.number === '2026-003')!.followUpDue).toBe(true);
    expect((await call('MH', 'PUT', `/projects/${await projectId('2026-001')}/offer-tracking`, { probabilityPct: 50 })).statusCode).toBe(409);
  });
});

describe('9.2 Zielkontrolle', () => {
  type Ctl = {
    teams: { teamId: string; teamName: string; kpis: Record<string, { actualAvailable: boolean; actualToDate: number; targetToDate: number; targetDeviation: { cents: number; pct: string | null }; forecastDeviation: unknown; light: string }>; acquisition: { offers: number; weightedOffersCents: number; dueFollowUps: number } }[];
    totals: { level: string; name: string }[];
  };
  it('alle Teams mit Ist, Ziel, Abweichung und Ampel; Summen für OE und Mandant', async () => {
    const c = (await call('MH', 'GET', `/target-control/${year}`)).json() as Ctl;
    const leipzig = c.teams.find((t) => t.teamName === 'Team Leipzig')!;
    // 2026-004 beauftragt am 20.02.2026 mit 910.000 € (Auftragseingang über das Team des Projektleiters)
    expect(leipzig.kpis.order_intake!.actualToDate).toBe(91_000_000);
    expect(leipzig.kpis.order_intake!.targetDeviation.cents).toBe(91_000_000 - leipzig.kpis.order_intake!.targetToDate);
    expect(leipzig.kpis.order_intake!.light).toBe('green');
    // seit Phase 7: Umsatz aus den Rechnungen (Demo: zwei Abschläge 2026-004)
    const rev = leipzig.kpis.revenue!;
    expect(rev.actualAvailable).toBe(true);
    expect(rev.actualToDate).toBeGreaterThan(0);
    expect(rev.light).not.toBe('none');
    const hb = c.teams.find((t) => t.teamName === 'Team Hochbau')!;
    // mindestens das Demo-Angebot 2026-003 mit fälliger Wiedervorlage (andere Testdateien legen weitere Angebote an)
    expect(hb.acquisition.offers).toBeGreaterThanOrEqual(1);
    expect(hb.acquisition.dueFollowUps).toBeGreaterThanOrEqual(1);
    expect(c.totals.map((t) => t.level)).toEqual(['tenant', 'org_unit', 'org_unit']);
  });

  it('Teamleiter sieht nur sein Team, keine Summen; Detail bis auf Projektebene', async () => {
    const c = (await call('TW', 'GET', `/target-control/${year}`)).json() as Ctl & { teams: { teamId: string }[] };
    expect(c.teams.map((t) => t.teamName)).toEqual(['Team Hochbau']);
    expect(c.totals).toEqual([]);
    const detail = (await call('TW', 'GET', `/target-control/${year}/teams/${c.teams[0]!.teamId}`)).json() as { rows: { number: string }[] };
    expect(detail.rows.map((r) => r.number)).toEqual(expect.arrayContaining(['2026-001']));
    const sk = (await call('SK', 'GET', `/target-control/${year}`)).json() as Ctl & { teams: { teamId: string }[] };
    expect((await call('TW', 'GET', `/target-control/${year}/teams/${sk.teams.find((t) => t.teamName === 'Team Leipzig')!.teamId}`)).statusCode).toBe(403);
    expect((await call('JN', 'GET', `/target-control/${year}`)).statusCode).toBe(403);
  });
});

describe('9.1 Dashboard, 8.4 Bürokennzahlen', () => {
  it('Mandant, OE und Teams; Kosten und Ergebnis erst ab OE; Umsatz aus den Rechnungen', async () => {
    const d = (await call('MH', 'GET', `/dashboard?from=${year}-06-01&to=${today}`)).json() as {
      office: { level: string; name: string; base: Record<string, unknown>; kpis: Record<string, unknown> }[];
      control: { teams: unknown[] } | null;
    };
    expect(d.office.map((r) => r.level)).toEqual(['tenant', 'org_unit', 'org_unit', 'team', 'team', 'team']);
    const tenant = d.office[0]!;
    expect(tenant.base.totalCostsCents as number).toBeLessThan(0);
    expect(tenant.kpis.laborCostRatioPct).not.toBeNull();
    expect(tenant.kpis.revenuePerFte as number).toBeGreaterThan(0);
    expect(tenant.kpis.officeResultCents).toBe((tenant.base.revenueCents as number) + (tenant.base.totalCostsCents as number));
    expect(Number(tenant.kpis.projectSharePct)).toBeGreaterThan(50);
    const team = d.office.find((r) => r.level === 'team')!;
    expect(team.base.totalCostsCents).toBeNull();
    expect(team.kpis.overheadFactor).toBeNull();
    expect(d.control!.teams).toHaveLength(3);
    // Summe der OE-Kosten = Mandant (OE ohne Unter-OE gezählt)
    const ou = d.office.filter((r) => r.level === 'org_unit').reduce((s, r) => s + (r.base.totalCostsCents as number), 0);
    expect(ou).toBe(tenant.base.totalCostsCents);
  });

  it('Teamleiter sieht sein Team; Projektleiter ohne Ebenen', async () => {
    const tw = (await call('TW', 'GET', `/dashboard?from=${year}-01-01&to=${today}`)).json();
    expect(tw.office.map((r: { name: string }) => r.name)).toEqual(['Team Hochbau']);
    const jn = (await call('JN', 'GET', `/dashboard?from=${year}-01-01&to=${today}`)).json();
    expect(jn.office).toEqual([]);
    expect(jn.control).toBeNull();
  });

  it('Optionen der Zielkontrolle: Rot ≤ Grün', async () => {
    expect((await call('MH', 'PUT', '/settings/controlling', { targetGreenPct: -20, targetRedPct: -10 })).statusCode).toBe(409);
    expect((await call('MH', 'PUT', '/settings/controlling', { targetGreenPct: 0, targetRedPct: -10, offerProbSubmitted: 35 })).statusCode).toBe(200);
    expect((await call('MH', 'GET', '/settings/controlling')).json()).toMatchObject({ targetGreenPct: 0, targetRedPct: -10, offerProbSubmitted: 35 });
  });
});
