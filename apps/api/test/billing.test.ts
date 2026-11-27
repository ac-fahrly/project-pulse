/**
 * Phase 7 über die API: Rechnungen mit Vier-Augen-Freigabe, Nummernkreis, GoBD-Sperre und Erlösbuchung (7.1, 7.2),
 * Storno, Zahlungen und offene Posten (7.3), Mahnwesen mit Sperre (7.4), GoBD-Export (7.5), Liquiditätsplan (9.4),
 * Ist-Werte in Projektkennzahlen und Zielkontrolle.
 */
import { createDb, DEMO_PASSWORD, loadRootEnv, requireEnv, schema, withContext, type DbHandle } from '@pulse/db';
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
const year = today.slice(0, 4);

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

const projectId = async (number: string) => ((await call('MH', 'GET', '/projects')).json() as { id: string; number: string }[]).find((p) => p.number === number)!.id;
type InvoiceRow = { id: string; number: string | null; status: string; project: string; netCents: number; openCents: number; canApprove: boolean };
const invoices = async (as = 'MH') => (await call(as, 'GET', '/invoices')).json() as InvoiceRow[];
const tenantId = async () => (await call('MH', 'GET', '/me')).json().activeTenantId as string;
const billed = async (number: string) =>
  ((await call('MH', 'GET', '/controlling/projects')).json().rows as { number: string; totals: { kpis: { billedCents: number } } }[]).find((r) => r.number === number)!.totals.kpis.billedCents;

describe('7.1 Rechnungsstellung mit Vier-Augen-Freigabe', () => {
  let draftId = '';

  it('Projektleiter legt einen kumulierten Abschlag an (Vorschlag: erbrachte Leistung)', async () => {
    const res = await call('TW', 'POST', '/invoices', { projectId: await projectId('2026-001'), kind: 'progress' });
    expect(res.statusCode).toBe(200);
    draftId = res.json().id;
    const d = (await call('TW', 'GET', `/invoices/${draftId}`)).json();
    expect(d.status).toBe('draft');
    expect(d.number).toBeNull();
    const lp4 = d.basis.find((b: { code: string }) => b.code === 'LP4');
    // LP4 bisher 40 % abgerechnet, Leistung 80 % → Vorschlag kumuliert 80 %
    expect(lp4.previousCents).toBe(Math.round(lp4.agreedFeeCents * 0.4));
    expect(d.lines.find((l: { phaseId: string }) => l.phaseId === lp4.phaseId).netCents).toBe(lp4.proposalCents - lp4.previousCents);
    expect(d.checks).toMatchObject({ billedCents: expect.any(Number), clientOpenCount: 1 });
    // auf 60 % LP4 setzen, nur diese Phase
    const put = await call('TW', 'PUT', `/invoices/${draftId}`, { phases: [{ phaseId: lp4.phaseId, cumulativeCents: Math.round(lp4.agreedFeeCents * 0.6) }], extras: [{ kind: 'additional_cost', description: 'Plotkosten', phaseId: null, netCents: 25_000 }] });
    expect(put.statusCode).toBe(200);
    const d2 = (await call('TW', 'GET', `/invoices/${draftId}`)).json();
    expect(d2.netCents).toBe(Math.round(lp4.agreedFeeCents * 0.2) + 25_000);
    expect(d2.grossCents).toBe(d2.netCents + Math.round(d2.netCents * 0.19));
    // unter bisher abgerechnet: nicht erlaubt
    expect((await call('TW', 'PUT', `/invoices/${draftId}`, { phases: [{ phaseId: lp4.phaseId, cumulativeCents: 0 }] })).statusCode).toBe(400);
  });

  it('Ersteller gibt nicht selbst frei; Freigabe vergibt Nummer, sperrt und bucht den Erlös auf die Phasen', async () => {
    expect((await call('TW', 'POST', `/invoices/${draftId}/submit`)).statusCode).toBe(200);
    expect((await call('TW', 'POST', `/invoices/${draftId}/approve`)).statusCode).toBe(403);
    const before = await billed('2026-001');
    const res = await call('MH', 'POST', `/invoices/${draftId}/approve`);
    expect(res.statusCode).toBe(200);
    expect(res.json().number).toBe(`RE-${year}-0006`);
    const d = (await call('MH', 'GET', `/invoices/${draftId}`)).json();
    expect(d).toMatchObject({ status: 'released', invoiceDate: today, lockedAt: expect.any(String) });
    expect(await billed('2026-001')).toBe(before + d.netCents);
    // GoBD: gesperrt – weder über die API noch direkt in der Datenbank änderbar
    expect((await call('MH', 'PUT', `/invoices/${draftId}`, { note: 'x' })).statusCode).toBe(409);
    await expect(
      withContext(handle.db, { userId: null, tenantId: await tenantId() }, (tx) => tx.update(schema.invoice).set({ netCents: 1 }).where(eq(schema.invoice.id, draftId))),
    ).rejects.toMatchObject({ cause: { constraint: 'invoice_locked' } });
  });

  it('Teamleiter gibt im Team bis zur Betragsgrenze frei; darüber nur die Geschäftsführung', async () => {
    const pending = (await invoices('TW')).find((i) => i.status === 'in_approval' && i.project.startsWith('2026-002'))!;
    expect(pending.canApprove).toBe(true);
    expect((await call('JN', 'POST', `/invoices/${pending.id}/approve`)).statusCode).toBe(403);
    expect((await call('TW', 'POST', `/invoices/${pending.id}/approve`)).statusCode).toBe(200);
    // großer Abschlag von JN (Projektleiter 2026-002)
    const big = (await call('JN', 'POST', '/invoices', { projectId: await projectId('2026-002'), kind: 'progress' })).json().id;
    const d = (await call('JN', 'GET', `/invoices/${big}`)).json();
    expect(d.netCents).toBeGreaterThanOrEqual(5_000_000);
    expect((await call('JN', 'POST', `/invoices/${big}/submit`)).statusCode).toBe(200);
    expect((await call('TW', 'GET', `/invoices/${big}`)).json().access).toMatchObject({ canApprove: false, approveBlockedReason: expect.stringContaining('Geschäftsführung') });
    expect((await call('TW', 'POST', `/invoices/${big}/approve`)).statusCode).toBe(403);
    expect((await call('TW', 'POST', `/invoices/${big}/return`, { comment: 'LP3 bitte prüfen' })).statusCode).toBe(200);
    expect((await call('JN', 'GET', `/invoices/${big}`)).json()).toMatchObject({ status: 'draft', returnComment: 'LP3 bitte prüfen' });
    expect((await call('JN', 'DELETE', `/invoices/${big}`)).statusCode).toBe(200);
  });

  it('Storno: eigene Stornorechnung mit Gegenbuchung; nicht bei zugeordneten Zahlungen', async () => {
    const released = (await invoices()).find((i) => i.number === `RE-${year}-0006`)!;
    const before = await billed('2026-001');
    const res = await call('MH', 'POST', `/invoices/${released.id}/cancel`, { reason: 'falscher Leistungsstand' });
    expect(res.statusCode).toBe(200);
    expect(res.json().number).toBe(`RE-${year}-0008`);
    const list = await invoices();
    expect(list.find((i) => i.id === released.id)!.status).toBe('cancelled');
    expect(list.find((i) => i.number === `RE-${year}-0008`)!.netCents).toBe(-released.netCents);
    expect(await billed('2026-001')).toBe(before - released.netCents);
    const paid = list.find((i) => i.number === `RE-${year}-0001`)!;
    expect((await call('MH', 'POST', `/invoices/${paid.id}/cancel`, { reason: 'Test' })).statusCode).toBe(409);
  });
});

describe('7.3 Zahlungen und offene Posten', () => {
  it('Verwaltung erfasst Teilzahlung und Skonto; Prüfungen', async () => {
    const op = (await call('EH', 'GET', '/open-items')).json();
    const r4 = op.items.find((i: { number: string }) => i.number === `RE-${year}-0004`);
    expect(r4.overdue).toBe(true);
    const pay = (allocations: unknown[], amountCents = 1_000_000) => call('EH', 'POST', '/payments', { date: today, amountCents, allocations });
    expect((await pay([{ invoiceId: r4.id, amountCents: 1_000_000 }])).statusCode).toBe(200);
    const after = (await call('EH', 'GET', '/open-items')).json().items.find((i: { number: string }) => i.number === `RE-${year}-0004`);
    expect(after.openCents).toBe(r4.openCents - 1_000_000);
    expect((await pay([{ invoiceId: r4.id, amountCents: 1_000_000, differenceCents: 100 }])).statusCode).toBe(400);
    expect((await pay([{ invoiceId: r4.id, amountCents: after.openCents + 1 }], after.openCents + 1)).statusCode).toBe(409);
    expect((await call('JN', 'POST', '/payments', { date: today, amountCents: 1, allocations: [] })).statusCode).toBe(403);
  });
});

describe('7.4 Mahnwesen', () => {
  it('Mahnvorschlag nach Fälligkeit; Mahnung gesperrt; Mahnsperre je Auftraggeber', async () => {
    const accounts = (await call('MH', 'GET', '/bank-balances')).json().accounts as { id: string }[];
    expect((await call('EH', 'POST', '/bank-balances', { bankAccountId: accounts[0]!.id, date: today, balanceCents: 19_000_000 })).statusCode).toBe(200);
    const proposal = (await call('EH', 'GET', '/dunning/proposal')).json();
    expect(proposal.paymentsCurrent).toBe(true);
    const r2 = proposal.rows.find((r: { number: string }) => r.number === `RE-${year}-0002`);
    expect(r2.next).toMatchObject({ level: 1, label: 'Zahlungserinnerung', feeCents: 0, interestCents: 0 });
    const created = await call('EH', 'POST', '/dunning', { invoiceIds: [r2.invoiceId] });
    expect(created.statusCode).toBe(200);
    const again = (await call('EH', 'GET', '/dunning/proposal')).json().rows.find((r: { number: string }) => r.number === `RE-${year}-0002`);
    expect(again).toMatchObject({ currentLevel: 1, next: null });
    await expect(
      withContext(handle.db, { userId: null, tenantId: await tenantId() }, (tx) => tx.update(schema.dunning).set({ feeCents: 1 }).where(eq(schema.dunning.id, created.json().created[0]))),
    ).rejects.toMatchObject({ cause: { constraint: 'dunning_locked' } });

    const r4 = proposal.rows.find((r: { number: string }) => r.number === `RE-${year}-0004`);
    const detail = (await call('MH', 'GET', `/invoices/${r4.invoiceId}`)).json();
    expect((await call('EH', 'POST', '/dunning-blocks', { addressId: detail.client.id, reason: 'öffentlicher Auftraggeber, Prüfverfahren', until: `${Number(year) + 1}-01-31` })).statusCode).toBe(200);
    expect((await call('EH', 'GET', '/dunning/proposal')).json().rows.find((r: { number: string }) => r.number === `RE-${year}-0004`).blocked).toBe(true);
    expect((await call('EH', 'POST', '/dunning', { invoiceIds: [r4.invoiceId] })).statusCode).toBe(409);
  });
});

describe('Entscheidungen zu Phase 7: Basiszinssatz, Umsatzsteuersatz je Projekt, Mahnung nach 5 Tagen', () => {
  it('Verwaltung pflegt den Basiszinssatz jedes Halbjahr (1.1./1.7.); Hinweis, solange er fehlt', async () => {
    const before = (await call('EH', 'GET', '/interest-rates')).json();
    expect(before).toMatchObject({ canEdit: true, halfYear: `${year}-${Number(today.slice(5, 7)) <= 6 ? '01' : '07'}-01` });
    expect(before.rates.length).toBeGreaterThan(0);
    if (before.missing) expect((await call('EH', 'GET', '/dunning/proposal')).json().baseRateMissing).toBe(true);
    expect((await call('EH', 'PUT', '/interest-rates', { validFrom: `${year}-03-01`, ratePct: '1,5' })).statusCode).toBe(400);
    expect((await call('TW', 'PUT', '/interest-rates', { validFrom: before.halfYear, ratePct: '1,27' })).statusCode).toBe(403);
    expect((await call('EH', 'PUT', '/interest-rates', { validFrom: before.halfYear, ratePct: '1,27' })).statusCode).toBe(200);
    const after = (await call('EH', 'GET', '/interest-rates')).json();
    expect(after.missing).toBe(false);
    expect(after.rates[0]).toMatchObject({ validFrom: before.halfYear, ratePct: '1.270' });
    expect((await call('EH', 'GET', '/dunning/proposal')).json().baseRateMissing).toBe(false);
  });

  it('Umsatzsteuersatz je Projekt (Standard 19 %) geht in neue Rechnungen', async () => {
    const id = await projectId('2026-004');
    expect(((await call('MH', 'GET', `/projects/${id}`)).json() as { vatRatePct: string }).vatRatePct).toBe('19.00');
    expect((await call('MH', 'PUT', `/projects/${id}`, {})).statusCode).toBe(404);
    const patch = await app.inject({ method: 'PATCH', url: `/api/v1/projects/${id}`, headers: { cookie: cookies.MH! }, payload: { vatRatePct: '7' } });
    expect(patch.statusCode).toBe(200);
    const draft = (await call('SK', 'POST', '/invoices', { projectId: id, kind: 'progress' })).json().id;
    const d = (await call('SK', 'GET', `/invoices/${draft}`)).json();
    expect(d.vatRatePct).toBe('7.00');
    expect(d.vatCents).toBe(Math.round(d.netCents * 0.07));
    expect((await call('SK', 'DELETE', `/invoices/${draft}`)).statusCode).toBe(200);
    await app.inject({ method: 'PATCH', url: `/api/v1/projects/${id}`, headers: { cookie: cookies.MH! }, payload: { vatRatePct: '19' } });
  });

  it('Zahlungserinnerung nach 5 Tagen Zahlungsverzug (Vorschlag der ersten Stufe)', async () => {
    const s = (await call('MH', 'GET', '/settings/dunning')).json();
    expect(s.levels[0]).toMatchObject({ level: 1, label: 'Zahlungserinnerung', daysAfterPrevious: 5, feeCents: 0 });
    // RE-…-0004 ist seit dem 14.11. fällig: nach 5 Tagen Verzug im Vorschlag
    const r4 = (await call('EH', 'GET', '/dunning/proposal')).json().rows.find((r: { number: string }) => r.number === `RE-${year}-0004`);
    expect(r4.daysOverdue).toBeGreaterThan(5);
    expect(r4.next?.level ?? r4.currentLevel).toBeGreaterThanOrEqual(1);
  });
});

describe('Ist-Werte, Warnungen, Liquidität, Export', () => {
  it('Zielkontrolle mit Umsatz und Zahlungseingang; Warnungen der Abrechnung', async () => {
    const c = (await call('MH', 'GET', `/target-control/${year}`)).json();
    const hb = c.teams.find((t: { teamName: string }) => t.teamName === 'Team Hochbau');
    expect(hb.kpis.revenue.actualAvailable).toBe(true);
    expect(hb.kpis.revenue.actualToDate).toBeGreaterThan(0);
    expect(hb.kpis.payments.actualToDate).toBeGreaterThan(0);
    const rows = (await call('MH', 'GET', '/controlling/projects')).json().rows as { number: string; warnings: { kind: string }[] }[];
    expect(rows.find((r) => r.number === '2026-001')!.warnings.map((w) => w.kind)).toEqual(expect.arrayContaining(['invoice_overdue']));
    // Mahnsperre: keine Überfällig-Warnung für 2026-004
    expect(rows.find((r) => r.number === '2026-004')!.warnings.map((w) => w.kind)).not.toContain('invoice_overdue');
  });

  it('Liquiditätsplan: Startwert, Zahllast; Teamleiter nur projektbezogen', async () => {
    const l = (await call('MH', 'GET', '/liquidity')).json();
    expect(l.rows.map((r: { key: string }) => r.key)).toEqual(expect.arrayContaining(['in_actual', 'in_open', 'in_forecast', 'out_personnel', 'out_costs', 'out_vat']));
    expect(l.startBalance.cents).toBe(19_000_000);
    expect(l.balance[l.months.indexOf(l.current)]).not.toBeNull();
    const tw = (await call('TW', 'GET', '/liquidity')).json();
    expect(tw.showOffice).toBe(false);
    expect(tw.rows.map((r: { key: string }) => r.key)).not.toContain('out_personnel');
    const acc = (await call('MH', 'GET', '/liquidity?view=accrual')).json();
    expect(acc.rows.map((r: { key: string }) => r.key)).toEqual(['revenue', 'plan_revenue', 'personnel', 'material']);
  });

  it('GoBD-Export je Mandant und Einstellungen', async () => {
    const csv = (await call('EH', 'GET', `/gobd-export.csv?year=${year}`)).body;
    expect(csv).toContain(`RE-${year}-0001`);
    expect(csv).toContain('storniert');
    expect((await call('TW', 'PUT', '/settings/billing', { invoiceApprovalLimitCents: 1 })).statusCode).toBe(403);
    expect((await call('MH', 'PUT', '/settings/billing', { invoiceApprovalLimitCents: 6_000_000, levels: [{ level: 1, daysAfterPrevious: 10, feeCents: 0 }] })).statusCode).toBe(200);
    expect((await call('MH', 'GET', '/settings/dunning')).json()).toMatchObject({ invoiceApprovalLimitCents: 6_000_000, levels: expect.arrayContaining([expect.objectContaining({ level: 1, daysAfterPrevious: 10 })]) });
  });
});
