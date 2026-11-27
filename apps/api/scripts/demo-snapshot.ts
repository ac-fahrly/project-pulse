/**
 * Snapshot der Demo-Daten für die Demo-Datei (`pnpm demo:html`): meldet sich in der lokalen Datenbank als Demo-Nutzer an
 * (Standard MH, Geschäftsführung) und speichert die Antworten aller Leseabfragen der Oberfläche als JSON.
 * Nur gegen die lokale Demo-Datenbank gedacht (Dev-Login); enthält ausschließlich die Daten des Demo-Mandanten.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, DEMO_PASSWORD, loadRootEnv } from '@pulse/db';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { todayBerlin } from '../src/context';

const USER = process.argv[2] ?? 'MH';
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../../web/.demo/snapshot.json');

loadRootEnv();
const config = loadConfig({ ...process.env, AUTH_MODE: 'dev' });
if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('Snapshot nur aus der lokalen Datenbank.');
const { db, close } = createDb(config.DATABASE_URL, 2);
const app = await buildApp({ db, config });

const login = await app.inject({ method: 'POST', url: '/api/v1/auth/dev-login', payload: { shortcode: USER, password: DEMO_PASSWORD } });
const session = login.cookies.find((c) => c.name === 'pulse_session');
if (!session) throw new Error(`Anmeldung als ${USER} fehlgeschlagen: ${login.body}`);
const cookie = `pulse_session=${session.value}`;

const responses: Record<string, unknown> = {};
const missing: string[] = [];
async function get<T = unknown>(path: string): Promise<T | null> {
  const key = path.replace(/\?$/, '');
  if (key in responses) return responses[key] as T;
  const res = await app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { cookie } });
  if (res.statusCode !== 200 || !res.headers['content-type']?.toString().includes('json')) {
    missing.push(`${res.statusCode} ${path}`);
    return null;
  }
  const body = res.json() as T;
  responses[key] = body;
  return body;
}
/** Einträge einer Liste (Array oder erstes Array-Feld eines Objekts) */
function items(v: unknown): { id: string; [k: string]: unknown }[] {
  if (Array.isArray(v)) return v as never;
  if (v && typeof v === 'object') for (const x of Object.values(v)) if (Array.isArray(x)) return x as never;
  return [];
}

const today = todayBerlin();
const year = Number(today.slice(0, 4));
const month = today.slice(0, 7);
const prevMonth = (() => {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
})();

const STATIC = [
  '/me', '/auth/config', '/counters', '/approvals', '/warnings/count', '/invoices-count', '/incoming-invoices-count',
  '/org/structure', '/access/roles', '/markers', '/activities', '/absence-types',
  '/master/cost-types', '/master/qualification-groups', '/master/categories', '/templates/holiday-regions', '/templates/measure-types',
  '/settings/company', '/settings/controlling', '/settings/time', '/settings/dunning', '/margins',
  '/projects', '/projects-lookups', '/controlling/projects', '/forecast', '/offers', '/hoai/profiles',
  '/employees', '/employees-lookups', '/addresses', '/costs-lookups',
  '/time/clock', '/time/employees', '/time/projects',
  '/invoices', '/open-items', '/dunnings', '/dunning/proposal', '/dunning-blocks', '/interest-rates', '/bank-balances',
  '/subcontracts', '/incoming-invoices',
  `/absences?year=${year}`, `/absences/balance?year=${year}`, `/payments?year=${year}`, `/costs?from=${year}-01-01&to=${year}-12-31`,
  `/postings/summary?year=${year}`, `/dashboard?from=${year}-01-01&to=${today}`,
  '/liquidity?view=payments&months=12', '/liquidity?view=accrual&months=12',
  `/targets/${year}`, `/targets/${year + 1}`, `/target-control/${year}`,
  `/time/month?month=${month}`, `/time/violations?month=${month}`, '/warnings?scope=mine', '/warnings?scope=all',
  // Spec-Update (Kataloge, Angebote, GoBD, USt, Adressen, Auswertungen) und Phase 8 Punkte 5 und 7
  '/fee-catalog', '/fee-text-templates', '/offer-documents', '/gobd/procedure', '/vat-rates',
  '/saved-filters?scope=address', '/addresses/duplicates', '/reports/fee-statistics?status=all&offers=false',
  '/travel/vehicles', '/travel/rates', '/travel/cost-types', '/travel/reports', '/travel/reports?scope=approve',
  '/travel/admin?status=approved', '/travel/export-settings',
  `/closing/month?month=${prevMonth}-01`, '/closing/quarter-check', `/closing/year?year=${year - 1}`,
  // Quartalsplan (Erweiterung 26.11.2026)
  `/taskplan?year=${year}&quarter=${Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1}`, '/taskplan/projects', '/taskplan/approvals',
  '/taskplan/counters', '/taskplan/notes?open=1', '/taskplan/notes?open=0', '/taskplan/notes',
];
for (const p of STATIC) await get(p);

for (const p of items(await get('/projects'))) {
  for (const sub of ['', '/activities', '/controlling?', '/closing-check', '/progress', '/forecast', '/subcontracts', '/address-roles', '/pass-through-items', '/invoice-basis', '/progress-structure', '/tasks'])
    await get(`/projects/${p.id}${sub}`);
  for (const o of items(await get(`/projects/${p.id}/offer-documents`))) await get(`/offer-documents/${o.id}`);
  const fees = await get<{ calculations: { id: string }[] }>(`/projects/${p.id}/fees`);
  for (const c of fees?.calculations ?? []) await get(`/fee-calculations/${c.id}/offer`);
}
for (const e of items(await get('/employees'))) {
  await get(`/employees/${e.id}`);
  await get(`/employees/${e.id}/rates?months=6`);
  await get(`/time/month?month=${month}&employeeId=${e.id}`);
  await get(`/closing/overtime/${e.id}`);
}
for (const r of [...items(await get('/travel/reports')), ...items(await get('/travel/admin?status=approved'))]) await get(`/travel/reports/${r.id}`);
for (const a of items(await get('/addresses'))) await get(`/addresses/${a.id}`);
for (const i of items(await get('/invoices'))) await get(`/invoices/${i.id}`);
for (const d of items(await get('/dunnings'))) await get(`/dunnings/${d.id}`);
for (const i of items(await get('/incoming-invoices'))) await get(`/incoming-invoices/${i.id}`);
const control = await get<{ teams: { teamId: string }[] }>(`/target-control/${year}`);
for (const t of control?.teams ?? []) await get(`/target-control/${year}/teams/${t.teamId}`);

const me = responses['/me'] as { user?: { displayName?: string }; employee?: { name?: string } } | undefined;
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), user: USER, userName: me?.user?.displayName ?? USER, responses }));
console.log(`Snapshot: ${Object.keys(responses).length} Abfragen als ${USER} → ${OUT}`);
if (missing.length) console.log(`nicht enthalten (${missing.length}):\n  ${missing.join('\n  ')}`);
await app.close();
await close();
