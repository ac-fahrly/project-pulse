/**
 * 9.4 Liquiditätsplan: Monatsmatrix nach Zahlungen (brutto) mit Startwert aus dem letzten Kontostand (7.3), oder nach
 * Bezugszeitraum (Controlling-Sicht, netto). Ist = abgelaufene Monate, Plan = ab dem laufenden Monat.
 *
 * Einzahlungen: Ist aus Zahlungseingängen; Plan aus offenen Posten (Fälligkeit, Überfälliges im laufenden Monat) und
 * Forecast-Rechnungen netto × (1 + USt-Satz des Projekts) um das Zahlungsziel verschoben (im laufenden Monat abzüglich bereits gestellter
 * Rechnungen). Auszahlungen: Lohnkosten (fortgeschrieben), Kostenbuchungen und freigegebene Eingangsrechnungen der
 * Nachunternehmer (5.4.3) brutto nach Fälligkeit bzw. Zahlung (ohne kalkulatorische),
 * Umsatzsteuer-Zahllast nach Soll-/Ist-Versteuerung, Voranmeldungszeitraum, Dauerfristverlängerung, Sondervorauszahlung.
 * Filter (Team, OE, Projektleiter, Status) wirken auf projektbezogene Zeilen; Bürozeilen nur ohne Filter.
 */
import { schema, inSeries, type Db } from '@pulse/db';
import {
  addMonths,
  Decimal,
  grossOf,
  isoDate,
  monthStart,
  paymentMonth,
  roundToCents,
  salaryPostings,
  vatDueMonth,
  versionAt,
  type IsoDate,
  type VatSettings,
} from '@pulse/domain';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate } from '../context';
import { latestBalances, loadInvoiceStates } from '../lib/billing';
import { loadProjectScope, projectPlacement, projectTarget } from '../lib/projects';
import { loadForecasts } from '../lib/targets';

const Query = z.object({
  from: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  months: z.coerce.number().int().min(3).max(36).default(12),
  view: z.enum(['payments', 'accrual']).default('payments'),
  teamId: z.uuid().optional(),
  orgUnitId: z.uuid().optional(),
  managerId: z.uuid().optional(),
  status: z.string().optional(),
});

interface Row {
  key: string;
  label: string;
  group: 'in' | 'out' | 'result';
  values: number[];
}

export async function liquidityRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  app.get('/liquidity', async (req) => {
    req.auth.requireAnywhere('reports.view');
    const q = Query.parse(req.query);
    return req.auth.db(async (tx) => {
      const today = req.auth.today;
      const current = monthStart(today);
      const from = q.from ? isoDate(`${q.from}-01`) : addMonths(current, -3);
      const months = Array.from({ length: q.months }, (_, i) => addMonths(from, i));
      const last = months.at(-1)!;
      const idx = (m: string) => months.indexOf(monthStart(isoDate(m.slice(0, 10))));
      const scope = await loadProjectScope(tx);
      const officeVisible = req.auth.can('reports.view', {});
      const filtered = !!(q.teamId || q.orgUnitId || q.managerId || q.status);
      const showOffice = officeVisible && !filtered;

      const [projects, payments, allocations, salaries, costs, revenuePostings, invoices, clients, [o]] = await inSeries(
        () => tx.select({ id: schema.project.id, status: schema.project.status, clientAddressId: schema.project.clientAddressId, vatRatePct: schema.project.vatRatePct }).from(schema.project),
        () => tx.select().from(schema.payment),
        () => tx.select({ paymentId: schema.paymentAllocation.paymentId, invoiceId: schema.paymentAllocation.invoiceId, amountCents: schema.paymentAllocation.amountCents }).from(schema.paymentAllocation),
        () => tx.select().from(schema.salaryPeriod),
        () =>
          tx
            .select({
              date: schema.posting.date,
              month: schema.posting.month,
              projectId: schema.posting.projectId,
              amountCents: schema.posting.amountCents,
              isImputed: schema.posting.isImputed,
              isPlanned: schema.posting.isPlanned,
              vat: schema.costBooking.vatRatePct,
              dueDate: schema.costBooking.dueDate,
            })
            .from(schema.posting)
            .innerJoin(schema.costBooking, eq(schema.costBooking.id, schema.posting.sourceId))
            .where(eq(schema.posting.sourceType, 'cost_booking'))
            // 5.4.3: freigegebene Eingangsrechnungen mit Fälligkeit (bezahlt: Zahlungsdatum) in die Auszahlungen
            .then(async (rows) => [
              ...rows,
              ...(
                await tx
                  .select({
                    date: schema.posting.date,
                    month: schema.posting.month,
                    projectId: schema.posting.projectId,
                    amountCents: schema.posting.amountCents,
                    isImputed: schema.posting.isImputed,
                    isPlanned: schema.posting.isPlanned,
                    vat: schema.incomingInvoice.vatRatePct,
                    dueDate: schema.incomingInvoice.dueDate,
                    paidOn: schema.incomingInvoice.paidOn,
                  })
                  .from(schema.posting)
                  .innerJoin(schema.incomingInvoice, eq(schema.incomingInvoice.id, schema.posting.sourceId))
                  .where(eq(schema.posting.sourceType, 'incoming_invoice'))
              ).map(({ paidOn, ...r }) => ({ ...r, dueDate: paidOn ?? r.dueDate })),
            ]),
        () => tx.select({ projectId: schema.posting.projectId, date: schema.posting.date, amountCents: schema.posting.amountCents }).from(schema.posting).where(eq(schema.posting.sourceType, 'invoice')),
        () => tx.select().from(schema.invoice).where(sql`${schema.invoice.status} in ('released','cancelled')`),
        () => tx.select({ id: schema.address.id, term: schema.address.paymentTermDays }).from(schema.address),
        () => tx.select().from(schema.tenantOptions),
      );

      // Projektfilter und Sichtbarkeit
      const includeProject = (projectId: string | null, d: IsoDate) => {
        if (!projectId) return showOffice;
        const t = projectTarget(scope, projectId, d);
        if (!req.auth.can('reports.view', t)) return false;
        const p = projectPlacement(scope, projectId, d);
        if (q.teamId && p.team?.id !== q.teamId) return false;
        if (q.orgUnitId && !p.orgUnitPath.includes(q.orgUnitId)) return false;
        if (q.managerId && p.managerId !== q.managerId) return false;
        if (q.status && projects.find((x) => x.id === projectId)?.status !== q.status) return false;
        return true;
      };
      const zeros = () => months.map(() => 0);
      const addTo = (arr: number[], m: string, v: number) => {
        const i = idx(m);
        if (i >= 0) arr[i]! += v;
      };
      const termOf = (projectId: string) => clients.find((c) => c.id === projects.find((p) => p.id === projectId)?.clientAddressId)?.term ?? 30;
      const vat: VatSettings = { taxation: (o?.vatTaxation as 'accrual' | 'cash') ?? 'accrual', period: (o?.vatPeriod as 'month' | 'quarter') ?? 'month', extension: o?.vatExtension ?? false };
      const forecasts = await loadForecasts(tx);
      const invoicedThisMonth = new Map<string, number>();
      for (const i of invoices) if (monthStart(isoDate(i.invoiceDate)) === current) invoicedThisMonth.set(i.projectId, (invoicedThisMonth.get(i.projectId) ?? 0) + i.netCents);

      if (q.view === 'accrual') {
        // Controlling-Sicht: netto nach Bezugszeitraum
        const revenue = zeros();
        const planRevenue = zeros();
        const personnel = zeros();
        const material = zeros();
        for (const r of revenuePostings) if (includeProject(r.projectId, isoDate(r.date))) addTo(revenue, r.date, r.amountCents);
        for (const [pid, versions] of forecasts) {
          const v = versionAt(versions, today);
          if (!v) continue;
          for (const [m, amount] of Object.entries(v.lines)) {
            if (m < current || !includeProject(pid, isoDate(m))) continue;
            addTo(planRevenue, m, m === current ? Math.max(0, amount - (invoicedThisMonth.get(pid) ?? 0)) : amount);
          }
        }
        if (showOffice) {
          for (const p of salaryPostings(salaries.map((s) => ({ ...s, validFrom: isoDate(s.validFrom), validTo: s.validTo ? isoDate(s.validTo) : null })), last)) addTo(personnel, p.month, p.amountCents);
        }
        for (const c of costs) if ((!c.isPlanned || c.month >= current) && includeProject(c.projectId, isoDate(c.date))) addTo(material, c.month, c.amountCents);
        const rows: Row[] = [
          { key: 'revenue', label: 'Umsatz (Rechnungen, netto)', group: 'in', values: revenue },
          { key: 'plan_revenue', label: 'geplanter Umsatz (Forecast, netto)', group: 'in', values: planRevenue },
          ...(showOffice ? [{ key: 'personnel', label: 'Personalkosten', group: 'out' as const, values: personnel }] : []),
          { key: 'material', label: showOffice ? 'Sach- und Projektkosten (inkl. kalkulatorisch)' : 'Projektkosten', group: 'out', values: material },
        ];
        const result = months.map((_, i) => rows.reduce((s, r) => s + r.values[i]!, 0));
        return { view: q.view, months, current, filtered, showOffice, rows, result, balance: null, startBalance: null };
      }

      // Liquidität nach Zahlungen (brutto)
      const inIst = zeros();
      const inOpen = zeros();
      const inForecast = zeros();
      const outPersonnel = zeros();
      const outCosts = zeros();
      const outVat = zeros();
      const outSpecial = zeros();
      const invoiceProject = new Map(invoices.map((i) => [i.id, i.projectId]));
      for (const p of payments) {
        // Ist bis heute, auch im laufenden Monat
        if (p.date > today) continue;
        const allocs = allocations.filter((a) => a.paymentId === p.id);
        const pid = allocs[0] ? (invoiceProject.get(allocs[0].invoiceId) ?? null) : null;
        if (!includeProject(pid, isoDate(p.date))) continue;
        addTo(inIst, p.date, p.amountCents);
      }
      for (const s of await loadInvoiceStates(tx, today)) {
        if (!s.isOpenItem || s.openCents <= 0 || !includeProject(s.projectId, today)) continue;
        addTo(inOpen, s.dueDate && s.dueDate > current ? s.dueDate : current, s.openCents);
      }
      // Umsatzsteuersatz des Projekts (Entscheidung Phase 7: Standard 19 %, je Projekt änderbar)
      const vatOf = (pid: string) => projects.find((p) => p.id === pid)?.vatRatePct ?? '19';
      const outputVatPlan = zeros();
      for (const [pid, versions] of forecasts) {
        const v = versionAt(versions, today);
        if (!v || !includeProject(pid, today)) continue;
        for (const [m, amount] of Object.entries(v.lines)) {
          if (m < current) continue;
          const net = m === current ? Math.max(0, amount - (invoicedThisMonth.get(pid) ?? 0)) : amount;
          const pm = paymentMonth(isoDate(m), termOf(pid));
          const gross = grossOf(net, vatOf(pid));
          addTo(inForecast, pm < current ? current : pm, gross);
          addTo(outputVatPlan, vat.taxation === 'accrual' ? m : pm, gross - net);
        }
      }
      if (showOffice) {
        for (const p of salaryPostings(salaries.map((s) => ({ ...s, validFrom: isoDate(s.validFrom), validTo: s.validTo ? isoDate(s.validTo) : null })), last)) addTo(outPersonnel, p.month, p.amountCents);
      }
      const inputVat = new Map<string, number>();
      for (const c of costs) {
        if (c.isImputed || (c.isPlanned && c.month < current)) continue;
        if (!includeProject(c.projectId, isoDate(c.date))) continue;
        const gross = grossOf(c.amountCents, c.vat ?? '0');
        const payDate = c.dueDate && c.dueDate > c.date ? c.dueDate : c.date;
        addTo(outCosts, payDate, gross);
        const vm = monthStart(isoDate(c.date));
        inputVat.set(vm, (inputVat.get(vm) ?? 0) + (gross - c.amountCents));
      }
      if (showOffice) {
        // Umsatzsteuer-Zahllast je Monat (Soll: nach Rechnungsdatum, Ist: nach Zahlungseingang), fällig nach vatDueMonth
        const liability = new Map<string, number>();
        const addL = (m: IsoDate, v: number) => liability.set(m, (liability.get(m) ?? 0) + v);
        if (vat.taxation === 'accrual') for (const i of invoices) addL(monthStart(isoDate(i.invoiceDate)), i.vatCents);
        else
          for (const p of payments) {
            const a = allocations.filter((x) => x.paymentId === p.id);
            for (const x of a) {
              const inv = invoices.find((i) => i.id === x.invoiceId);
              if (inv && inv.grossCents !== 0) addL(monthStart(isoDate(p.date)), roundToCents(new Decimal(x.amountCents).times(inv.vatCents).dividedBy(inv.grossCents)));
            }
          }
        for (const [m, v] of inputVat) addL(isoDate(m), v);
        months.forEach((m, i) => (m >= current ? (liability.set(m, (liability.get(m) ?? 0) + outputVatPlan[i]!)) : null));
        for (const [m, v] of liability) {
          const due = vatDueMonth(isoDate(m), vat);
          if (due < current && m < addMonths(current, -2)) continue;
          addTo(outVat, due < current ? current : due, -v);
        }
        const special = o?.vatSpecialPrepaymentCents ?? 0;
        if (vat.extension && vat.period === 'month' && special > 0) {
          for (const m of months) {
            if (m.slice(5, 7) !== '02') continue;
            // Zahlung der neuen Sondervorauszahlung; die des Vorjahres wird mit der Dezember-Voranmeldung verrechnet
            // (bei Dauerfristverlängerung ebenfalls im Februar fällig)
            outSpecial[months.indexOf(m)] = -special;
            outVat[months.indexOf(m)]! += special;
          }
        }
      }
      // Ist-Auszahlungen vergangener Monate stehen nur als Kosten fest (keine Bankumsätze vor CAMT-Import, Phase 8)
      const rows: Row[] = [
        { key: 'in_actual', label: 'Zahlungseingänge (Ist)', group: 'in', values: inIst },
        { key: 'in_open', label: 'offene Posten (nach Fälligkeit)', group: 'in', values: inOpen },
        { key: 'in_forecast', label: 'Forecast-Rechnungen (brutto, + Zahlungsziel)', group: 'in', values: inForecast },
        ...(showOffice ? [{ key: 'out_personnel', label: 'Personal (Gehalt + Soziallasten)', group: 'out' as const, values: outPersonnel }] : []),
        { key: 'out_costs', label: showOffice ? 'Sach- und Projektkosten (brutto)' : 'Projektkosten (brutto)', group: 'out', values: outCosts },
        ...(showOffice ? [{ key: 'out_vat', label: 'Umsatzsteuer-Zahllast', group: 'out' as const, values: outVat }] : []),
        ...(showOffice && outSpecial.some((v) => v !== 0) ? [{ key: 'out_special', label: 'USt-Sondervorauszahlung', group: 'out' as const, values: outSpecial }] : []),
      ];
      const net = months.map((_, i) => rows.reduce((s, r) => s + r.values[i]!, 0));
      const balances = showOffice ? await latestBalances(tx) : [];
      const start = balances.length ? { cents: balances.reduce((s, b) => s + b.balanceCents, 0), date: balances.reduce((m, b) => (b.date > m ? b.date : m), balances[0]!.date) } : null;
      // Kontostand Monatsende ab dem Monat des Startwerts: Startwert + Plan-Bewegungen dieses Monats (ab Stichtag) + Folgemonate
      let running: number | null = null;
      const balance = months.map((m, i) => {
        if (!start) return null;
        const sm = monthStart(isoDate(start.date));
        if (m < sm) return null;
        if (running === null) running = start.cents + (m >= current ? net[i]! - inIst[i]! : 0);
        else running += net[i]!;
        return running;
      });
      return { view: q.view, months, current, filtered, showOffice, rows, result: net, balance, startBalance: start };
    });
  });
}
