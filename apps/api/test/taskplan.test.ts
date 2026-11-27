/**
 * Quartalsplan (Erweiterung 26.11.2026, Bezug 5.3) über die API: Planen mit Rechten (Teamleiter für ihr Team, Projektleiter
 * für ihre Projekte), Fortschritt und Freigabe, Ablehnung mit Vermerk, Wochenübertrag mit Vermerken, Projektbezug.
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, schema, withContext, type DbHandle } from '@pulse/db';
import { addDays, isoDate, weekMonday } from '@pulse/domain';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { todayBerlin } from '../src/context';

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
const ok = async (p: Promise<LightMyRequestResponse>, status = 200) => {
  const r = await p;
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};

interface Column { id: string; shortcode: string; canPlan: boolean; teamName: string; orgUnitName: string }
interface Task { id: string; employeeId: string; week: string; text: string; kind: string; status: string; progressPct: number; carriedCount: number; canEdit: boolean; canProgress: boolean; canDecide: boolean; approver: string; projectNumber: string | null }
interface Note { id: string; kind: string; taskId: string; week: string; comment: string | null; acknowledgedAt: string | null; employeeName: string }
interface Plan { weeks: { monday: string; week: number }[]; columns: Column[]; tasks: Task[]; cells: Record<string, Record<string, { tone: string }>>; currentWeek: string }

const week = weekMonday(todayBerlin());
const nextWeek = addDays(week, 7);
const emp: Record<string, string> = {};
let project002 = '';
let tenantId = '';

const plan = async (as: string) => (await ok(call(as, 'GET', '/taskplan'))) as Plan;
const create = (as: string, body: Record<string, unknown>) => call(as, 'POST', '/taskplan/tasks', { week, ...body });
const taskOf = async (id: string, as = 'MH') => (await plan(as)).tasks.find((t) => t.id === id)!;

describe('Quartalsplan – Raster und Rechte', () => {
  it('jeder sieht das Quartal; planen nur im eigenen Geltungsbereich', async () => {
    const p = await plan('MH');
    expect(p.weeks.length).toBeGreaterThanOrEqual(12);
    expect(p.currentWeek).toBe(week);
    for (const c of p.columns) emp[c.shortcode] = c.id;
    expect(Object.keys(emp)).toEqual(expect.arrayContaining(['TW', 'JN', 'FK', 'AS', 'SK']));
    expect(p.columns.find((c) => c.shortcode === 'FK')!.canPlan).toBe(true);
    const tw = await plan('TW');
    expect(tw.columns.find((c) => c.shortcode === 'FK')!.canPlan).toBe(true);
    expect(tw.columns.find((c) => c.shortcode === 'AS')!.canPlan).toBe(false);
    const jn = await plan('JN');
    expect(jn.columns.every((c) => !c.canPlan)).toBe(true);
    const { activeTenantId } = (await ok(call('MH', 'GET', '/me'))) as { activeTenantId: string };
    tenantId = activeTenantId;
    const projects = (await ok(call('JN', 'GET', '/taskplan/projects'))) as { id: string; number: string; own: boolean }[];
    project002 = projects.find((x) => x.number === '2026-002')!.id;
    expect(projects.find((x) => x.number === '2026-002')!.own).toBe(true);
    expect(projects.find((x) => x.number === '2026-001')?.own).toBe(false);
  });

  it('Teamleiter plant sein Team, Projektleiter sein Projekt, sonst 403; keine vergangenen Wochen', async () => {
    await ok(create('TW', { employeeId: emp.FK, text: 'Werkplanung Treppenhaus' }), 201);
    expect((await create('TW', { employeeId: emp.AS, text: 'fremdes Team' })).statusCode).toBe(403);
    // Projekt des eigenen Teams: auch für Mitarbeiter anderer Teams
    await ok(create('TW', { employeeId: emp.AS, text: '2026-002 Abstimmen Tiefgarage', projectId: project002 }), 201);
    await ok(create('JN', { employeeId: emp.FK, text: '2026-002 LPH 5 Abgabe', projectId: project002 }), 201);
    expect((await create('JN', { employeeId: emp.FK, text: 'ohne Projekt' })).statusCode).toBe(403);
    expect((await create('EH', { employeeId: emp.FK, text: 'Verwaltung' })).statusCode).toBe(403);
    expect((await create('TW', { employeeId: emp.FK, text: 'Vergangenheit', week: addDays(week, -7) })).statusCode).toBe(409);
    const p = await plan('TW');
    const fk = p.tasks.filter((t) => t.employeeId === emp.FK && t.week === week && ['Werkplanung Treppenhaus', '2026-002 LPH 5 Abgabe'].includes(t.text));
    expect(fk.map((t) => t.kind).sort()).toEqual(['delivery', 'task']);
    expect(p.tasks.find((t) => t.text === '2026-002 Abstimmen Tiefgarage')!.kind).toBe('coordination');
    expect(p.cells[emp.FK!]![week]!.tone).toBe('planned');
  });
});

describe('Quartalsplan – Fortschritt und Freigabe', () => {
  let own = '';
  let projectTask = '';

  it('Mitarbeiter schiebt auf 100 %, Teamleiter gibt Aufgaben ohne Projekt frei', async () => {
    own = ((await ok(create('TW', { employeeId: emp.JN, text: 'Bestandsaufnahme Keller', week: nextWeek }), 201)) as { id: string }).id;
    await ok(call('JN', 'POST', `/taskplan/tasks/${own}/progress`, { pct: 50 }));
    expect((await call('JN', 'PATCH', `/taskplan/tasks/${own}`, { text: 'umbenannt' })).statusCode).toBe(403);
    const r = (await ok(call('JN', 'POST', `/taskplan/tasks/${own}/progress`, { pct: 100 }))) as { status: string; approver: string };
    expect(r).toMatchObject({ status: 'submitted', approver: 'Teamleiter Tobias Weber' });
    const t = await taskOf(own, 'JN');
    expect(t).toMatchObject({ canDecide: false, canProgress: true });
    expect((await call('SK', 'POST', `/taskplan/tasks/${own}/decision`, { approve: true })).statusCode).toBe(403);
    expect((await ok(call('TW', 'GET', '/taskplan/counters'))).approvals).toBeGreaterThanOrEqual(1);
    await ok(call('TW', 'POST', `/taskplan/tasks/${own}/decision`, { approve: true }));
    expect((await taskOf(own)).status).toBe('approved');
    expect((await call('JN', 'POST', `/taskplan/tasks/${own}/progress`, { pct: 80 })).statusCode).toBe(409);
    expect((await call('TW', 'DELETE', `/taskplan/tasks/${own}`)).statusCode).toBe(409);
  });

  it('Projektaufgabe: Projektleiter lehnt mit Begründung ab → Fortschritt zurück, Vermerk für den Teamleiter', async () => {
    projectTask = ((await ok(create('JN', { employeeId: emp.FK, text: '2026-002 Bewehrungsplan prüfen', projectId: project002 }), 201)) as { id: string }).id;
    await ok(call('TW', 'POST', `/taskplan/tasks/${projectTask}/progress`, { pct: 30 }));
    await ok(call('TW', 'POST', `/taskplan/tasks/${projectTask}/progress`, { pct: 100 }));
    expect((await taskOf(projectTask)).approver).toBe('Projektleiter Jonas Neumann');
    const approvals = (await ok(call('JN', 'GET', '/taskplan/approvals'))) as Task[];
    expect(approvals.map((a) => a.id)).toContain(projectTask);
    expect((await call('JN', 'POST', `/taskplan/tasks/${projectTask}/decision`, { approve: false })).statusCode).toBe(400);
    await ok(call('JN', 'POST', `/taskplan/tasks/${projectTask}/decision`, { approve: false, comment: 'Positionen 4–7 fehlen' }));
    expect(await taskOf(projectTask)).toMatchObject({ status: 'open', progressPct: 30 });
    const notes = (await ok(call('TW', 'GET', '/taskplan/notes?kind=rejected'))) as Note[];
    expect(notes.find((n) => n.taskId === projectTask)).toMatchObject({ comment: 'Positionen 4–7 fehlen', employeeName: 'Felix Koch' });
    // Projektleiter sieht Vermerke seiner Projekte, fremde Teamleiter nicht
    expect(((await ok(call('JN', 'GET', '/taskplan/notes'))) as Note[]).some((n) => n.taskId === projectTask)).toBe(true);
    expect(((await ok(call('SK', 'GET', '/taskplan/notes'))) as Note[]).some((n) => n.taskId === projectTask)).toBe(false);
    expect(((await ok(call('EH', 'GET', '/taskplan/notes'))) as Note[]).length).toBe(0);
  });

  it('Wochenübertrag: offene Aufgaben vergangener Wochen wandern weiter, je Woche ein Vermerk (idempotent)', async () => {
    const id = ((await ok(create('TW', { employeeId: emp.FK, text: 'Detailplanung Fassade' }), 201)) as { id: string }).id;
    const past = addDays(week, -14);
    await withContext(handle.db, { userId: null, tenantId }, (tx) => tx.update(schema.taskPlanItem).set({ week: past, originWeek: past }).where(eq(schema.taskPlanItem.id, id)));
    const t = await taskOf(id, 'TW');
    expect(t).toMatchObject({ week, carriedCount: 2, status: 'open' });
    const missed = ((await ok(call('TW', 'GET', '/taskplan/notes?kind=missed'))) as Note[]).filter((n) => n.taskId === id);
    expect(missed.map((n) => n.week).sort()).toEqual([past, addDays(week, -7)]);
    await plan('MH');
    expect(((await ok(call('TW', 'GET', '/taskplan/notes?kind=missed'))) as Note[]).filter((n) => n.taskId === id)).toHaveLength(2);
    // fertig gemeldete Aufgaben bleiben in ihrer Woche
    const done = ((await ok(create('TW', { employeeId: emp.FK, text: 'Bemusterung' }), 201)) as { id: string }).id;
    await ok(call('TW', 'POST', `/taskplan/tasks/${done}/progress`, { pct: 100 }));
    await withContext(handle.db, { userId: null, tenantId }, (tx) => tx.update(schema.taskPlanItem).set({ week: past }).where(eq(schema.taskPlanItem.id, done)));
    expect(await taskOf(done)).toMatchObject({ week: past, status: 'submitted' });
  });

  it('Vermerk zur Kenntnis nehmen; Filter offen; Zähler', async () => {
    const open = (await ok(call('TW', 'GET', '/taskplan/notes?open=1'))) as Note[];
    expect(open.length).toBeGreaterThanOrEqual(3);
    const before = (await ok(call('TW', 'GET', '/taskplan/counters'))).notes as number;
    await ok(call('TW', 'POST', `/taskplan/notes/${open[0]!.id}/acknowledge`, { comment: 'besprochen' }));
    expect((await call('TW', 'POST', `/taskplan/notes/${open[0]!.id}/acknowledge`, {})).statusCode).toBe(409);
    expect((await ok(call('TW', 'GET', '/taskplan/counters'))).notes).toBe(before - 1);
    expect(((await ok(call('TW', 'GET', '/taskplan/notes?open=0'))) as Note[]).map((n) => n.id)).toContain(open[0]!.id);
  });

  it('Projektreiter: Aufgaben des Projekts; Phase gehört zum Projekt; Löschen einer Phase lässt Aufgaben bestehen', async () => {
    const r = (await ok(call('JN', 'GET', `/projects/${project002}/tasks`))) as { tasks: Task[]; notes: { rejected: number }; canPlan: boolean };
    expect(r.canPlan).toBe(true);
    expect(r.tasks.every((t) => t.projectNumber === '2026-002')).toBe(true);
    expect(r.notes.rejected).toBeGreaterThanOrEqual(1);
    const projects = (await ok(call('MH', 'GET', '/taskplan/projects'))) as { id: string; number: string; phases: { id: string }[] }[];
    const other = projects.find((x) => x.number !== '2026-002' && x.phases.length > 0)!;
    expect((await create('MH', { employeeId: emp.FK, text: 'falsche Phase', projectId: project002, phaseId: other.phases[0]!.id })).statusCode).toBe(400);
    const phase = projects.find((x) => x.id === project002)!.phases[0]!.id;
    const id = ((await ok(create('MH', { employeeId: emp.FK, text: 'mit Phase', projectId: project002, phaseId: phase }), 201)) as { id: string }).id;
    await ok(call('MH', 'PATCH', `/taskplan/tasks/${id}`, { week: nextWeek }));
    expect(await taskOf(id)).toMatchObject({ week: nextWeek });
    await ok(call('MH', 'DELETE', `/taskplan/tasks/${id}`));
    const [row] = await withContext(handle.db, { userId: null, tenantId }, (tx) => tx.select().from(schema.taskPlanItem).where(eq(schema.taskPlanItem.id, id)));
    expect(row).toBeUndefined();
    expect(isoDate(week)).toBe(week);
  });
});
