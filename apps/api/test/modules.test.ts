/**
 * MVP-Zuschnitt (26.11.2026): Modulschalter PULSE_MODULES. Abgeschaltete Module antworten mit 404 `module_disabled`,
 * ihre Rechte gelten nicht (auch nicht in Zählern und Freigabelisten), der Kern bleibt unverändert.
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, type DbHandle } from '@pulse/db';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';

let handle: DbHandle;
let mvp: FastifyInstance;
let all: FastifyInstance;

beforeAll(async () => {
  loadRootEnv();
  const base = { ...process.env, NODE_ENV: 'test', DATABASE_URL: requireEnv('TEST_DATABASE_URL'), AUTH_MODE: 'dev' } as const;
  handle = createDb(base.DATABASE_URL, 4);
  mvp = await buildApp({ db: handle.db, config: loadConfig({ ...base, PULSE_MODULES: 'mvp' }) });
  all = await buildApp({ db: handle.db, config: loadConfig({ ...base, PULSE_MODULES: 'all' }) });
});

afterAll(async () => {
  await mvp?.close();
  await all?.close();
  await handle?.close();
});

async function login(app: FastifyInstance, shortcode: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/dev-login', payload: { shortcode, password: DEMO_PASSWORD } });
  expect(res.statusCode).toBe(200);
  const c = res.cookies.find((x) => x.name === 'pulse_session');
  return `pulse_session=${c!.value}`;
}

const get = (app: FastifyInstance, url: string, cookie?: string): Promise<LightMyRequestResponse> =>
  app.inject({ method: 'GET', url: `/api/v1${url}`, headers: cookie ? { cookie } : {} });

describe('MVP Modulschalter (Zuschnitt 26.11.2026)', () => {
  it('lehnt eine unbekannte Modul-id in der Konfiguration ab', () => {
    expect(() => loadConfig({ ...process.env, DATABASE_URL: 'x', PULSE_MODULES: 'time,hoai' })).toThrow(/hoai/);
  });

  it('meldet die aktiven Module und nur die geltenden Rechte in /me', async () => {
    const cookie = await login(mvp, 'MH');
    const me = (await get(mvp, '/me', cookie)).json() as { modules: string[]; permissions: string[] };
    expect(me.modules).toEqual([]);
    for (const p of ['time.own', 'timesheet.approve', 'travel.approve', 'closing.manage', 'subcontract.manage', 'costs.book']) expect(me.permissions).not.toContain(p);
    for (const p of ['targets.edit', 'forecast.edit', 'taskplan.edit', 'invoice_out.approve', 'payments.manage', 'absence.approve', 'users.manage']) expect(me.permissions).toContain(p);

    const full = (await get(all, '/me', await login(all, 'MH'))).json() as { modules: string[]; permissions: string[] };
    expect(full.modules).toContain('time');
    expect(full.permissions).toContain('closing.manage');
  });

  it('sperrt Pfade abgeschalteter Module mit 404, auch ohne Anmeldung', async () => {
    const cookie = await login(mvp, 'MH');
    const projects = (await get(mvp, '/projects', cookie)).json() as { id: string }[];
    const id = projects[0]!.id;
    for (const url of ['/time/month?month=2026-11', '/travel/reports', '/closing/quarter-check', `/projects/${id}/fees`, `/projects/${id}/controlling`, `/projects/${id}/subcontracts`, '/dunnings', '/liquidity', '/reports/fee-statistics', '/offer-documents', '/fee-catalog', '/warnings/count']) {
      const res = await get(mvp, url, cookie);
      expect(res.statusCode, url).toBe(404);
      expect(res.json().error, url).toBe('module_disabled');
    }
    const anonymous = await get(mvp, '/time/month');
    expect(anonymous.statusCode).toBe(404);
    const post = await mvp.inject({ method: 'POST', url: '/api/v1/costs', headers: { cookie }, payload: {} });
    expect(post.json().error).toBe('module_disabled');
  });

  it('lässt den Kern unverändert', async () => {
    const cookie = await login(mvp, 'MH');
    const projects = (await get(mvp, '/projects', cookie)).json() as { id: string }[];
    const id = projects[0]!.id;
    for (const url of ['/dashboard?from=2026-01-01&to=2026-11-30', '/targets/2026', '/target-control/2026', '/forecast', '/taskplan?year=2026&quarter=4', '/invoices', '/open-items', `/projects/${id}`, `/projects/${id}/progress`, `/projects/${id}/closing-check`, `/projects/${id}/invoice-basis`, '/absences?year=2026', '/org/structure', '/employees', '/addresses', '/settings/dunning', '/settings/controlling']) {
      const res = await get(mvp, url, cookie);
      expect(res.statusCode, url).toBe(200);
    }
  });

  it('zählt Stundenzettel und Reisekosten nicht mehr in Freigaben und Zählern', async () => {
    const [cMvp, cAll] = [await login(mvp, 'MH'), await login(all, 'MH')];
    const approvalsMvp = (await get(mvp, '/approvals', cMvp)).json() as { timesheets: unknown[]; absences: unknown[] };
    const approvalsAll = (await get(all, '/approvals', cAll)).json() as { timesheets: unknown[]; absences: unknown[] };
    expect(approvalsMvp.timesheets).toEqual([]);
    expect(approvalsMvp.absences).toEqual(approvalsAll.absences);
    const countMvp = ((await get(mvp, '/counters', cMvp)).json() as { freigaben: number }).freigaben;
    const countAll = ((await get(all, '/counters', cAll)).json() as { freigaben: number }).freigaben;
    expect(countMvp).toBe(approvalsMvp.absences.length);
    expect(countMvp).toBeLessThanOrEqual(countAll);
  });
});
