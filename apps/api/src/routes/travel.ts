/**
 * 6.4 Reise- und Nebenkosten (Phase 8 / Punkt 5a): Reisen und Monatsabrechnungen mit Positionen, Verpflegungspauschale
 * automatisch aus Abreise, Rückkehr und Zielland, Belege (document owner `travel_item`), Einreichen → Freigabe durch den
 * Teamleiter („Reisekosten freigeben“, nie der Mitarbeiter selbst) → Buchung ins Hauptbuch (source `travel`).
 * Stammdaten (2.4): Fahrzeugstamm, Länderliste (Pauschalen je Land, CSV-Import), Kostenart je Art – pflegen mit
 * „Stammdaten pflegen“.
 */
import { schema, inSeries, type Db, type Tx } from '@pulse/db';
import {
  canChangeTravelStatus,
  datevBuchungsstapel,
  payrollCsv,
  taxSplit,
  toLatin1,
  travelExportErrors,
  TRAVEL_ITEM_KIND_LABELS,
  type TravelExportSettings,
  isoDate,
  monthStart,
  parseCsv,
  parseTravelRateCsv,
  perDiemAmount,
  perDiemDays,
  TRAVEL_COST_KEYS,
  TRAVEL_DEFAULT_COST_NUMBER,
  TRAVEL_ITEM_KINDS,
  TRAVEL_STATUS_LABELS,
  travelCostKey,
  travelItemAmounts,
  travelItemErrors,
  travelPostings,
  travelRateAt,
  type IsoDate,
  type Target,
  type TravelCostKey,
  type TravelItemKind,
  type TravelRateRow,
  type TravelStatus,
} from '@pulse/domain';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { employeeTarget, loadOrg, loadTeamAssignments, teamAt, type OrgSnapshot } from '../lib/org';
import { conflictFrom, IdParams, sentFields, zDate, zText } from '../lib/validation';

type Report = typeof schema.travelReport.$inferSelect;
type Item = typeof schema.travelItem.$inferSelect;
type Vehicle = typeof schema.vehicle.$inferSelect;

const zLocal = z.string().regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/, 'Datum und Uhrzeit (JJJJ-MM-TT HH:MM)').transform((v) => `${v.slice(0, 10)} ${v.slice(11, 16)}`);
const zCountry = z.string().regex(/^[A-Z]{2}$/, 'Länderkürzel mit zwei Buchstaben');
const zPct = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,2}(\.\d{1,2})?$/.test(v), 'Prozentsatz ungültig');
const local = (v: string | null) => (v ? v.slice(0, 16).replace(' ', 'T') : null);

const ReportBody = z
  .object({
    kind: z.enum(['trip', 'month']),
    title: z.string().trim().min(1, 'Pflichtfeld').max(200),
    month: zDate.nullable().default(null),
    departureAt: zLocal.nullable().default(null),
    returnAt: zLocal.nullable().default(null),
    country: zCountry.default('DE'),
    destination: zText(200),
    projectId: z.uuid().nullable().default(null),
    phaseId: z.uuid().nullable().default(null),
    orgUnitId: z.uuid().nullable().default(null),
  })
  .strict();

const ItemBody = z
  .object({
    date: zDate,
    kind: z.enum(TRAVEL_ITEM_KINDS),
    description: z.string().max(500).default(''),
    projectId: z.uuid().nullable().default(null),
    phaseId: z.uuid().nullable().default(null),
    orgUnitId: z.uuid().nullable().default(null),
    vehicleId: z.uuid().nullable().default(null),
    kmStart: z.number().int().min(0).max(10_000_000).nullable().default(null),
    kmEnd: z.number().int().min(0).max(10_000_000).nullable().default(null),
    km: z.number().int().min(0).max(100_000).nullable().default(null),
    quantity: z
      .union([z.string(), z.number()])
      .transform((v) => String(v).replace(',', '.'))
      .refine((v) => /^\d{1,9}(\.\d{1,3})?$/.test(v), 'Menge ungültig')
      .nullable()
      .default(null),
    unitPriceCents: z.number().int().min(0).max(100_000_000).nullable().default(null),
    amountCents: z.number().int().min(0).max(100_000_000).nullable().default(null),
    vatRatePct: zPct.default('0'),
    breakfast: z.boolean().default(false),
    lunch: z.boolean().default(false),
    dinner: z.boolean().default(false),
    overnightFlat: z.boolean().default(false),
    billable: z.boolean().default(false),
  })
  .strict();

/* Hilfsfunktionen -------------------------------------------------------------------------------------- */

async function loadRates(tx: Tx): Promise<TravelRateRow[]> {
  const rows = await tx.select().from(schema.travelRate);
  return rows.map((r) => ({ country: r.country, validFrom: isoDate(r.validFrom), fullDayCents: r.fullDayCents, partialDayCents: r.partialDayCents, overnightCents: r.overnightCents }));
}

interface Ctx {
  org: OrgSnapshot;
  assignments: Awaited<ReturnType<typeof loadTeamAssignments>>;
}
async function loadCtx(tx: Tx): Promise<Ctx> {
  const [org, assignments] = await inSeries(() => loadOrg(tx), () => loadTeamAssignments(tx));
  return { org, assignments };
}

function empTarget(ctx: Ctx, emp: typeof schema.employee.$inferSelect, date: IsoDate): Target {
  return employeeTarget(ctx.org, emp, ctx.assignments.get(emp.id), date);
}

/** OE des Mitarbeiters zum Datum (über das Team „gültig ab“) */
function empOrgUnit(ctx: Ctx, employeeId: string, date: IsoDate): string | null {
  const teamId = teamAt(ctx.assignments.get(employeeId), date);
  return ctx.org.teams.find((t) => t.id === teamId)?.orgUnitId ?? null;
}

async function ownEmployee(req: FastifyRequest, tx: Tx) {
  const [emp] = await tx.select().from(schema.employee).where(eq(schema.employee.userId, req.auth.userId));
  if (!emp) throw new HttpError(404, 'not_found', 'Zu Ihrem Login gibt es in dieser Firma keinen Mitarbeiter-Datensatz.');
  return emp;
}

type Mode = 'view' | 'edit' | 'approve';
/** Sicht: eigene Reisen oder „Reisekosten freigeben“ im Geltungsbereich; ändern nur eigene Entwürfe; freigeben nie eigene. */
export async function reportAccess(req: FastifyRequest, tx: Tx, id: string, mode: Mode) {
  const [report] = await tx.select().from(schema.travelReport).where(eq(schema.travelReport.id, id));
  if (!report) throw new HttpError(404, 'not_found', 'Reise nicht gefunden.');
  const [emp] = await tx.select().from(schema.employee).where(eq(schema.employee.id, report.employeeId));
  const ctx = await loadCtx(tx);
  const target = empTarget(ctx, emp!, req.auth.today);
  const own = emp!.userId === req.auth.userId;
  const canApprove = !own && req.auth.can('travel.approve', target);
  // Punkt 5b: die Verwaltung („Reisekosten verwalten“) sieht alle Reisen im Geltungsbereich
  const canManage = req.auth.can('travel.manage', target);
  if (!own && !canApprove && !canManage) throw new HttpError(404, 'not_found', 'Reise nicht gefunden.');
  if (mode === 'edit') {
    if (!own) throw new HttpError(403, 'forbidden', 'Nur der Mitarbeiter selbst erfasst seine Reisekosten.');
    if (report.status !== 'draft') throw new HttpError(409, 'conflict', `Die Abrechnung ist ${TRAVEL_STATUS_LABELS[report.status as TravelStatus]} und nicht mehr änderbar.`);
  }
  if (mode === 'approve' && !canApprove) throw new HttpError(403, 'forbidden', own ? 'Eigene Reisekosten gibt ein anderer frei.' : 'Keine Berechtigung zur Freigabe.');
  return { report, emp: emp!, ctx, own, canApprove, canManage };
}

async function validateCenter(tx: Tx, c: { projectId: string | null; phaseId: string | null; orgUnitId: string | null }) {
  if (c.projectId && c.orgUnitId) throw new HttpError(400, 'validation', 'Entweder Projekt oder Organisationseinheit.');
  if (c.phaseId && !c.projectId) throw new HttpError(400, 'validation', 'Eine Phase gehört zu einem Projekt.');
  if (c.phaseId) {
    const [ph] = await tx.select({ projectId: schema.phase.projectId }).from(schema.phase).where(eq(schema.phase.id, c.phaseId));
    if (!ph || ph.projectId !== c.projectId) throw new HttpError(400, 'validation', 'Die Phase gehört nicht zum Projekt.');
  }
}

/** Beträge einer Position aus Fahrzeug und Länderliste */
function amountsOf(item: Pick<Item, 'kind' | 'date' | 'km' | 'kmStart' | 'kmEnd' | 'quantity' | 'unitPriceCents' | 'amountCents' | 'vatRatePct' | 'overnightFlat' | 'vehicleId'>, report: Report, vehicles: readonly Vehicle[], rates: readonly TravelRateRow[]) {
  const v = item.vehicleId ? vehicles.find((x) => x.id === item.vehicleId) : null;
  const rate = travelRateAt(rates, report.country, isoDate(item.date));
  return travelItemAmounts(
    { ...item, kind: item.kind as TravelItemKind, date: isoDate(item.date) },
    { vehicleKind: (v?.kind as 'private' | 'company' | undefined) ?? null, kmRateCents: v?.kmRateCents, overnightCents: rate?.overnightCents ?? 0 },
  );
}

/**
 * Verpflegungspauschalen einer Reise abgleichen: je Tag eine Position (gestellte Mahlzeiten bleiben je Datum erhalten),
 * Beträge neu rechnen. Monatsabrechnungen haben keine automatische Pauschale.
 */
async function syncPerDiem(tx: Tx, tenantId: string, report: Report, rates: readonly TravelRateRow[]) {
  const existing = await tx.select().from(schema.travelItem).where(and(eq(schema.travelItem.reportId, report.id), eq(schema.travelItem.kind, 'per_diem')));
  if (report.kind !== 'trip' || !report.departureAt || !report.returnAt) {
    if (existing.length) await tx.delete(schema.travelItem).where(inArray(schema.travelItem.id, existing.map((e) => e.id)));
    return { missingRate: false };
  }
  const { days, missingRate } = perDiemDays({ departure: local(report.departureAt)!, return: local(report.returnAt)!, country: report.country }, rates);
  const keep = new Set(days.map((d) => d.date));
  const drop = existing.filter((e) => !keep.has(isoDate(e.date)));
  if (drop.length) await tx.delete(schema.travelItem).where(inArray(schema.travelItem.id, drop.map((e) => e.id)));
  for (const [i, d] of days.entries()) {
    const cur = existing.find((e) => isoDate(e.date) === d.date);
    const meals = cur ?? { breakfast: false, lunch: false, dinner: false };
    const amount = perDiemAmount(d, meals, rates, report.country);
    const description = `${d.kind === 'full' ? 'ganzer Tag (24 h)' : 'An-/Abreisetag bzw. über 8 h'} · ${report.country}`;
    if (cur) await tx.update(schema.travelItem).set({ amountCents: amount, description, sort: -100 + i }).where(eq(schema.travelItem.id, cur.id));
    else await tx.insert(schema.travelItem).values({ tenantId, reportId: report.id, date: d.date, kind: 'per_diem', description, amountCents: amount, sort: -100 + i });
  }
  return { missingRate };
}

/** Kostenart je Reisekostenart: Mandanten-Einstellung, sonst Vorgabe aus dem Kostenrahmen (2400 bzw. 2300). */
async function costTypeMap(tx: Tx): Promise<Record<TravelCostKey, string | null>> {
  const [[opt], types] = await inSeries(
    () => tx.select({ m: schema.tenantOptions.travelCostTypes }).from(schema.tenantOptions),
    () => tx.select({ id: schema.costType.id, number: schema.costType.templateNumber }).from(schema.costType),
  );
  const custom = (opt?.m ?? {}) as Partial<Record<TravelCostKey, string>>;
  return Object.fromEntries(TRAVEL_COST_KEYS.map((k) => [k, custom[k] ?? types.find((t) => t.number === TRAVEL_DEFAULT_COST_NUMBER[k])?.id ?? null])) as Record<TravelCostKey, string | null>;
}

/** Belegnummer der Abrechnung (Belegfeld 1 im DATEV-Export, Abrechnungsbeleg): RK-<Kürzel>-<JJJJMMTT des Beginns> */
function receiptNo(r: Report, emp: { shortcode: string }) {
  const start = r.kind === 'month' ? r.month! : r.departureAt!.slice(0, 10);
  return `RK-${emp.shortcode}-${start.replace(/-/g, '')}`;
}

/** Abrechnungsmonat für die Lohn-CSV: Monat der Monatsabrechnung bzw. der Rückkehr */
const reportMonth = (r: Report) => monthStart(isoDate(r.kind === 'month' ? r.month! : r.returnAt!.slice(0, 10)));

const zExportSettings = z
  .object({
    consultantNo: z.string().trim().max(7).nullable().optional(),
    clientNo: z.string().trim().max(5).nullable().optional(),
    accountLength: z.number().int().min(4).max(8).nullable().optional(),
    fiscalYearStart: z.string().regex(/^\d{2}-\d{2}$/).nullable().optional(),
    accounts: z.record(z.enum(TRAVEL_COST_KEYS as [TravelCostKey, ...TravelCostKey[]]), z.string().trim().regex(/^\d{1,9}$/, 'Konto: nur Ziffern')).nullable().optional(),
    offsetAccount: z.string().trim().regex(/^\d{1,9}$/, 'Konto: nur Ziffern').nullable().optional(),
    payrollTaxFree: z.string().trim().max(20).nullable().optional(),
    payrollTaxable: z.string().trim().max(20).nullable().optional(),
  })
  .strict();

async function exportSettings(tx: Tx): Promise<TravelExportSettings> {
  const [o] = await tx.select({ s: schema.tenantOptions.travelExport }).from(schema.tenantOptions);
  return (o?.s ?? {}) as TravelExportSettings;
}

/**
 * 7.1 Übernahme in die Nebenkosten: weiterberechenbare Positionen freigegebener Reisen eines Projekts mit Nettobetrag;
 * `invoiceId` zeigt eine bestehende Übernahme (gegen Doppelabrechnung).
 */
export async function billableTravelItems(tx: Tx, projectId: string) {
  const [items, reports, vehicles, rates, emps] = await inSeries(
    () => tx.select().from(schema.travelItem).where(eq(schema.travelItem.billable, true)),
    () => tx.select().from(schema.travelReport).where(inArray(schema.travelReport.status, ['approved', 'reimbursed'])),
    () => tx.select().from(schema.vehicle),
    () => loadRates(tx),
    () => tx.select({ id: schema.employee.id, shortcode: schema.employee.shortcode }).from(schema.employee),
  );
  const out = [];
  for (const i of items) {
    const r = reports.find((x) => x.id === i.reportId);
    if (!r) continue;
    if ((i.projectId ?? (i.orgUnitId ? null : r.projectId)) !== projectId) continue;
    const a = amountsOf(i, r, vehicles, rates);
    out.push({
      id: i.id,
      date: isoDate(i.date),
      kind: i.kind as TravelItemKind,
      description: i.description,
      phaseId: i.projectId ? i.phaseId : r.phaseId,
      netCents: a.netCents,
      invoiceId: i.invoiceId,
      employee: emps.find((e) => e.id === r.employeeId)?.shortcode ?? '',
      reportTitle: r.title,
    });
  }
  return out.sort((x, y) => (x.date < y.date ? -1 : 1));
}

async function detail(req: FastifyRequest, tx: Tx, id: string) {
  const a = await reportAccess(req, tx, id, 'view');
  const r = a.report;
  const [items, vehicles, rates, projects, units, docs] = await inSeries(
    () => tx.select().from(schema.travelItem).where(eq(schema.travelItem.reportId, id)).orderBy(asc(schema.travelItem.date), asc(schema.travelItem.sort), asc(schema.travelItem.createdAt)),
    () => tx.select().from(schema.vehicle),
    () => loadRates(tx),
    () => tx.select({ id: schema.project.id, number: schema.project.number, name: schema.project.name }).from(schema.project),
    () => tx.select({ id: schema.orgUnit.id, name: schema.orgUnit.name }).from(schema.orgUnit),
    () =>
      tx
        .select({ id: schema.document.id, ownerId: schema.document.ownerId, fileName: schema.document.fileName, mimeType: schema.document.mimeType, sizeBytes: schema.document.sizeBytes, lockedAt: schema.document.lockedAt, createdAt: schema.document.createdAt })
        .from(schema.document)
        .where(eq(schema.document.ownerType, 'travel_item')),
  );
  const phaseIds = [...new Set([r.phaseId, ...items.map((i) => i.phaseId)].filter((x): x is string => !!x))];
  const phases = phaseIds.length ? await tx.select({ id: schema.phase.id, code: schema.phase.code, name: schema.phase.name }).from(schema.phase).where(inArray(schema.phase.id, phaseIds)) : [];
  const centerLabel = (c: { projectId: string | null; phaseId: string | null; orgUnitId: string | null }) => {
    if (c.projectId) {
      const p = projects.find((x) => x.id === c.projectId);
      const ph = phases.find((x) => x.id === c.phaseId);
      return [p ? `${p.number} ${p.name}` : '?', ph ? [ph.code, ph.name].filter(Boolean).join(' ') : null].filter(Boolean).join(' · ');
    }
    if (c.orgUnitId) return units.find((u) => u.id === c.orgUnitId)?.name ?? '?';
    return null;
  };
  const rows = items.map((i) => {
    const amounts = amountsOf(i, r, vehicles, rates);
    const v = vehicles.find((x) => x.id === i.vehicleId);
    return {
      ...i,
      date: isoDate(i.date),
      ...amounts,
      vehicleName: v ? [v.name, v.plate].filter(Boolean).join(' · ') : null,
      vehicleKind: v?.kind ?? null,
      center: centerLabel(i),
      errors: travelItemErrors({ ...i, kind: i.kind as TravelItemKind, date: isoDate(i.date) }, { vehicleKind: (v?.kind as 'private' | 'company' | undefined) ?? null }),
      documents: docs.filter((d) => d.ownerId === i.id),
    };
  });
  const missingRate =
    r.kind === 'trip' && !!r.departureAt && !!r.returnAt && perDiemDays({ departure: local(r.departureAt)!, return: local(r.returnAt)!, country: r.country }, rates).missingRate;
  const userName = async (uid: string | null) => {
    if (!uid) return null;
    const [u] = await tx.select({ name: schema.userAccount.displayName }).from(schema.userAccount).where(eq(schema.userAccount.id, uid));
    return u?.name ?? null;
  };
  return {
    report: {
      ...r,
      departureAt: local(r.departureAt),
      returnAt: local(r.returnAt),
      statusLabel: TRAVEL_STATUS_LABELS[r.status as TravelStatus],
      center: centerLabel(r),
      approvedByName: await userName(r.approvedBy),
      reimbursedByName: await userName(r.reimbursedBy),
      receiptNo: receiptNo(r, a.emp),
    },
    employee: { id: a.emp.id, name: [a.emp.firstName, a.emp.lastName].filter(Boolean).join(' '), shortcode: a.emp.shortcode, personnelNo: a.emp.personnelNo },
    items: rows,
    totals: {
      reimburseCents: rows.reduce((s, x) => s + x.reimburseCents, 0),
      grossCents: rows.reduce((s, x) => s + x.grossCents, 0),
      netCents: rows.reduce((s, x) => s + x.netCents, 0),
    },
    missingRate,
    canEdit: a.own && r.status === 'draft',
    canApprove: a.canApprove && r.status === 'submitted',
    canReimburse: a.canManage && r.status === 'approved',
  };
}

/* Routen ------------------------------------------------------------------------------------------------- */

export async function travelRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /* Fahrzeugstamm (2.4) */
  const VehicleBody = z
    .object({
      name: z.string().trim().min(1, 'Pflichtfeld').max(100),
      plate: zText(20),
      kind: z.enum(['private', 'company']),
      employeeId: z.uuid().nullable().default(null),
      kmRateCents: z.number().int().min(0).max(1000).default(30),
      active: z.boolean().default(true),
    })
    .strict();
  app.get('/travel/vehicles', async (req) => req.auth.db((tx) => tx.select().from(schema.vehicle).orderBy(asc(schema.vehicle.name))));
  app.post('/travel/vehicles', async (req) => {
    req.auth.require('master.edit', {});
    const body = VehicleBody.parse(req.body);
    return req.auth.db(async (tx) => (await tx.insert(schema.vehicle).values({ ...body, tenantId: req.auth.tenantId }).returning({ id: schema.vehicle.id }))[0]);
  });
  app.patch('/travel/vehicles/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    const body = sentFields(VehicleBody.partial().strict().parse(req.body), req.body);
    return req.auth.db(async (tx) => {
      await tx.update(schema.vehicle).set(body).where(eq(schema.vehicle.id, id));
      return { ok: true };
    });
  });
  app.delete('/travel/vehicles/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      try {
        await tx.delete(schema.vehicle).where(eq(schema.vehicle.id, id));
      } catch (e) {
        conflictFrom(e, {});
      }
      return { ok: true };
    });
  });

  /* Länderliste (2.4) */
  const RateBody = z
    .object({
      country: zCountry,
      validFrom: zDate,
      fullDayCents: z.number().int().min(0).max(100_000),
      partialDayCents: z.number().int().min(0).max(100_000),
      overnightCents: z.number().int().min(0).max(1_000_000).default(0),
    })
    .strict();
  const RATE_CONFLICT = { travel_rate_uq: 'Für dieses Land gibt es ab dem Datum bereits Sätze.' };
  app.get('/travel/rates', async (req) =>
    req.auth.db((tx) => tx.select().from(schema.travelRate).orderBy(asc(schema.travelRate.country), desc(schema.travelRate.validFrom))),
  );
  app.post('/travel/rates', async (req) => {
    req.auth.require('master.edit', {});
    const body = RateBody.parse(req.body);
    return req.auth.db(async (tx) => {
      try {
        return (await tx.insert(schema.travelRate).values({ ...body, tenantId: req.auth.tenantId, checked: true }).returning({ id: schema.travelRate.id }))[0];
      } catch (e) {
        conflictFrom(e, RATE_CONFLICT);
      }
    });
  });
  app.patch('/travel/rates/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    const body = sentFields(RateBody.partial().extend({ checked: z.boolean().optional() }).strict().parse(req.body), req.body);
    return req.auth.db(async (tx) => {
      try {
        // geprüft, sobald jemand die Sätze bearbeitet (sofern nicht ausdrücklich anders angegeben)
        await tx.update(schema.travelRate).set({ checked: true, ...body }).where(eq(schema.travelRate.id, id));
      } catch (e) {
        conflictFrom(e, RATE_CONFLICT);
      }
      return { ok: true };
    });
  });
  app.delete('/travel/rates/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      await tx.delete(schema.travelRate).where(eq(schema.travelRate.id, id));
      return { ok: true };
    });
  });
  /** CSV-Import der BMF-Tabelle: Land; gültig ab; 24 h; An-/Abreisetag; Übernachtung (Euro). Vorhandene Zeilen (Land + Datum) werden ersetzt. */
  app.post('/travel/rates/import', { bodyLimit: 2_000_000 }, async (req) => {
    req.auth.require('master.edit', {});
    const body = z.object({ csv: z.string().max(1_000_000), commit: z.boolean().default(false) }).strict().parse(req.body);
    const parsed = parseTravelRateCsv(parseCsv(body.csv));
    if (!body.commit) return { ...parsed, imported: 0 };
    if (parsed.errors.length) throw new HttpError(400, 'validation', `Die Datei enthält ${parsed.errors.length} fehlerhafte Zeile(n).`);
    return req.auth.db(async (tx) => {
      for (const r of parsed.rates) {
        await tx
          .insert(schema.travelRate)
          .values({ ...r, tenantId: req.auth.tenantId, checked: true })
          .onConflictDoUpdate({ target: [schema.travelRate.tenantId, schema.travelRate.country, schema.travelRate.validFrom], set: { fullDayCents: r.fullDayCents, partialDayCents: r.partialDayCents, overnightCents: r.overnightCents, checked: true } });
      }
      return { rates: [], errors: [], imported: parsed.rates.length };
    });
  });

  /* Kostenart je Art */
  app.get('/travel/cost-types', async (req) => {
    req.auth.require('master.edit', {});
    return req.auth.db(async (tx) => ({ mapping: await costTypeMap(tx) }));
  });
  app.put('/travel/cost-types', async (req) => {
    req.auth.require('master.edit', {});
    const body = z.record(z.enum(TRAVEL_COST_KEYS as [TravelCostKey, ...TravelCostKey[]]), z.uuid()).parse(req.body);
    return req.auth.db(async (tx) => {
      const ids = Object.values(body);
      const found = ids.length ? await tx.select({ id: schema.costType.id }).from(schema.costType).where(inArray(schema.costType.id, ids)) : [];
      if (found.length !== new Set(ids).size) throw new HttpError(400, 'validation', 'Unbekannte Kostenart.');
      await tx
        .insert(schema.tenantOptions)
        .values({ tenantId: req.auth.tenantId, travelCostTypes: body })
        .onConflictDoUpdate({ target: schema.tenantOptions.tenantId, set: { travelCostTypes: body } });
      return { ok: true };
    });
  });

  /* Reisen */
  app.get('/travel/reports', async (req) => {
    const q = z.object({ scope: z.enum(['own', 'approve']).default('own') }).parse(req.query);
    return req.auth.db(async (tx) => {
      const ctx = await loadCtx(tx);
      const [emps, all, items, vehicles, rates] = await inSeries(
        () => tx.select().from(schema.employee),
        () => tx.select().from(schema.travelReport).orderBy(desc(schema.travelReport.createdAt)),
        () => tx.select().from(schema.travelItem),
        () => tx.select().from(schema.vehicle),
        () => loadRates(tx),
      );
      const mine = new Set(emps.filter((e) => e.userId === req.auth.userId).map((e) => e.id));
      const reports = q.scope === 'own' ? all.filter((r) => mine.has(r.employeeId)) : all.filter((r) => r.status === 'submitted').reverse();
      return reports
        .filter((r) => {
          if (q.scope === 'own') return true;
          const e = emps.find((x) => x.id === r.employeeId)!;
          return e.userId !== req.auth.userId && req.auth.can('travel.approve', empTarget(ctx, e, req.auth.today));
        })
        .map((r) => {
          const e = emps.find((x) => x.id === r.employeeId)!;
          const own = items.filter((i) => i.reportId === r.id).map((i) => amountsOf(i, r, vehicles, rates));
          return {
            id: r.id,
            kind: r.kind,
            title: r.title,
            month: r.month,
            departureAt: local(r.departureAt),
            returnAt: local(r.returnAt),
            country: r.country,
            destination: r.destination,
            status: r.status,
            statusLabel: TRAVEL_STATUS_LABELS[r.status as TravelStatus],
            returnComment: r.returnComment,
            submittedAt: r.submittedAt,
            employee: [e.firstName, e.lastName].filter(Boolean).join(' '),
            itemCount: own.length,
            reimburseCents: own.reduce((s, x) => s + x.reimburseCents, 0),
            netCents: own.reduce((s, x) => s + x.netCents, 0),
          };
        });
    });
  });

  app.post('/travel/reports', async (req) => {
    const body = ReportBody.parse(req.body);
    return req.auth.db(async (tx) => {
      req.auth.requireAnywhere('time.own');
      const emp = await ownEmployee(req, tx);
      await validateCenter(tx, body);
      if (body.kind === 'trip' && (!body.departureAt || !body.returnAt || body.returnAt <= body.departureAt)) throw new HttpError(400, 'validation', 'Bitte Abreise und Rückkehr angeben (Rückkehr nach der Abreise).');
      if (body.kind === 'month' && !body.month) throw new HttpError(400, 'validation', 'Bitte den Monat angeben.');
      const [row] = await tx
        .insert(schema.travelReport)
        .values({
          ...body,
          destination: body.destination ?? null,
          month: body.kind === 'month' ? monthStart(isoDate(body.month!)) : null,
          departureAt: body.kind === 'trip' ? body.departureAt : null,
          returnAt: body.kind === 'trip' ? body.returnAt : null,
          tenantId: req.auth.tenantId,
          employeeId: emp.id,
        })
        .returning();
      await syncPerDiem(tx, req.auth.tenantId, row!, await loadRates(tx));
      return { id: row!.id };
    });
  });

  app.get('/travel/reports/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db((tx) => detail(req, tx, id));
  });

  app.patch('/travel/reports/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = sentFields(ReportBody.omit({ kind: true }).partial().strict().parse(req.body), req.body);
    return req.auth.db(async (tx) => {
      const { report } = await reportAccess(req, tx, id, 'edit');
      const next = { ...report, ...body, destination: body.destination === undefined ? report.destination : (body.destination ?? null) };
      await validateCenter(tx, next);
      if (report.kind === 'trip' && (!next.departureAt || !next.returnAt || next.returnAt.slice(0, 16) <= next.departureAt.slice(0, 16))) {
        throw new HttpError(400, 'validation', 'Rückkehr muss nach der Abreise liegen.');
      }
      const set: Partial<Report> = { ...body, destination: next.destination, returnComment: null };
      if (body.month) set.month = monthStart(isoDate(body.month));
      const [fresh] = await tx.update(schema.travelReport).set(set).where(eq(schema.travelReport.id, id)).returning();
      await syncPerDiem(tx, req.auth.tenantId, fresh!, await loadRates(tx));
      return { ok: true };
    });
  });

  app.delete('/travel/reports/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      await reportAccess(req, tx, id, 'edit');
      const items = await tx.select({ id: schema.travelItem.id }).from(schema.travelItem).where(eq(schema.travelItem.reportId, id));
      if (items.length) await tx.delete(schema.document).where(and(eq(schema.document.ownerType, 'travel_item'), inArray(schema.document.ownerId, items.map((i) => i.id))));
      await tx.delete(schema.travelReport).where(eq(schema.travelReport.id, id));
      return { ok: true };
    });
  });

  /* Positionen */
  async function saveItem(req: FastifyRequest, tx: Tx, report: Report, body: z.infer<typeof ItemBody>, itemId?: string) {
    if (body.kind === 'per_diem' && !itemId) throw new HttpError(400, 'validation', 'Verpflegungspauschalen ergeben sich aus Abreise und Rückkehr der Reise.');
    await validateCenter(tx, body);
    const vehicles = await tx.select().from(schema.vehicle);
    const v = body.vehicleId ? vehicles.find((x) => x.id === body.vehicleId) : null;
    if (body.vehicleId && !v) throw new HttpError(404, 'not_found', 'Fahrzeug nicht gefunden.');
    const errors = travelItemErrors({ ...body, date: isoDate(body.date) }, { vehicleKind: (v?.kind as 'private' | 'company' | undefined) ?? null });
    if (errors.length) throw new HttpError(400, 'validation', errors.join(' '));
    if (report.kind === 'month' && monthStart(isoDate(body.date)) !== isoDate(report.month!)) throw new HttpError(400, 'validation', 'Das Datum liegt nicht im Abrechnungsmonat.');
    const rates = await loadRates(tx);
    const row = { ...body, km: body.kind === 'km' ? (body.kmStart !== null && body.kmEnd !== null ? body.kmEnd - body.kmStart : body.km) : null, vehicleId: body.kind === 'km' ? body.vehicleId : null };
    const amounts = amountsOf({ ...row, amountCents: row.amountCents ?? 0, overnightFlat: row.overnightFlat } as never, report, vehicles, rates);
    const values = { ...row, amountCents: amounts.grossCents };
    if (itemId) {
      await tx.update(schema.travelItem).set(values).where(eq(schema.travelItem.id, itemId));
      return { id: itemId };
    }
    return (await tx.insert(schema.travelItem).values({ ...values, tenantId: req.auth.tenantId, reportId: report.id }).returning({ id: schema.travelItem.id }))[0]!;
  }

  app.post('/travel/reports/:id/items', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = ItemBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const { report } = await reportAccess(req, tx, id, 'edit');
      return saveItem(req, tx, report, body);
    });
  });

  app.patch('/travel/items/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const patch = sentFields(ItemBody.partial().strict().parse(req.body), req.body);
    return req.auth.db(async (tx) => {
      const [item] = await tx.select().from(schema.travelItem).where(eq(schema.travelItem.id, id));
      if (!item) throw new HttpError(404, 'not_found', 'Position nicht gefunden.');
      const { report } = await reportAccess(req, tx, item.reportId, 'edit');
      if (item.kind === 'per_diem') {
        // Pauschale: nur Mahlzeiten, Kostenstelle und „weiterberechenbar“; der Betrag wird neu gerechnet
        const allowed = ['breakfast', 'lunch', 'dinner', 'projectId', 'phaseId', 'orgUnitId', 'billable', 'description'];
        if (Object.keys(patch).some((k) => !allowed.includes(k))) throw new HttpError(400, 'validation', 'Bei Pauschalen sind nur Mahlzeiten und Kostenstelle änderbar.');
        const next = { ...item, ...patch };
        await validateCenter(tx, next);
        const set = Object.fromEntries(Object.entries(patch).filter(([k]) => k !== 'description'));
        await tx.update(schema.travelItem).set(set).where(eq(schema.travelItem.id, id));
        await syncPerDiem(tx, req.auth.tenantId, report, await loadRates(tx));
        return { id };
      }
      const merged = ItemBody.parse({
        ...Object.fromEntries(Object.entries(item).filter(([k]) => k in ItemBody.shape)),
        date: isoDate(item.date),
        ...patch,
      });
      return saveItem(req, tx, report, merged, id);
    });
  });

  app.delete('/travel/items/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const [item] = await tx.select().from(schema.travelItem).where(eq(schema.travelItem.id, id));
      if (!item) throw new HttpError(404, 'not_found', 'Position nicht gefunden.');
      await reportAccess(req, tx, item.reportId, 'edit');
      if (item.kind === 'per_diem') throw new HttpError(400, 'validation', 'Verpflegungspauschalen ergeben sich aus der Reise; für keine Pauschale alle Mahlzeiten als gestellt markieren.');
      await tx.delete(schema.document).where(and(eq(schema.document.ownerType, 'travel_item'), eq(schema.document.ownerId, id)));
      await tx.delete(schema.travelItem).where(eq(schema.travelItem.id, id));
      return { ok: true };
    });
  });

  /* Ablauf */
  app.post('/travel/reports/:id/submit', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { report } = await reportAccess(req, tx, id, 'edit');
      const d = await detail(req, tx, id);
      if (!d.items.length) throw new HttpError(400, 'validation', 'Die Abrechnung hat keine Positionen.');
      const bad = d.items.find((i) => i.errors.length);
      if (bad) throw new HttpError(400, 'validation', `Position vom ${bad.date.split('-').reverse().join('.')}: ${bad.errors.join(' ')}`);
      if (d.missingRate) throw new HttpError(409, 'conflict', `Für ${report.country} fehlen Verpflegungspauschalen in der Länderliste; bitte die Verwaltung bitten, sie zu pflegen.`);
      if (!canChangeTravelStatus(report.status as TravelStatus, 'submitted')) throw new HttpError(409, 'conflict', 'Die Abrechnung ist bereits eingereicht.');
      await tx.update(schema.travelReport).set({ status: 'submitted', submittedAt: new Date(), returnComment: null }).where(eq(schema.travelReport.id, id));
      return { ok: true };
    });
  });

  app.post('/travel/reports/:id/return', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.object({ comment: z.string().trim().min(1, 'Bitte einen Grund angeben.').max(1000) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const { report } = await reportAccess(req, tx, id, 'approve');
      if (!canChangeTravelStatus(report.status as TravelStatus, 'returned')) throw new HttpError(409, 'conflict', 'Nur eingereichte Abrechnungen lassen sich zurückgeben.');
      await tx.update(schema.travelReport).set({ status: 'draft', returnComment: body.comment, submittedAt: null }).where(eq(schema.travelReport.id, id));
      return { ok: true };
    });
  });

  /** Freigabe: Buchung ins Hauptbuch zum Datum der Position, Belege werden archiviert (GoBD). */
  app.post('/travel/reports/:id/approve', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { report, emp, ctx } = await reportAccess(req, tx, id, 'approve');
      if (!canChangeTravelStatus(report.status as TravelStatus, 'approved')) throw new HttpError(409, 'conflict', 'Nur eingereichte Abrechnungen lassen sich freigeben.');
      const [items, vehicles, rates, costTypes] = await inSeries(
        () => tx.select().from(schema.travelItem).where(eq(schema.travelItem.reportId, id)),
        () => tx.select().from(schema.vehicle),
        () => loadRates(tx),
        () => costTypeMap(tx),
      );
      const inputs = items.map((i) => {
        const date = isoDate(i.date);
        const amounts = amountsOf(i, report, vehicles, rates);
        const vKind = (vehicles.find((v) => v.id === i.vehicleId)?.kind as 'private' | 'company' | undefined) ?? null;
        const own = empOrgUnit(ctx, emp.id, date);
        const center = i.projectId
          ? { projectId: i.projectId, phaseId: i.phaseId }
          : i.orgUnitId
            ? { orgUnitId: i.orgUnitId }
            : report.projectId
              ? { projectId: report.projectId, phaseId: report.phaseId }
              : report.orgUnitId
                ? { orgUnitId: report.orgUnitId }
                : own
                  ? { orgUnitId: own }
                  : null;
        if (!center) throw new HttpError(409, 'conflict', 'Für eine Position ist keine Kostenstelle bestimmbar (Mitarbeiter ohne Team).');
        return { itemId: i.id, date, costKey: travelCostKey(i.kind as TravelItemKind, vKind), netCents: amounts.netCents, center, employeeOrgUnitId: own };
      });
      const rows = travelPostings(inputs).map((p) => {
        const ct = costTypes[p.costKey];
        if (!ct) throw new HttpError(409, 'conflict', `Für „${p.costKey}“ ist keine Kostenart hinterlegt.`);
        return { tenantId: req.auth.tenantId, month: monthStart(p.date), date: p.date, costTypeId: ct, projectId: p.projectId, phaseId: p.phaseId, orgUnitId: p.orgUnitId, employeeId: emp.id, amountCents: p.amountCents, sourceType: 'travel', sourceId: p.itemId };
      });
      if (items.length) await tx.delete(schema.posting).where(and(eq(schema.posting.sourceType, 'travel'), inArray(schema.posting.sourceId, items.map((i) => i.id))));
      if (rows.length) await tx.insert(schema.posting).values(rows);
      if (items.length) await tx.update(schema.document).set({ lockedAt: new Date() }).where(and(eq(schema.document.ownerType, 'travel_item'), inArray(schema.document.ownerId, items.map((i) => i.id)), sql`${schema.document.lockedAt} is null`));
      await tx.update(schema.travelReport).set({ status: 'approved', approvedAt: new Date(), approvedBy: req.auth.userId }).where(eq(schema.travelReport.id, id));
      return { ok: true, postings: rows.length };
    });
  });

  /* Verwaltung (Punkt 5b): Liste, Exporteinstellungen, Export, Erstattung, Abrechnungsbelege */
  app.get('/travel/admin', async (req) => {
    req.auth.require('travel.manage', {});
    const f = z
      .object({ status: z.enum(['open', 'submitted', 'approved', 'reimbursed', 'all']).default('open'), from: zDate.optional(), to: zDate.optional(), employeeId: z.uuid().optional() })
      .parse(req.query);
    return req.auth.db(async (tx) => {
      const [emps, reports, items, vehicles, rates] = await inSeries(
        () => tx.select().from(schema.employee),
        () => tx.select().from(schema.travelReport).orderBy(desc(schema.travelReport.createdAt)),
        () => tx.select().from(schema.travelItem),
        () => tx.select().from(schema.vehicle),
        () => loadRates(tx),
      );
      const start = (r: Report) => (r.kind === 'month' ? r.month! : r.departureAt!.slice(0, 10));
      return reports
        .filter((r) => {
          if (f.status === 'open' ? !['submitted', 'approved'].includes(r.status) : f.status !== 'all' && r.status !== f.status) return false;
          if (f.status === 'all' && r.status === 'draft') return false;
          if (f.employeeId && r.employeeId !== f.employeeId) return false;
          if (f.from && start(r) < f.from) return false;
          if (f.to && start(r) > f.to) return false;
          return true;
        })
        .map((r) => {
          const e = emps.find((x) => x.id === r.employeeId)!;
          const amounts = items.filter((i) => i.reportId === r.id).map((i) => ({ ...amountsOf(i, r, vehicles, rates), kind: i.kind, km: i.km }));
          const tax = amounts.map((x) => taxSplit({ kind: x.kind, reimburseCents: x.reimburseCents, km: x.km }));
          return {
            id: r.id,
            kind: r.kind,
            title: r.title,
            month: r.month,
            departureAt: local(r.departureAt),
            returnAt: local(r.returnAt),
            status: r.status,
            statusLabel: TRAVEL_STATUS_LABELS[r.status as TravelStatus],
            employeeId: e.id,
            employee: [e.firstName, e.lastName].filter(Boolean).join(' '),
            shortcode: e.shortcode,
            personnelNo: e.personnelNo,
            receiptNo: receiptNo(r, e),
            reimburseCents: amounts.reduce((x, a) => x + a.reimburseCents, 0),
            taxableCents: tax.reduce((x, t) => x + t.taxableCents, 0),
            netCents: amounts.reduce((x, a) => x + a.netCents, 0),
            approvedAt: r.approvedAt,
            exportedAt: r.exportedAt,
            exportKind: r.exportKind,
            reimbursedAt: r.reimbursedAt,
          };
        });
    });
  });

  app.get('/travel/export-settings', async (req) => {
    req.auth.require('travel.manage', {});
    return req.auth.db(async (tx) => {
      const s = await exportSettings(tx);
      return { settings: s, datevErrors: travelExportErrors(s, 'datev'), payrollErrors: travelExportErrors(s, 'payroll') };
    });
  });

  app.put('/travel/export-settings', async (req) => {
    req.auth.require('travel.manage', {});
    const body = zExportSettings.parse(req.body);
    return req.auth.db(async (tx) => {
      const next = { ...(await exportSettings(tx)), ...sentFields(body, req.body) };
      await tx
        .insert(schema.tenantOptions)
        .values({ tenantId: req.auth.tenantId, travelExport: next })
        .onConflictDoUpdate({ target: schema.tenantOptions.tenantId, set: { travelExport: next } });
      return { ok: true };
    });
  });

  /** Export (Lohn-CSV oder DATEV-Buchungsstapel) freigegebener Reisen; markiert „exportiert“, nicht „erstattet“. */
  app.post('/travel/export', async (req, reply) => {
    req.auth.require('travel.manage', {});
    const body = z.object({ kind: z.enum(['datev', 'payroll']), reportIds: z.array(z.uuid()).min(1).max(500), again: z.boolean().default(false) }).strict().parse(req.body);
    const file = await req.auth.db(async (tx) => {
      const [reports, emps, items, vehicles, rates] = await inSeries(
        () => tx.select().from(schema.travelReport).where(inArray(schema.travelReport.id, body.reportIds)),
        () => tx.select().from(schema.employee),
        () => tx.select().from(schema.travelItem).where(inArray(schema.travelItem.reportId, body.reportIds)),
        () => tx.select().from(schema.vehicle),
        () => loadRates(tx),
      );
      if (reports.length !== new Set(body.reportIds).size) throw new HttpError(404, 'not_found', 'Reise nicht gefunden.');
      const notApproved = reports.filter((r) => r.status !== 'approved' && r.status !== 'reimbursed');
      if (notApproved.length) throw new HttpError(409, 'conflict', `Nur freigegebene Reisen lassen sich exportieren („${notApproved[0]!.title}“ ist ${TRAVEL_STATUS_LABELS[notApproved[0]!.status as TravelStatus]}).`);
      const done = reports.filter((r) => r.exportedAt && r.exportKind === body.kind);
      if (done.length && !body.again) throw new HttpError(409, 'already_exported', `${done.length} Reise(n) wurden bereits exportiert (z. B. „${done[0]!.title}“). Erneut exportieren nur bewusst.`);
      const settings = await exportSettings(tx);
      const rows = items.map((i) => {
        const r = reports.find((x) => x.id === i.reportId)!;
        const e = emps.find((x) => x.id === r.employeeId)!;
        const v = vehicles.find((x) => x.id === i.vehicleId);
        const a = amountsOf(i, r, vehicles, rates);
        return { i, r, e, a, costKey: travelCostKey(i.kind as TravelItemKind, (v?.kind as 'private' | 'company' | undefined) ?? null) };
      });
      let content: Uint8Array | string;
      let name: string;
      const stamp = req.auth.today.replace(/-/g, '');
      if (body.kind === 'payroll') {
        const errors = travelExportErrors(settings, 'payroll');
        const missing = [...new Set(rows.filter((x) => !x.e.personnelNo).map((x) => x.e.shortcode))];
        if (missing.length) errors.push(`Personalnummer fehlt für ${missing.join(', ')}.`);
        if (errors.length) throw new HttpError(409, 'export_settings', errors.join(' '));
        content = '\uFEFF' + payrollCsv(
          rows.map(({ i, r, e, a }) => {
            const t = taxSplit({ kind: i.kind, reimburseCents: a.reimburseCents, km: i.km });
            return { personnelNo: e.personnelNo!, name: `${e.lastName}, ${e.firstName}`, month: reportMonth(r), taxFreeCents: t.taxFreeCents, taxableCents: t.taxableCents };
          }),
          settings,
        );
        name = `reisekosten-lohn-${stamp}.csv`;
      } else {
        const errors = travelExportErrors(settings, 'datev', [...new Set(rows.filter((x) => x.a.reimburseCents > 0).map((x) => x.costKey))]);
        if (errors.length) throw new HttpError(409, 'export_settings', errors.join(' '));
        const dates = rows.map((x) => isoDate(x.i.date)).sort();
        content = toLatin1(
          datevBuchungsstapel(
            rows.map(({ i, r, e, a, costKey }) => ({ date: isoDate(i.date), amountCents: a.reimburseCents, vatRatePct: i.vatRatePct, costKey, text: `${e.shortcode} ${TRAVEL_ITEM_KIND_LABELS[i.kind as TravelItemKind]} ${i.description || r.title}`.trim(), receipt: receiptNo(r, e) })),
            settings,
            { createdAt: new Date(), from: dates[0] ?? req.auth.today, to: dates.at(-1) ?? req.auth.today, title: 'Reisekosten' },
          ),
        );
        name = `EXTF_Reisekosten_${stamp}.csv`;
      }
      await tx.update(schema.travelReport).set({ exportedAt: new Date(), exportKind: body.kind, exportedBy: req.auth.userId }).where(inArray(schema.travelReport.id, body.reportIds));
      return { content, name };
    });
    return reply
      .header('content-type', body.kind === 'datev' ? 'text/csv; charset=windows-1252' : 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${file.name}"`)
      .send(typeof file.content === 'string' ? file.content : Buffer.from(file.content));
  });

  /** „erstattet“ mit Datum (ausgezahlt bzw. mit der Lohnabrechnung erledigt) */
  app.post('/travel/reimburse', async (req) => {
    req.auth.require('travel.manage', {});
    const body = z.object({ reportIds: z.array(z.uuid()).min(1).max(500), date: zDate }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const reports = await tx.select().from(schema.travelReport).where(inArray(schema.travelReport.id, body.reportIds));
      const bad = reports.find((r) => !canChangeTravelStatus(r.status as TravelStatus, 'reimbursed'));
      if (bad) throw new HttpError(409, 'conflict', `„${bad.title}“ ist ${TRAVEL_STATUS_LABELS[bad.status as TravelStatus]}; erstattet werden nur freigegebene Reisen.`);
      await tx
        .update(schema.travelReport)
        .set({ status: 'reimbursed', reimbursedAt: new Date(`${body.date}T12:00:00Z`), reimbursedBy: req.auth.userId })
        .where(inArray(schema.travelReport.id, body.reportIds));
      return { ok: true, count: reports.length };
    });
  });

  /** Abrechnungsbelege (Druckansicht): je Reise mit Positionen; eigene oder mit „Reisekosten verwalten“/„freigeben“. */
  app.get('/travel/receipts', async (req) => {
    const { ids } = z.object({ ids: z.string().max(20_000) }).parse(req.query);
    const list = ids.split(',').filter(Boolean);
    if (!list.length || list.length > 200 || list.some((x) => !z.uuid().safeParse(x).success)) throw new HttpError(400, 'validation', 'Ungültige Auswahl.');
    return req.auth.db(async (tx) => {
      const [tenant] = await tx.select({ name: schema.tenant.name }).from(schema.tenant).where(eq(schema.tenant.id, req.auth.tenantId));
      const out = [];
      for (const id of list) out.push(await detail(req, tx, id));
      return { tenant: tenant?.name ?? '', today: req.auth.today, reports: out };
    });
  });
}

/** Belege (document owner `travel_item`): sehen wie die Reise, hochladen/löschen nur im eigenen Entwurf. */
export async function travelItemAccess(req: FastifyRequest, tx: Tx, itemId: string, edit: boolean) {
  const [item] = await tx.select({ reportId: schema.travelItem.reportId }).from(schema.travelItem).where(eq(schema.travelItem.id, itemId));
  if (!item) throw new HttpError(404, 'not_found', 'Position nicht gefunden.');
  const a = await reportAccess(req, tx, item.reportId, edit ? 'edit' : 'view');
  return { locked: a.report.status !== 'draft' };
}
