/**
 * Phase 7 – Rechnungsstellung mit Vier-Augen-Freigabe (7.1), Erlösbuchung (7.2), Zahlungen und offene Posten (7.3),
 * Mahnwesen (7.4), GoBD-Export (7.5).
 * Rechte: Entwurf „Ausgangsrechnungen erstellen“ (Projektleiter, GF); Freigabe „Ausgangsrechnungen freigeben“
 * (Teamleiter fürs Team, Verwaltung, GF; nie der Ersteller), ab Betragsgrenze „… über der Betragsgrenze freigeben“ (GF);
 * Zahlungen, Kontostände und Mahnungen „Zahlungen und Mahnungen bearbeiten“ (Verwaltung, GF).
 */
import { schema, inSeries, nextDunningNumber, nextInvoiceNumber, recipientSnapshot, syncInvoicePostings, type Db, type Tx, type InvoiceRecipient } from '@pulse/db';
import {
  isRateKind,
  TRAVEL_ITEM_KIND_LABELS,
  addDays,
  AFTER_COMMISSION,
  baseRateMissing,
  BUSINESS_FLAT_FEE_CENTS,
  cumulativeLines,
  DEFAULT_INTEREST_POINTS,
  defaultInterest,
  DIFFERENCE_LABELS,
  DUNNING_LEVEL_LABELS,
  dueDate,
  halfYearStart,
  INVOICE_KIND_LABELS,
  INVOICE_STATUS_LABELS,
  invoiceTotals,
  isoDate,
  nextDunningLevel,
  invoiceNumberPatternError,
  isCancellationKind,
  payableOf,
  RETENTION_MODE_LABELS,
  retaxationCents,
  retentionFor,
  withDunningDays,
  type InvoiceKind,
  type RetentionMode,
  type IsoDate,
  type ProgressMode,
  type ProjectStatus,
} from '@pulse/domain';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { loadVatRates, projectVat, tenantCountry } from '../lib/vat';
import { billableTravelItems } from './travel';
import { canSeeMoney, debtorByProject, latestBalances, loadInvoiceStates, previousFeeByPhase } from '../lib/billing';
import { loadPortfolio } from '../lib/portfolio';
import { loadPhases, loadProjectRow, loadProjectScope, projectPlacement, projectTarget } from '../lib/projects';
import { lockedThrough } from '../lib/org';
import { conflictFrom, IdParams, zDate, zText } from '../lib/validation';

const zCentsInt = z.number().int().min(-100_000_000_00).max(100_000_000_00);
const LOCKED = { invoice_locked: 'Freigegebene Rechnungen sind gesperrt (GoBD, 7.5).', dunning_locked: 'Mahnungen sind gesperrt (GoBD).' };

const CreateBody = z
  .object({
    projectId: z.uuid(),
    kind: z.enum(['progress', 'partial', 'final']),
    addendumId: z.uuid().nullable().default(null),
    /** 7.1 manuelle Rechnung: extern erstellt, Nummer und Datum von Hand */
    manual: z.object({ externalNumber: z.string().trim().min(1).max(40), invoiceDate: zDate }).strict().nullable().default(null),
  })
  .strict();
const REVENUE_KINDS = ['fee', 'additional_cost', 'time_fee', 'deduction'] as const;
const UpdateBody = z
  .object({
    vatRatePct: z.union([z.number(), z.string()]).transform((v) => String(v).replace(',', '.')).refine((v) => /^\d{1,2}(\.\d{1,2})?$/.test(v), 'USt-Satz ungültig').optional(),
    /** USt-Satz wieder nach Leistungszeitraum aus der Tabelle */
    vatAuto: z.literal(true).optional(),
    serviceFrom: zDate.nullable().optional(),
    serviceUntil: zDate.nullable().optional(),
    /** 7.1 abweichender Rechnungsempfänger aus der Adressdatenbank */
    recipientAddressId: z.uuid().optional(),
    dunningDays: z.number().int().min(0).max(365).nullable().optional(),
    externalNumber: z.string().trim().min(1).max(40).optional(),
    invoiceDate: zDate.optional(),
    passThroughIds: z.array(z.uuid()).max(100).optional(),
    /** 7.1 Übernahme weiterberechenbarer Reisekosten (6.4) als Nebenkosten */
    travelItemIds: z.array(z.uuid()).max(200).optional(),
    intro: zText(2000),
    note: zText(2000),
    phases: z.array(z.object({ phaseId: z.uuid(), cumulativeCents: z.number().int().min(0) })).max(200).optional(),
    extras: z
      .array(z.object({ kind: z.enum(['additional_cost', 'time_fee', 'deduction', 'gross_adjustment']), description: z.string().trim().min(1).max(300), phaseId: z.uuid().nullable().default(null), netCents: zCentsInt }))
      .max(50)
      .optional(),
  })
  .strict();
const PaymentBody = z
  .object({
    date: zDate,
    amountCents: z.number().int().min(1).max(100_000_000_00),
    bankAccountId: z.uuid().nullable().default(null),
    payerAddressId: z.uuid().nullable().default(null),
    reference: zText(300),
    receiptNo: zText(60),
    internalNote: zText(1000),
    printNote: zText(1000),
    allocations: z
      .array(
        z.object({
          invoiceId: z.uuid(),
          amountCents: z.number().int().min(0),
          differenceCents: z.number().int().default(0),
          differenceReason: z.enum(['skonto', 'retention', 'partial', 'other']).nullable().default(null),
        }),
      )
      .max(50),
  })
  .strict();

/** Organisationseinheit des Projekts zum Stichtag für eigene Nummernkreise und {OE} (7.1). */
export async function numberUnit(tx: Tx, projectId: string, date: IsoDate) {
  const place = projectPlacement(await loadProjectScope(tx), projectId, date);
  if (!place.orgUnit) return null;
  const [ou] = await tx.select({ id: schema.orgUnit.id, shortCode: schema.orgUnit.shortCode }).from(schema.orgUnit).where(eq(schema.orgUnit.id, place.orgUnit.id));
  return ou ?? null;
}

async function invoiceAccess(req: FastifyRequest, tx: Tx, id: string) {
  const [inv] = await tx.select().from(schema.invoice).where(eq(schema.invoice.id, id));
  if (!inv) throw new HttpError(404, 'not_found', 'Rechnung nicht gefunden.');
  const scope = await loadProjectScope(tx);
  const target = projectTarget(scope, inv.projectId, req.auth.today);
  if (!req.auth.can('project.view', target) && !canSeeMoney(req, target)) throw new HttpError(404, 'not_found', 'Rechnung nicht gefunden.');
  return { inv, scope, target };
}

async function optionsOf(tx: Tx) {
  const [o] = await tx.select().from(schema.tenantOptions);
  return { limit: o?.invoiceApprovalLimitCents ?? 5_000_000, paymentTermDays: o?.paymentTermDays ?? 14 };
}

/**
 * Phasen (Blätter) einer Rechnungsfolge mit Honorar, bisher abgerechnet und Leistungsstand als Vorschlag (erbrachte
 * Leistung). Folge = Hauptvertrag (addendumId null) oder ein Nachtrag (4.3, eigene kumulative Abrechnung).
 */
async function phaseBasis(tx: Tx, projectId: string, mode: ProgressMode, exceptInvoiceId?: string, addendumId: string | null = null) {
  const { rows } = await loadPhases(tx, projectId, mode);
  const phaseRows = await tx.select({ id: schema.phase.id, addendumId: schema.phase.addendumId }).from(schema.phase).where(eq(schema.phase.projectId, projectId));
  const contractOf = new Map(phaseRows.map((p) => [p.id, p.addendumId]));
  const previous = await previousFeeByPhase(tx, projectId, exceptInvoiceId);
  return rows
    .filter((r) => r.isLeaf && (contractOf.get(r.id) ?? null) === addendumId)
    .map((r) => {
      const earned = r.progressPct === null ? 0 : Math.round((Number(r.progressPct) * r.agreedFeeCents) / 100);
      const prev = previous.get(r.id) ?? 0;
      return { phaseId: r.id, code: r.code, name: r.name, agreedFeeCents: r.agreedFeeCents, previousCents: prev, earnedCents: earned, proposalCents: Math.max(prev, Math.min(earned, r.agreedFeeCents)) };
    });
}

/** Honorar netto je USt-Satz in den freigegebenen Vorrechnungen derselben Folge (für die Nachversteuerung) */
async function previousFeeByRate(tx: Tx, inv: typeof schema.invoice.$inferSelect) {
  const rows = await tx
    .select({ rate: schema.invoice.vatRatePct, kind: schema.invoice.kind, addendumId: schema.invoice.addendumId, net: schema.invoiceLine.netCents, lineKind: schema.invoiceLine.kind })
    .from(schema.invoiceLine)
    .innerJoin(schema.invoice, eq(schema.invoice.id, schema.invoiceLine.invoiceId))
    .where(and(eq(schema.invoice.projectId, inv.projectId), inArray(schema.invoice.status, ['released', 'cancelled']), sql`${schema.invoice.id} <> ${inv.id}`));
  const byRate = new Map<string, number>();
  for (const r of rows) {
    if ((r.addendumId ?? null) !== (inv.addendumId ?? null) || r.lineKind !== 'fee') continue;
    byRate.set(r.rate, (byRate.get(r.rate) ?? 0) + r.net);
  }
  return [...byRate.entries()].map(([ratePct, netCents]) => ({ ratePct, netCents })).filter((x) => x.netCents !== 0);
}

type ExtraInput = { kind: string; description: string; phaseId: string | null; netCents: number };

/**
 * Zeilen und Summen eines Entwurfs neu rechnen (kumuliert, Entscheidung Phase 7); Spec-Update 3b: USt-Satz nach
 * Leistungszeitraum (sofern nicht von Hand), Nachversteuerung der Vorrechnungen, Brutto-Zu-/Abschläge (nur Zahlbetrag),
 * durchlaufende Posten (ohne USt).
 */
async function rebuildLines(
  tx: Tx,
  tenantId: string,
  inv: typeof schema.invoice.$inferSelect,
  input: { phases: { phaseId: string; cumulativeCents: number }[]; extras: ExtraInput[]; passThroughIds?: string[]; travelItemIds?: string[] },
  mode: ProgressMode,
) {
  const project = await loadProjectRow(tx, inv.projectId);
  if (!inv.vatManual) {
    const { ratePct: rate } = await projectVat(tx, project, isoDate(inv.serviceUntil ?? inv.invoiceDate));
    if (rate !== inv.vatRatePct && Number(rate) !== Number(inv.vatRatePct)) {
      await tx.update(schema.invoice).set({ vatRatePct: rate }).where(eq(schema.invoice.id, inv.id));
      inv = { ...inv, vatRatePct: rate };
    }
  }
  const basis = await phaseBasis(tx, inv.projectId, mode, inv.id, inv.addendumId);
  const kind = inv.kind as 'progress' | 'partial' | 'final';
  const chosen = basis
    .map((b) => ({ ...b, cumulativeCents: input.phases.find((p) => p.phaseId === b.phaseId)?.cumulativeCents ?? b.previousCents }))
    .filter((b) => kind === 'final' || input.phases.some((p) => p.phaseId === b.phaseId));
  const { lines, errors } = cumulativeLines(kind, chosen);
  if (errors.length) throw new HttpError(400, 'validation', errors.join(' '));
  const label = (id: string) => {
    const b = basis.find((x) => x.phaseId === id)!;
    return [b.code, b.name].filter(Boolean).join(' ');
  };
  // 7.1 durchlaufende Posten: Auswahl an diese Rechnung binden (nur noch nicht weiterberechnete bzw. bereits hier gebundene)
  const items = await tx.select().from(schema.passThroughItem).where(eq(schema.passThroughItem.projectId, inv.projectId));
  const keepIds = input.passThroughIds ?? items.filter((x) => x.invoiceId === inv.id).map((x) => x.id);
  const chosenItems = items.filter((x) => keepIds.includes(x.id));
  for (const x of chosenItems) {
    if (x.invoiceId && x.invoiceId !== inv.id) throw new HttpError(409, 'conflict', `Der durchlaufende Posten „${x.description}“ ist bereits weiterberechnet.`);
    if ((x.addendumId ?? null) !== (inv.addendumId ?? null)) throw new HttpError(400, 'validation', `Der durchlaufende Posten „${x.description}“ gehört zu einer anderen Rechnungsfolge.`);
  }
  // 7.1 Reisekosten (6.4): weiterberechenbare Positionen freigegebener Reisen des Projekts, je einmal abrechenbar
  const travelAll = await billableTravelItems(tx, inv.projectId);
  const travelIds = input.travelItemIds ?? travelAll.filter((x) => x.invoiceId === inv.id).map((x) => x.id);
  const chosenTravel = travelIds.map((tid) => {
    const t = travelAll.find((x) => x.id === tid);
    if (!t) throw new HttpError(400, 'validation', 'Die Reisekostenposition ist nicht (mehr) weiterberechenbar.');
    if (t.invoiceId && t.invoiceId !== inv.id) throw new HttpError(409, 'conflict', `Die Reisekosten vom ${t.date.split('-').reverse().join('.')} sind bereits abgerechnet.`);
    return t;
  });
  await tx.delete(schema.invoiceLine).where(eq(schema.invoiceLine.invoiceId, inv.id));
  await tx.update(schema.travelItem).set({ invoiceId: null }).where(eq(schema.travelItem.invoiceId, inv.id));
  if (chosenTravel.length) await tx.update(schema.travelItem).set({ invoiceId: inv.id }).where(inArray(schema.travelItem.id, chosenTravel.map((x) => x.id)));
  await tx.update(schema.passThroughItem).set({ invoiceId: null }).where(eq(schema.passThroughItem.invoiceId, inv.id));
  if (chosenItems.length) await tx.update(schema.passThroughItem).set({ invoiceId: inv.id }).where(inArray(schema.passThroughItem.id, chosenItems.map((x) => x.id)));
  const rows = [
    ...lines.map((l, i) => ({ tenantId, invoiceId: inv.id, phaseId: l.phaseId, sort: i, kind: 'fee', description: label(l.phaseId), cumulativeCents: l.cumulativeCents, previousCents: l.previousCents, netCents: l.netCents, passThroughItemId: null as string | null })),
    ...input.extras.map((e, i) => ({ tenantId, invoiceId: inv.id, phaseId: e.kind === 'gross_adjustment' ? null : e.phaseId, sort: 1000 + i, kind: e.kind, description: e.description, cumulativeCents: null, previousCents: null, netCents: e.kind === 'deduction' ? -Math.abs(e.netCents) : e.netCents, passThroughItemId: null as string | null })),
    ...chosenItems.map((x, i) => ({ tenantId, invoiceId: inv.id, phaseId: null, sort: 2000 + i, kind: 'pass_through', description: x.description, cumulativeCents: null, previousCents: null, netCents: x.amountCents, passThroughItemId: x.id })),
    ...chosenTravel.map((t, i) => ({
      tenantId,
      invoiceId: inv.id,
      phaseId: t.phaseId,
      sort: 1500 + i,
      kind: 'additional_cost',
      description: `Reisekosten ${t.date.split('-').reverse().join('.')}: ${TRAVEL_ITEM_KIND_LABELS[t.kind]}${t.description ? ` – ${t.description}` : ''}`.slice(0, 300),
      cumulativeCents: null,
      previousCents: null,
      netCents: t.netCents,
      passThroughItemId: null as string | null,
      travelItemId: t.id as string | null,
    })),
  ];
  if (rows.length) await tx.insert(schema.invoiceLine).values(rows);
  const revenue = rows.filter((r) => (REVENUE_KINDS as readonly string[]).includes(r.kind));
  const base = invoiceTotals(revenue.map((r) => r.netCents), inv.vatRatePct);
  // 7.1 Nachversteuerung bzw. Minderung der Vorrechnungen bei geändertem Satz (kumulative Abrechnung)
  // (bereits nachversteuerte Beträge früherer Rechnungen der Folge werden abgezogen; stornierte zählen nicht)
  const prevAdj = (await tx.select({ adj: schema.invoice.vatAdjustmentCents, addendumId: schema.invoice.addendumId }).from(schema.invoice).where(and(eq(schema.invoice.projectId, inv.projectId), eq(schema.invoice.status, 'released'), sql`${schema.invoice.id} <> ${inv.id}`)))
    .filter((r) => (r.addendumId ?? null) === (inv.addendumId ?? null))
    .reduce((x, r) => x + r.adj, 0);
  // nur bei gesetzlicher Satzänderung derselben Steuerart (z. B. 16 → 19 %), nicht bei Wechsel der Art oder festem Satz
  const vatInfo = await projectVat(tx, project, isoDate(inv.serviceUntil ?? inv.invoiceDate));
  const kindRates = inv.vatManual || !isRateKind(project.vatMode) ? [] : vatInfo.rates.filter((r) => r.country === vatInfo.country && r.kind === project.vatMode).map((r) => Number(r.ratePct));
  const prevByRate = (await previousFeeByRate(tx, inv)).filter((p) => kindRates.includes(Number(p.ratePct)));
  const vatAdjustmentCents = kindRates.length ? retaxationCents(prevByRate, inv.vatRatePct) - prevAdj : 0;
  const totals = { netCents: base.netCents, vatCents: base.vatCents + vatAdjustmentCents, grossCents: base.grossCents + vatAdjustmentCents };
  const grossAdjustmentCents = rows.filter((r) => r.kind === 'gross_adjustment').reduce((s, r) => s + r.netCents, 0);
  const passThroughCents = rows.filter((r) => r.kind === 'pass_through').reduce((s, r) => s + r.netCents, 0);
  // 7.1 Sicherheitseinbehalt der Rechnungsfolge: Differenz zum bisherigen Einbehalt; die Schlussrechnung löst ihn auf
  const prev = await previousInSequence(tx, inv);
  const retentionCents = retentionFor({
    mode: inv.retentionMode as RetentionMode,
    pct: inv.retentionPct,
    flatCents: inv.retentionFlatCents,
    final: inv.kind === 'final',
    cumulativeGrossCents: prev.grossCents + totals.grossCents,
    invoiceGrossCents: totals.grossCents,
    previousRetentionCents: prev.retentionCents,
  });
  await tx.update(schema.invoice).set({ ...totals, retentionCents, vatAdjustmentCents, grossAdjustmentCents, passThroughCents }).where(eq(schema.invoice.id, inv.id));
  return { ...totals, retentionCents, vatAdjustmentCents, grossAdjustmentCents, passThroughCents };
}

/** aktuelle Zeilen eines Entwurfs als Eingabe für rebuildLines */
async function currentInput(tx: Tx, id: string) {
  const lines = await tx.select().from(schema.invoiceLine).where(eq(schema.invoiceLine.invoiceId, id));
  return {
    phases: lines.filter((l) => l.kind === 'fee').map((l) => ({ phaseId: l.phaseId!, cumulativeCents: l.cumulativeCents ?? 0 })),
    extras: lines.filter((l) => l.kind !== 'fee' && l.kind !== 'pass_through' && !l.travelItemId).map((l) => ({ kind: l.kind, description: l.description, phaseId: l.phaseId, netCents: l.netCents })),
    passThroughIds: lines.filter((l) => l.kind === 'pass_through' && l.passThroughItemId).map((l) => l.passThroughItemId!),
    travelItemIds: lines.filter((l) => l.travelItemId).map((l) => l.travelItemId!),
  };
}

/** Freigegebene (nicht stornierte) Rechnungen derselben Folge: Bruttosumme und Einbehalt bisher. */
async function previousInSequence(tx: Tx, inv: typeof schema.invoice.$inferSelect) {
  const rows = await tx
    .select({ grossCents: schema.invoice.grossCents, retentionCents: schema.invoice.retentionCents, addendumId: schema.invoice.addendumId, kind: schema.invoice.kind })
    .from(schema.invoice)
    .where(and(eq(schema.invoice.projectId, inv.projectId), eq(schema.invoice.status, 'released')));
  const own = rows.filter((r) => r.kind !== 'cancellation' && (r.addendumId ?? null) === (inv.addendumId ?? null));
  return { grossCents: own.reduce((s, r) => s + r.grossCents, 0), retentionCents: own.reduce((s, r) => s + r.retentionCents, 0) };
}

/** Rechnungsfolge: Hauptvertrag oder Nachtrag mit Nummer (für Liste, Beleg und Prüfung). */
async function contractOf(tx: Tx, addendumId: string | null) {
  if (!addendumId) return { addendumId: null, number: null, name: 'Hauptvertrag', label: 'Hauptvertrag' };
  const [c] = await tx.select().from(schema.feeCalculation).where(eq(schema.feeCalculation.id, addendumId));
  return { addendumId, number: c?.number ?? null, name: c?.name ?? '', label: `Nachtrag ${c?.number ?? ''}`.trim() };
}

async function invoiceDetail(req: FastifyRequest, tx: Tx, id: string) {
  const { inv, scope, target } = await invoiceAccess(req, tx, id);
  const project = await loadProjectRow(tx, inv.projectId);
  const money = canSeeMoney(req, target);
  const [lines, client, allocations, dunnings, users, profile, banks, [tenantRow]] = await inSeries(
    () => tx.select().from(schema.invoiceLine).where(eq(schema.invoiceLine.invoiceId, id)).orderBy(asc(schema.invoiceLine.sort)),
    () => (inv.clientAddressId ? tx.select().from(schema.address).where(eq(schema.address.id, inv.clientAddressId)) : Promise.resolve([])),
    () =>
      tx
        .select({ a: schema.paymentAllocation, date: schema.payment.date, reference: schema.payment.reference, receiptNo: schema.payment.receiptNo, printNote: schema.payment.printNote, internalNote: schema.payment.internalNote })
        .from(schema.paymentAllocation)
        .innerJoin(schema.payment, eq(schema.payment.id, schema.paymentAllocation.paymentId))
        .where(eq(schema.paymentAllocation.invoiceId, id)),
    () => tx.select().from(schema.dunning).where(eq(schema.dunning.invoiceId, id)).orderBy(asc(schema.dunning.level)),
    () => tx.select({ id: schema.userAccount.id, displayName: schema.userAccount.displayName }).from(schema.userAccount),
    () => tx.select().from(schema.tenantProfile),
    () => tx.select().from(schema.bankAccount),
    () => tx.select({ name: schema.tenant.name }).from(schema.tenant).where(eq(schema.tenant.id, req.auth.tenantId)),
  );
  const [state] = await loadInvoiceStates(tx, req.auth.today, [inv.projectId]).then((s) => s.filter((x) => x.id === id));
  const basis = inv.status === 'draft' || inv.status === 'in_approval' ? await phaseBasis(tx, inv.projectId, project.progressMode as ProgressMode, inv.id, inv.addendumId) : [];
  const contract = await contractOf(tx, inv.addendumId);
  const prevSeq = await previousInSequence(tx, inv);
  // Spec-Update 3b: Teilstornos, Zahlungsausfälle, offene Beträge aus Vorrechnungen (je Ansatz wählbar), freie durchlaufende Posten
  const [partialDocs, writeOffs, calcs, freeItems] = await inSeries(
    () => tx.select({ id: schema.invoice.id, number: schema.invoice.number, invoiceDate: schema.invoice.invoiceDate, grossCents: schema.invoice.grossCents, note: schema.invoice.note }).from(schema.invoice).where(and(eq(schema.invoice.cancelsInvoiceId, id), eq(schema.invoice.kind, 'partial_cancellation'))),
    () => tx.select().from(schema.invoiceWriteOff).where(eq(schema.invoiceWriteOff.invoiceId, id)).orderBy(asc(schema.invoiceWriteOff.date)),
    () => tx.select({ id: schema.feeCalculation.id, kind: schema.feeCalculation.kind, carry: schema.feeCalculation.carryOpenItems }).from(schema.feeCalculation).where(eq(schema.feeCalculation.projectId, inv.projectId)),
    () => tx.select().from(schema.passThroughItem).where(and(eq(schema.passThroughItem.projectId, inv.projectId))),
  );
  const carry = inv.addendumId ? !!calcs.find((c) => c.id === inv.addendumId)?.carry : calcs.some((c) => c.kind === 'main' && c.carry);
  const seqStates = (await loadInvoiceStates(tx, req.auth.today, [inv.projectId])).filter(
    (x) => x.id !== id && (x.addendumId ?? null) === (inv.addendumId ?? null) && x.isOpenItem && x.openCents > 0 && x.invoiceDate <= isoDate(inv.invoiceDate),
  );
  const snapshot = inv.recipient as InvoiceRecipient | null;
  // Prüfhilfen (7.1): abgerechnet gegen erbrachte Leistung, bisherige Abschläge, offene Posten des Auftraggebers
  const { figures } = await loadPortfolio(tx, req.auth.today, { projectIds: [inv.projectId] });
  const f = figures[0];
  const clientOpen = inv.clientAddressId
    ? (await loadInvoiceStates(tx, req.auth.today)).filter((s) => s.clientAddressId === inv.clientAddressId && s.isOpenItem && s.id !== id)
    : [];
  const o = await optionsOf(tx);
  const userName = (uid: string | null) => users.find((u) => u.id === uid)?.displayName ?? null;
  const isCreator = inv.createdBy === req.auth.userId || inv.submittedBy === req.auth.userId;
  const needsLarge = inv.netCents >= o.limit;
  const canApprove = inv.status === 'in_approval' && !isCreator && req.auth.can('invoice_out.approve', target) && (!needsLarge || req.auth.can('invoice_out.approve_large', target));
  const place = projectPlacement(scope, inv.projectId, req.auth.today);
  const m = (v: number | null) => (money ? v : null);
  return {
    id: inv.id,
    number: inv.number,
    kind: inv.kind,
    kindLabel: INVOICE_KIND_LABELS[inv.kind as InvoiceKind],
    status: inv.status,
    statusLabel: INVOICE_STATUS_LABELS[inv.status as keyof typeof INVOICE_STATUS_LABELS],
    invoiceDate: inv.invoiceDate,
    dueDate: inv.dueDate,
    serviceUntil: inv.serviceUntil,
    vatRatePct: inv.vatRatePct,
    netCents: m(inv.netCents),
    vatCents: m(inv.vatCents),
    grossCents: m(inv.grossCents),
    retentionPct: inv.retentionPct,
    retentionCents: m(inv.retentionCents),
    retentionMode: inv.retentionMode,
    retentionModeLabel: RETENTION_MODE_LABELS[inv.retentionMode as RetentionMode],
    /** offener Einbehalt der Folge vor dieser Rechnung (für die Auflösung in der Schlussrechnung) */
    previousRetentionCents: m(inv.status === 'released' || inv.status === 'cancelled' ? null : prevSeq.retentionCents),
    payableCents: m(payableOf(inv)),
    serviceFrom: inv.serviceFrom,
    vatManual: inv.vatManual,
    vatAdjustmentCents: m(inv.vatAdjustmentCents),
    grossAdjustmentCents: m(inv.grossAdjustmentCents),
    passThroughCents: m(inv.passThroughCents),
    isManual: inv.isManual,
    externalNumber: inv.externalNumber,
    dunningDays: inv.dunningDays,
    collectionSince: inv.collectionSince,
    collectionNote: inv.collectionNote,
    partialCancellations: partialDocs.map((d) => ({ ...d, grossCents: m(d.grossCents) })),
    writeOffs: writeOffs.map((w) => ({ ...w, amountCents: m(w.amountCents) })),
    /** 7.1 offene Beträge aus Vorrechnungen (nur wenn im Ansatz gewählt; nachrichtlich im Betrag zur Zahlung) */
    carryOpenItems: carry,
    previousOpen: carry && money ? seqStates.map((x) => ({ id: x.id, number: x.number, invoiceDate: x.invoiceDate, openCents: x.openCents })) : [],
    /** 7.1 weiterberechenbare Reisekosten (6.4), noch nicht oder mit dieser Rechnung abgerechnet */
    travelAvailable: inv.status === 'draft' && money ? (await billableTravelItems(tx, inv.projectId)).filter((x) => !x.invoiceId || x.invoiceId === id).map((x) => ({ ...x, selected: x.invoiceId === id })) : [],
    passThroughAvailable: inv.status === 'draft' && money ? freeItems.filter((x) => (!x.invoiceId || x.invoiceId === id) && (x.addendumId ?? null) === (inv.addendumId ?? null)).map((x) => ({ id: x.id, date: x.date, description: x.description, receiptNo: x.receiptNo, amountCents: x.amountCents, selected: x.invoiceId === id })) : [],
    contract,
    intro: inv.intro,
    note: inv.note,
    format: inv.format,
    returnComment: inv.returnComment,
    cancelsInvoiceId: inv.cancelsInvoiceId,
    lockedAt: inv.lockedAt,
    createdBy: userName(inv.createdBy),
    submittedBy: userName(inv.submittedBy),
    approvedBy: userName(inv.approvedBy),
    approvedAt: inv.approvedAt,
    project: { id: project.id, number: project.number, name: project.name, status: project.status, manager: place.managerId, teamName: place.team?.name ?? null },
    // 7.5 am freigegebenen Beleg der Empfänger zum Zeitpunkt der Freigabe, sonst der aktuelle Auftraggeber
    client: snapshot
      ? { id: inv.clientAddressId ?? snapshot.addressId, name: snapshot.name, name2: snapshot.name2, street: snapshot.street, postalCode: snapshot.postalCode, city: snapshot.city, salutation: snapshot.salutation, clientType: client[0]?.clientType ?? null, eInvoiceFormat: client[0]?.eInvoiceFormat ?? null, paymentTermDays: client[0]?.paymentTermDays ?? null }
      : client[0]
        ? { id: client[0].id, name: client[0].name, name2: client[0].name2, street: client[0].street, postalCode: client[0].postalCode, city: client[0].city, salutation: project.salutationOverride ?? client[0].salutation, clientType: client[0].clientType, eInvoiceFormat: client[0].eInvoiceFormat, paymentTermDays: client[0].paymentTermDays }
        : null,
    recipientFrozen: !!snapshot,
    issuer: { name: tenantRow?.name ?? '', ...(profile[0] ?? {}), bank: banks.find((b) => b.isDefault) ?? banks[0] ?? null },
    lines: lines.map((l) => ({ ...l, netCents: m(l.netCents), cumulativeCents: m(l.cumulativeCents), previousCents: m(l.previousCents) })),
    basis: money ? basis : [],
    payments: allocations.map((a) => ({ id: a.a.id, paymentId: a.a.paymentId, date: a.date, reference: a.reference, receiptNo: a.receiptNo, printNote: a.printNote, internalNote: a.internalNote, amountCents: a.a.amountCents, differenceCents: a.a.differenceCents, differenceReason: a.a.differenceReason, differenceLabel: a.a.differenceReason ? DIFFERENCE_LABELS[a.a.differenceReason as keyof typeof DIFFERENCE_LABELS] : null })),
    dunnings: dunnings.map((d) => ({ ...d, label: DUNNING_LEVEL_LABELS[d.level - 1] })),
    state: state ?? null,
    checks: money
      ? {
          agreedFeeCents: f?.totals.agreedFeeCents ?? 0,
          earnedValueCents: f?.totals.kpis.earnedValueCents ?? null,
          billedCents: f?.totals.kpis.billedCents ?? 0,
          clientOpenCents: clientOpen.reduce((s, x) => s + x.openCents, 0),
          clientOpenCount: clientOpen.length,
          clientOverdueCount: clientOpen.filter((x) => x.overdue).length,
        }
      : null,
    approvalLimitCents: o.limit,
    needsManagement: needsLarge,
    access: {
      canEdit: inv.status === 'draft' && req.auth.can('invoice_out.create', target),
      canSubmit: inv.status === 'draft' && req.auth.can('invoice_out.create', target),
      canApprove,
      approveBlockedReason:
        inv.status !== 'in_approval' ? null : isCreator ? 'Vier-Augen-Prinzip: Ersteller geben nicht selbst frei.' : needsLarge && !req.auth.can('invoice_out.approve_large', target) ? 'Ab der Betragsgrenze gibt die Geschäftsführung frei.' : null,
      canCancel: inv.status === 'released' && !isCancellationKind(inv.kind) && req.auth.can('invoice_out.approve', target),
      canPartialCancel: inv.status === 'released' && !isCancellationKind(inv.kind) && req.auth.can('invoice_out.approve', target),
      canManagePayments: req.auth.can('payments.manage', {}),
    },
  };
}

/** 7.4 Mahnvorschlag mit Gebühr, Zinsen (§ 288 BGB) und Pauschale. */
async function dunningProposal(req: FastifyRequest, tx: Tx, date: IsoDate) {
  const [states, levels, rates, clients, projects, scope] = await inSeries(
    () => loadInvoiceStates(tx, date),
    () => tx.select().from(schema.dunningLevel).orderBy(asc(schema.dunningLevel.level)),
    () => tx.select().from(schema.interestBaseRate),
    () => tx.select({ id: schema.address.id, name: schema.address.name, clientType: schema.address.clientType }).from(schema.address),
    () => tx.select({ id: schema.project.id, number: schema.project.number, name: schema.project.name }).from(schema.project),
    () => loadProjectScope(tx),
  );
  const rateRows = rates.map((r) => ({ validFrom: isoDate(r.validFrom), ratePct: r.ratePct }));
  const lv = levels.map((l) => ({ level: l.level, daysAfterPrevious: l.daysAfterPrevious, feeCents: l.feeCents }));
  return states
    .filter((s) => s.overdue && s.dueDate && !s.collectionSince)
    .filter((s) => req.auth.can('project.view', projectTarget(scope, s.projectId, date)) || req.auth.can('payments.manage', {}))
    .map((s) => {
      // 7.4 rechnungsspezifische Fristen haben Vorrang vor den allgemeinen
      const next = nextDunningLevel(s.dueDate!, s.lastDunningDate ? { level: s.dunningLevel, date: s.lastDunningDate } : null, date, withDunningDays(lv, s.dunningDays));
      const client = clients.find((c) => c.id === s.clientAddressId);
      const consumer = client?.clientType === 'private';
      // Zahlungserinnerung ohne Zinsen und Gebühren; ab der 1. Mahnung Verzugszinsen, bei Unternehmen einmalig 40 € Pauschale
      const charges = next && next.level >= 2;
      const interest = charges ? defaultInterest(s.openCents, s.dueDate!, date, rateRows, consumer ? DEFAULT_INTEREST_POINTS.consumer : DEFAULT_INTEREST_POINTS.business) : null;
      const p = projects.find((x) => x.id === s.projectId)!;
      return {
        invoiceId: s.id,
        number: s.number,
        projectId: s.projectId,
        addendumId: s.addendumId,
        dunningDays: s.dunningDays,
        project: `${p.number} ${p.name}`,
        client: client?.name ?? null,
        consumer,
        dueDate: s.dueDate,
        daysOverdue: Math.round((Date.parse(date) - Date.parse(s.dueDate!)) / 86_400_000),
        openCents: s.openCents,
        currentLevel: s.dunningLevel,
        lastDunningDate: s.lastDunningDate,
        blocked: s.blocked,
        next: next ? { level: next.level, label: DUNNING_LEVEL_LABELS[next.level - 1], feeCents: next.feeCents, interestCents: interest?.interestCents ?? 0, interestBasis: interest, flatFeeCents: charges && !consumer && s.dunningLevel < 2 ? BUSINESS_FLAT_FEE_CENTS : 0 } : null,
      };
    });
}

export async function invoiceRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /* 7.1 Rechnungen ------------------------------------------------------------------------------- */

  app.get('/invoices', async (req) => {
    const q = z.object({ status: z.string().optional(), projectId: z.uuid().optional(), year: z.coerce.number().int().optional() }).parse(req.query);
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      const [invoices, projects, clients, users, addenda] = await inSeries(
        () => tx.select().from(schema.invoice).orderBy(desc(schema.invoice.invoiceDate), desc(schema.invoice.createdAt)),
        () => tx.select({ id: schema.project.id, number: schema.project.number, name: schema.project.name }).from(schema.project),
        () => tx.select({ id: schema.address.id, name: schema.address.name }).from(schema.address),
        () => tx.select({ id: schema.userAccount.id, displayName: schema.userAccount.displayName }).from(schema.userAccount),
        () => tx.select({ id: schema.feeCalculation.id, number: schema.feeCalculation.number }).from(schema.feeCalculation).where(eq(schema.feeCalculation.kind, 'addendum')),
      );
      const states = new Map((await loadInvoiceStates(tx, req.auth.today)).map((s) => [s.id, s]));
      const o = await optionsOf(tx);
      return invoices
        .filter((i) => (!q.status || i.status === q.status) && (!q.projectId || i.projectId === q.projectId) && (!q.year || i.invoiceDate.startsWith(String(q.year))))
        .map((i) => ({ i, target: projectTarget(scope, i.projectId, req.auth.today) }))
        .filter(({ target }) => canSeeMoney(req, target))
        .map(({ i, target }) => {
          const s = states.get(i.id)!;
          const p = projects.find((x) => x.id === i.projectId)!;
          const isCreator = i.createdBy === req.auth.userId || i.submittedBy === req.auth.userId;
          return {
            id: i.id,
            number: i.number,
            kind: i.kind,
            status: i.status,
            invoiceDate: i.invoiceDate,
            dueDate: i.dueDate,
            projectId: i.projectId,
            project: `${p.number} ${p.name}`,
            client: clients.find((c) => c.id === i.clientAddressId)?.name ?? null,
            netCents: i.netCents,
            grossCents: i.grossCents,
            payableCents: payableOf(i),
            docStatus: s.docStatus,
            docStatusLabel: s.docStatusLabel,
            contract: i.addendumId ? (addenda.find((a) => a.id === i.addendumId)?.number ?? 'Nachtrag') : null,
            paymentStatus: s.paymentStatus,
            openCents: s.openCents,
            overdue: s.overdue,
            dunningLevel: s.dunningLevel,
            createdBy: users.find((u) => u.id === i.createdBy)?.displayName ?? null,
            canApprove:
              i.status === 'in_approval' && !isCreator && req.auth.can('invoice_out.approve', target) && (i.netCents < o.limit || req.auth.can('invoice_out.approve_large', target)),
          };
        });
    });
  });

  app.get('/invoices/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db((tx) => invoiceDetail(req, tx, id));
  });

  /** Neuer Entwurf mit Vorschlag: Leistungsstand je Phase = erbrachte Leistung (mindestens bisher abgerechnet). */
  app.post('/invoices', async (req) => {
    const body = CreateBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const project = await loadProjectRow(tx, body.projectId);
      const scope = await loadProjectScope(tx);
      req.auth.require('invoice_out.create', projectTarget(scope, project.id, req.auth.today));
      if (project.isOverheadProject || project.systemKind || !AFTER_COMMISSION.includes(project.status as ProjectStatus)) {
        throw new HttpError(409, 'conflict', 'Rechnungen gibt es für beauftragte Kundenprojekte.');
      }
      // 4.3 Rechnungsfolge: Hauptvertrag oder ein beauftragter Nachtrag des Projekts
      const calcs = await tx.select().from(schema.feeCalculation).where(eq(schema.feeCalculation.projectId, project.id)).orderBy(asc(schema.feeCalculation.sort));
      const addendum = body.addendumId ? calcs.find((c) => c.id === body.addendumId && c.kind === 'addendum') : null;
      if (body.addendumId && !addendum) throw new HttpError(404, 'not_found', 'Nachtrag nicht gefunden.');
      if (addendum && addendum.status !== 'commissioned') throw new HttpError(409, 'conflict', 'Rechnungen gibt es nur zu beauftragten Nachträgen.');
      const finals = await tx
        .select({ id: schema.invoice.id, addendumId: schema.invoice.addendumId })
        .from(schema.invoice)
        .where(and(eq(schema.invoice.projectId, project.id), eq(schema.invoice.kind, 'final'), eq(schema.invoice.status, 'released')));
      if (finals.some((f) => (f.addendumId ?? null) === (body.addendumId ?? null))) {
        throw new HttpError(409, 'conflict', addendum ? `Für den Nachtrag ${addendum.number} gibt es bereits eine Schlussrechnung.` : 'Für den Hauptvertrag gibt es bereits eine Schlussrechnung.');
      }
      const debtorId = (await debtorByProject(tx, [project.id])).get(project.id) ?? null;
      const [client] = debtorId ? await tx.select().from(schema.address).where(eq(schema.address.id, debtorId)) : [];
      // USt-Satz und Sicherheitseinbehalt aus dem Ansatz der Folge (Hauptvertrag: erster zugeordneter Ansatz), sonst Projekt
      const mains = calcs.filter((c) => c.kind === 'main');
      const calc = addendum ?? mains.find((c) => c.mappingMode === 'auto') ?? mains[0];
      const [row] = await tx
        .insert(schema.invoice)
        .values({
          tenantId: req.auth.tenantId,
          projectId: project.id,
          clientAddressId: debtorId,
          kind: body.kind,
          invoiceDate: body.manual?.invoiceDate ?? req.auth.today,
          vatRatePct: calc?.vatRatePct ?? project.vatRatePct,
          isManual: !!body.manual,
          externalNumber: body.manual?.externalNumber ?? null,
          retentionPct: calc?.retentionPct ?? '0',
          retentionMode: calc?.retentionMode ?? 'none',
          retentionFlatCents: calc?.retentionFlatCents ?? 0,
          addendumId: addendum?.id ?? null,
          format: client?.eInvoiceFormat ?? 'pdf',
        })
        .returning();
      const basis = await phaseBasis(tx, project.id, project.progressMode as ProgressMode, row!.id, addendum?.id ?? null);
      await rebuildLines(
        tx,
        req.auth.tenantId,
        row!,
        { phases: basis.filter((b) => body.kind === 'final' || b.proposalCents > b.previousCents).map((b) => ({ phaseId: b.phaseId, cumulativeCents: b.proposalCents })), extras: [], passThroughIds: [] },
        project.progressMode as ProgressMode,
      );
      return { id: row!.id };
    });
  });

  app.put('/invoices/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = UpdateBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const { inv, target } = await invoiceAccess(req, tx, id);
      req.auth.require('invoice_out.create', target);
      if (inv.status !== 'draft') throw new HttpError(409, 'conflict', 'Nur Entwürfe lassen sich ändern.');
      const project = await loadProjectRow(tx, inv.projectId);
      const set: Partial<typeof schema.invoice.$inferInsert> = {};
      if (body.vatRatePct !== undefined) Object.assign(set, { vatRatePct: body.vatRatePct, vatManual: true });
      if (body.vatAuto) set.vatManual = false;
      if (body.serviceFrom !== undefined) set.serviceFrom = body.serviceFrom;
      if (body.serviceUntil !== undefined) set.serviceUntil = body.serviceUntil;
      if ((body.serviceFrom ?? inv.serviceFrom) && (body.serviceUntil ?? inv.serviceUntil) && (body.serviceFrom ?? inv.serviceFrom)! > (body.serviceUntil ?? inv.serviceUntil)!) {
        throw new HttpError(400, 'validation', 'Der Leistungszeitraum beginnt nach seinem Ende.');
      }
      if (body.intro !== undefined) set.intro = body.intro;
      if (body.note !== undefined) set.note = body.note;
      if (body.dunningDays !== undefined) set.dunningDays = body.dunningDays;
      if (body.recipientAddressId !== undefined) {
        const [a] = await tx.select().from(schema.address).where(eq(schema.address.id, body.recipientAddressId));
        if (!a) throw new HttpError(404, 'not_found', 'Adresse nicht gefunden.');
        Object.assign(set, { clientAddressId: a.id, format: a.eInvoiceFormat ?? inv.format });
      }
      if (body.externalNumber !== undefined || body.invoiceDate !== undefined) {
        if (!inv.isManual) throw new HttpError(400, 'validation', 'Nummer und Rechnungsdatum vergibt die Freigabe; von Hand nur bei manuellen Rechnungen.');
        if (body.externalNumber !== undefined) set.externalNumber = body.externalNumber;
        if (body.invoiceDate !== undefined) set.invoiceDate = body.invoiceDate;
      }
      if (Object.keys(set).length) await tx.update(schema.invoice).set(set).where(eq(schema.invoice.id, id));
      const [fresh] = await tx.select().from(schema.invoice).where(eq(schema.invoice.id, id));
      const cur = await currentInput(tx, id);
      await rebuildLines(
        tx,
        req.auth.tenantId,
        fresh!,
        { phases: body.phases ?? cur.phases, extras: body.extras ?? cur.extras, passThroughIds: body.passThroughIds ?? cur.passThroughIds, travelItemIds: body.travelItemIds ?? cur.travelItemIds },
        project.progressMode as ProgressMode,
      );
      return { ok: true };
    });
  });

  app.delete('/invoices/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { inv, target } = await invoiceAccess(req, tx, id);
      req.auth.require('invoice_out.create', target);
      if (inv.status !== 'draft') throw new HttpError(409, 'conflict', 'Nur Entwürfe lassen sich löschen.');
      await tx.delete(schema.invoice).where(eq(schema.invoice.id, id));
      return { ok: true };
    });
  });

  app.post('/invoices/:id/submit', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { inv, target } = await invoiceAccess(req, tx, id);
      req.auth.require('invoice_out.create', target);
      if (inv.status !== 'draft') throw new HttpError(409, 'conflict', 'Nur Entwürfe lassen sich zur Freigabe geben.');
      if (inv.netCents === 0 && inv.retentionCents === 0) throw new HttpError(409, 'conflict', 'Die Rechnung hat keinen Betrag.');
      if (!inv.clientAddressId) throw new HttpError(409, 'conflict', 'Dem Projekt ist kein Auftraggeber zugeordnet.');
      await tx.update(schema.invoice).set({ status: 'in_approval', submittedAt: new Date(), submittedBy: req.auth.userId, returnComment: null }).where(eq(schema.invoice.id, id));
      return { ok: true };
    });
  });

  app.post('/invoices/:id/return', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { comment } = z.object({ comment: zText(500) }).parse(req.body ?? {});
    return req.auth.db(async (tx) => {
      const { inv, target } = await invoiceAccess(req, tx, id);
      req.auth.require('invoice_out.approve', target);
      if (inv.status !== 'in_approval') throw new HttpError(409, 'conflict', 'Die Rechnung ist nicht in der Freigabe.');
      await tx.update(schema.invoice).set({ status: 'draft', returnComment: comment ?? null }).where(eq(schema.invoice.id, id));
      return { ok: true };
    });
  });

  /** Freigabe: Vier-Augen-Prinzip, Betragsgrenze; Nummer, Rechnungsdatum, Fälligkeit, GoBD-Sperre, Erlösbuchung. */
  app.post('/invoices/:id/approve', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { inv, target } = await invoiceAccess(req, tx, id);
      req.auth.require('invoice_out.approve', target);
      if (inv.status !== 'in_approval') throw new HttpError(409, 'conflict', 'Die Rechnung ist nicht in der Freigabe.');
      if (inv.createdBy === req.auth.userId || inv.submittedBy === req.auth.userId) throw new HttpError(403, 'forbidden', 'Vier-Augen-Prinzip: Ersteller geben nicht selbst frei (7.1).');
      const o = await optionsOf(tx);
      const project = await loadProjectRow(tx, inv.projectId);
      // Leistungsstände gegen den aktuellen Abrechnungsstand prüfen (inzwischen freigegebene Rechnungen)
      // 7.1 manuelle Rechnung: Datum von Hand; USt-Satz nach Leistungszeitraum zum Rechnungsdatum
      const invoiceDay = inv.isManual ? isoDate(inv.invoiceDate) : req.auth.today;
      const totals = await rebuildLines(tx, req.auth.tenantId, { ...inv, invoiceDate: invoiceDay }, await currentInput(tx, id), project.progressMode as ProgressMode);
      if (totals.netCents >= o.limit) req.auth.require('invoice_out.approve_large', target);
      const [client] = inv.clientAddressId ? await tx.select().from(schema.address).where(eq(schema.address.id, inv.clientAddressId)) : [];
      const today = invoiceDay;
      if (inv.isManual) {
        if (!inv.externalNumber) throw new HttpError(400, 'validation', 'Bitte die Nummer der extern erstellten Rechnung angeben.');
        const [dup] = await tx.select({ id: schema.invoice.id }).from(schema.invoice).where(eq(schema.invoice.number, inv.externalNumber));
        if (dup) throw new HttpError(409, 'conflict', `Die Rechnungsnummer ${inv.externalNumber} ist bereits vergeben.`);
      }
      const number = inv.isManual ? inv.externalNumber! : await nextInvoiceNumber(tx, req.auth.tenantId, today, await numberUnit(tx, inv.projectId, today));
      await tx
        .update(schema.invoice)
        .set({
          status: 'released',
          number,
          invoiceDate: today,
          // 7.1 Fälligkeit: Zahlungsziel des Auftraggebers, sonst Standard des Mandanten (14 Tage)
          dueDate: dueDate(today, client?.paymentTermDays ?? o.paymentTermDays),
          approvedAt: new Date(),
          approvedBy: req.auth.userId,
          lockedAt: new Date(),
          // 7.5 Empfänger zum Zeitpunkt der Freigabe festhalten
          recipient: recipientSnapshot(client, project.salutationOverride),
        })
        .where(eq(schema.invoice.id, id));
      await syncInvoicePostings(tx, req.auth.tenantId, id);
      return { ok: true, number };
    });
  });

  /** Storno: eigene Stornorechnung mit Gegenbuchung; die Rechnung wird „storniert“ (GoBD: kein Löschen). */
  app.post('/invoices/:id/cancel', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    return req.auth.db(async (tx) => {
      const { inv, target } = await invoiceAccess(req, tx, id);
      req.auth.require('invoice_out.approve', target);
      if (inv.status !== 'released' || inv.kind === 'cancellation') throw new HttpError(409, 'conflict', 'Nur freigegebene Rechnungen lassen sich stornieren.');
      const allocs = await tx.select().from(schema.paymentAllocation).where(eq(schema.paymentAllocation.invoiceId, id));
      if (allocs.length) throw new HttpError(409, 'conflict', 'Der Rechnung sind Zahlungen zugeordnet; bitte zuerst die Zahlung umbuchen.');
      const [wo] = await tx.select({ id: schema.invoiceWriteOff.id }).from(schema.invoiceWriteOff).where(eq(schema.invoiceWriteOff.invoiceId, id));
      if (wo) throw new HttpError(409, 'conflict', 'Für die Rechnung ist ein Zahlungsausfall erfasst.');
      // bereits per Teilstorno stornierte Beträge storniert die Stornorechnung nicht noch einmal
      const partialDocs = await tx.select().from(schema.invoice).where(and(eq(schema.invoice.cancelsInvoiceId, id), eq(schema.invoice.kind, 'partial_cancellation')));
      const partialLines = partialDocs.length ? await tx.select().from(schema.invoiceLine).where(inArray(schema.invoiceLine.invoiceId, partialDocs.map((d) => d.id))) : [];
      const sumOf = (k: 'netCents' | 'vatCents' | 'grossCents' | 'passThroughCents' | 'grossAdjustmentCents') => partialDocs.reduce((x, d) => x + d[k], 0);
      const today = req.auth.today;
      const number = await nextInvoiceNumber(tx, req.auth.tenantId, today, await numberUnit(tx, inv.projectId, today));
      const [storno] = await tx
        .insert(schema.invoice)
        .values({
          tenantId: req.auth.tenantId,
          projectId: inv.projectId,
          clientAddressId: inv.clientAddressId,
          kind: 'cancellation',
          cancelsInvoiceId: inv.id,
          invoiceDate: today,
          dueDate: today,
          vatRatePct: inv.vatRatePct,
          vatManual: true,
          netCents: -(inv.netCents + sumOf('netCents')),
          vatCents: -(inv.vatCents + sumOf('vatCents')),
          grossCents: -(inv.grossCents + sumOf('grossCents')),
          // Einbehalt, Brutto-Zu-/Abschläge und durchlaufende Posten werden mit storniert (Zahlbetrag 0)
          retentionCents: -inv.retentionCents,
          grossAdjustmentCents: -(inv.grossAdjustmentCents + sumOf('grossAdjustmentCents')),
          passThroughCents: -(inv.passThroughCents + sumOf('passThroughCents')),
          note: reason,
          intro: `Storno der Rechnung ${inv.number}`,
          format: inv.format,
          addendumId: inv.addendumId,
          recipient: inv.recipient,
        })
        .returning();
      const lines = await tx.select().from(schema.invoiceLine).where(eq(schema.invoiceLine.invoiceId, id));
      // Zeilen der Ursprungsrechnung abzüglich der Teilstornos (gleiche Phase und Art)
      const rest = lines
        .map((l) => ({ ...l, netCents: l.netCents + partialLines.filter((p) => p.phaseId === l.phaseId && p.kind === l.kind && p.description === l.description).reduce((x, p) => x + p.netCents, 0) }))
        .filter((l) => l.netCents !== 0);
      if (rest.length) {
        await tx.insert(schema.invoiceLine).values(
          rest.map((l) => ({ tenantId: req.auth.tenantId, invoiceId: storno!.id, phaseId: l.phaseId, sort: l.sort, kind: l.kind, description: l.description, cumulativeCents: null, previousCents: null, netCents: -l.netCents, passThroughItemId: l.passThroughItemId })),
        );
      }
      // durchlaufende Posten und übernommene Reisekosten werden wieder frei (neu weiterberechenbar)
      await tx.update(schema.passThroughItem).set({ invoiceId: null }).where(eq(schema.passThroughItem.invoiceId, id));
      await tx.update(schema.travelItem).set({ invoiceId: null }).where(eq(schema.travelItem.invoiceId, id));
      await tx
        .update(schema.invoice)
        .set({ status: 'released', number, submittedAt: new Date(), submittedBy: req.auth.userId, approvedAt: new Date(), approvedBy: req.auth.userId, lockedAt: new Date() })
        .where(eq(schema.invoice.id, storno!.id));
      try {
        await tx.update(schema.invoice).set({ status: 'cancelled' }).where(eq(schema.invoice.id, id));
      } catch (e) {
        conflictFrom(e, LOCKED);
      }
      await syncInvoicePostings(tx, req.auth.tenantId, storno!.id);
      return { ok: true, id: storno!.id, number };
    });
  });

  /**
   * 7.1 Teilstorno: einzelne Positionen (ganz oder teilweise) per Teilstornorechnung zurücknehmen; die Rechnung bleibt
   * gültig, ihr offener Posten und der Erlös sinken. Wie das Storno sofort freigegeben (Freigaberecht).
   */
  app.post('/invoices/:id/partial-cancel', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z
      .object({ reason: z.string().trim().min(3).max(500), lines: z.array(z.object({ lineId: z.uuid(), netCents: z.number().int().min(1) })).min(1).max(100) })
      .strict()
      .parse(req.body);
    return req.auth.db(async (tx) => {
      const { inv, target } = await invoiceAccess(req, tx, id);
      req.auth.require('invoice_out.approve', target);
      if (inv.status !== 'released' || isCancellationKind(inv.kind)) throw new HttpError(409, 'conflict', 'Teilstorno gibt es nur für freigegebene Rechnungen.');
      const lines = await tx.select().from(schema.invoiceLine).where(eq(schema.invoiceLine.invoiceId, id));
      const prevDocs = await tx.select({ id: schema.invoice.id }).from(schema.invoice).where(and(eq(schema.invoice.cancelsInvoiceId, id), eq(schema.invoice.kind, 'partial_cancellation')));
      const prevLines = prevDocs.length ? await tx.select().from(schema.invoiceLine).where(inArray(schema.invoiceLine.invoiceId, prevDocs.map((d) => d.id))) : [];
      const chosen = body.lines.map((x) => {
        const l = lines.find((y) => y.id === x.lineId);
        if (!l || !(REVENUE_KINDS as readonly string[]).includes(l.kind) || l.netCents <= 0) throw new HttpError(400, 'validation', 'Nur Honorar-, Zeithonorar- und Nebenkostenpositionen lassen sich teilweise stornieren.');
        const already = -prevLines.filter((p) => p.phaseId === l.phaseId && p.kind === l.kind && p.description === l.description).reduce((x2, p) => x2 + p.netCents, 0);
        if (x.netCents > l.netCents - already) throw new HttpError(400, 'validation', `„${l.description}“: höchstens ${((l.netCents - already) / 100).toFixed(2).replace('.', ',')} € stornierbar.`);
        return { l, netCents: x.netCents };
      });
      const totals = invoiceTotals(chosen.map((c) => -c.netCents), inv.vatRatePct);
      const states = await loadInvoiceStates(tx, req.auth.today, [inv.projectId]);
      const st = states.find((x) => x.id === id)!;
      if (-totals.grossCents > st.openCents + st.paidCents) throw new HttpError(409, 'conflict', 'Das Teilstorno übersteigt den Rechnungsbetrag.');
      const today = req.auth.today;
      const number = await nextInvoiceNumber(tx, req.auth.tenantId, today, await numberUnit(tx, inv.projectId, today));
      const [doc] = await tx
        .insert(schema.invoice)
        .values({
          tenantId: req.auth.tenantId,
          projectId: inv.projectId,
          clientAddressId: inv.clientAddressId,
          kind: 'partial_cancellation',
          cancelsInvoiceId: inv.id,
          invoiceDate: today,
          dueDate: today,
          vatRatePct: inv.vatRatePct,
          vatManual: true,
          ...totals,
          note: body.reason,
          intro: `Teilstorno der Rechnung ${inv.number}`,
          format: inv.format,
          addendumId: inv.addendumId,
          recipient: inv.recipient,
        })
        .returning();
      await tx.insert(schema.invoiceLine).values(
        chosen.map((c, i) => ({ tenantId: req.auth.tenantId, invoiceId: doc!.id, phaseId: c.l.phaseId, sort: i, kind: c.l.kind, description: c.l.description, cumulativeCents: null, previousCents: null, netCents: -c.netCents })),
      );
      await tx
        .update(schema.invoice)
        .set({ status: 'released', number, submittedAt: new Date(), submittedBy: req.auth.userId, approvedAt: new Date(), approvedBy: req.auth.userId, lockedAt: new Date() })
        .where(eq(schema.invoice.id, doc!.id));
      await syncInvoicePostings(tx, req.auth.tenantId, doc!.id);
      return { ok: true, id: doc!.id, number };
    });
  });

  /** 7.3 Zahlungsausfall (teilweise oder vollständig): schließt den offenen Posten und mindert den Erlös der Phasen. */
  app.post('/invoices/:id/write-off', async (req) => {
    req.auth.require('payments.manage', {});
    const { id } = IdParams.parse(req.params);
    const body = z.object({ date: zDate, amountCents: z.number().int().min(1).optional(), reason: z.string().trim().min(3).max(500) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const { inv } = await invoiceAccess(req, tx, id);
      const [st] = (await loadInvoiceStates(tx, req.auth.today, [inv.projectId])).filter((x) => x.id === id);
      if (!st || !st.isOpenItem || st.openCents <= 0) throw new HttpError(409, 'conflict', 'Die Rechnung hat keinen offenen Betrag.');
      const amount = body.amountCents ?? st.openCents;
      if (amount > st.openCents) throw new HttpError(400, 'validation', 'Der Ausfall übersteigt den offenen Betrag.');
      const locked = await lockedThrough(tx);
      if (locked && body.date <= locked) throw new HttpError(409, 'in_locked_period', `Der Zeitraum bis ${locked} ist gesperrt.`);
      await tx.insert(schema.invoiceWriteOff).values({ tenantId: req.auth.tenantId, invoiceId: id, date: body.date, amountCents: amount, reason: body.reason, createdBy: req.auth.userId });
      await syncInvoicePostings(tx, req.auth.tenantId, id);
      return { ok: true, amountCents: amount };
    });
  });

  app.delete('/invoice-write-offs/:id', async (req) => {
    req.auth.require('payments.manage', {});
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const [w] = await tx.select().from(schema.invoiceWriteOff).where(eq(schema.invoiceWriteOff.id, id));
      if (!w) throw new HttpError(404, 'not_found', 'Zahlungsausfall nicht gefunden.');
      const locked = await lockedThrough(tx);
      if (locked && isoDate(w.date) <= locked) throw new HttpError(409, 'in_locked_period', `Der Zeitraum bis ${locked} ist gesperrt.`);
      await tx.delete(schema.invoiceWriteOff).where(eq(schema.invoiceWriteOff.id, id));
      await syncInvoicePostings(tx, req.auth.tenantId, w.invoiceId);
      return { ok: true };
    });
  });

  /** 7.3 Übergabe an Inkasso (oder zurücknehmen); keine weiteren Mahnungen */
  app.post('/invoices/:id/collection', async (req) => {
    req.auth.require('payments.manage', {});
    const { id } = IdParams.parse(req.params);
    const body = z.object({ since: zDate.nullable(), note: zText(500) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const { inv } = await invoiceAccess(req, tx, id);
      if (inv.status !== 'released' || isCancellationKind(inv.kind)) throw new HttpError(409, 'conflict', 'Nur offene Posten lassen sich an das Inkasso übergeben.');
      await tx.update(schema.invoice).set({ collectionSince: body.since, collectionNote: body.since ? (body.note ?? null) : null }).where(eq(schema.invoice.id, id));
      return { ok: true };
    });
  });

  /* 7.1 Durchlaufende Posten je Projekt ------------------------------------------------------------- */

  app.get('/projects/:id/pass-through-items', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      const target = projectTarget(scope, id, req.auth.today);
      if (!canSeeMoney(req, target)) throw new HttpError(404, 'not_found', 'Projekt nicht gefunden.');
      const [items, invoices, states] = await inSeries(
        () => tx.select().from(schema.passThroughItem).where(eq(schema.passThroughItem.projectId, id)).orderBy(asc(schema.passThroughItem.date)),
        () => tx.select({ id: schema.invoice.id, number: schema.invoice.number, status: schema.invoice.status }).from(schema.invoice).where(eq(schema.invoice.projectId, id)),
        () => loadInvoiceStates(tx, req.auth.today, [id]),
      );
      return {
        canEdit: req.auth.can('invoice_out.create', target),
        items: items.map((x) => {
          const inv = invoices.find((i) => i.id === x.invoiceId);
          const st = states.find((i) => i.id === x.invoiceId);
          // Status neu → weiterberechnet → erstattet (Rechnung bezahlt)
          const status = !inv || inv.status === 'draft' || inv.status === 'in_approval' ? 'new' : st && st.openCents <= 0 && st.paidCents > 0 ? 'refunded' : 'invoiced';
          return { ...x, invoiceNumber: inv?.number ?? null, invoiceStatus: inv?.status ?? null, status, statusLabel: { new: 'neu', invoiced: 'weiterberechnet', refunded: 'erstattet' }[status] };
        }),
      };
    });
  });

  app.post('/projects/:id/pass-through-items', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z
      .object({ date: zDate, description: z.string().trim().min(1).max(300), receiptNo: zText(60), amountCents: z.number().int().min(1).max(100_000_000_00), addendumId: z.uuid().nullable().default(null) })
      .strict()
      .parse(req.body);
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      req.auth.require('invoice_out.create', projectTarget(scope, id, req.auth.today));
      const [row] = await tx.insert(schema.passThroughItem).values({ tenantId: req.auth.tenantId, projectId: id, ...body, receiptNo: body.receiptNo ?? null, createdBy: req.auth.userId }).returning({ id: schema.passThroughItem.id });
      return { id: row!.id };
    });
  });

  app.delete('/pass-through-items/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const [x] = await tx.select().from(schema.passThroughItem).where(eq(schema.passThroughItem.id, id));
      if (!x) throw new HttpError(404, 'not_found', 'Posten nicht gefunden.');
      const scope = await loadProjectScope(tx);
      req.auth.require('invoice_out.create', projectTarget(scope, x.projectId, req.auth.today));
      if (x.invoiceId) throw new HttpError(409, 'conflict', 'Der Posten ist einer Rechnung zugeordnet.');
      await tx.delete(schema.passThroughItem).where(eq(schema.passThroughItem.id, id));
      return { ok: true };
    });
  });

  /** 7.1 zentrale Umsatzsteuersätze (Anzeige; Pflege über die zentrale Vorlage) */
  app.get('/vat-rates', async (req) =>
    req.auth.db(async (tx) => {
      const [rates, country] = await inSeries(() => loadVatRates(tx), () => tenantCountry(tx, req.auth.tenantId));
      return { tenantCountry: country, rates };
    }),
  );

  /** Vorschlag für einen Entwurf (Phasen mit Honorar, bisher abgerechnet, erbrachte Leistung). */
  app.get('/projects/:id/invoice-basis', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const project = await loadProjectRow(tx, id);
      const scope = await loadProjectScope(tx);
      const target = projectTarget(scope, id, req.auth.today);
      if (!canSeeMoney(req, target)) throw new HttpError(404, 'not_found', 'Projekt nicht gefunden.');
      const { addendumId } = z.object({ addendumId: z.uuid().optional() }).parse(req.query);
      return { phases: await phaseBasis(tx, id, project.progressMode as ProgressMode, undefined, addendumId ?? null) };
    });
  });

  /* 7.3 Zahlungen, offene Posten, Kontostände ----------------------------------------------------- */

  app.get('/open-items', async (req) => {
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      const [states, projects, clients] = await inSeries(
        () => loadInvoiceStates(tx, req.auth.today),
        () => tx.select({ id: schema.project.id, number: schema.project.number, name: schema.project.name }).from(schema.project),
        () => tx.select({ id: schema.address.id, name: schema.address.name }).from(schema.address),
      );
      const balances = await latestBalances(tx);
      return {
        canManage: req.auth.can('payments.manage', {}),
        lastBalanceDate: balances.reduce<string | null>((m, b) => (!m || b.date > m ? b.date : m), null),
        items: states
          .filter((s) => s.isOpenItem && canSeeMoney(req, projectTarget(scope, s.projectId, req.auth.today)))
          .sort((a, b) => ((a.dueDate ?? '') < (b.dueDate ?? '') ? -1 : 1))
          .map((s) => {
            const p = projects.find((x) => x.id === s.projectId)!;
            return {
              ...s,
              project: `${p.number} ${p.name}`,
              client: clients.find((c) => c.id === s.clientAddressId)?.name ?? null,
              daysOverdue: s.overdue ? Math.round((Date.parse(req.auth.today) - Date.parse(s.dueDate!)) / 86_400_000) : 0,
            };
          }),
      };
    });
  });

  app.get('/payments', async (req) => {
    req.auth.require('payments.manage', {});
    const { year } = z.object({ year: z.coerce.number().int().default(Number(req.auth.today.slice(0, 4))) }).parse(req.query);
    return req.auth.db(async (tx) => {
      const [payments, allocations, invoices, clients, banks] = await inSeries(
        () => tx.select().from(schema.payment).orderBy(desc(schema.payment.date)),
        () => tx.select().from(schema.paymentAllocation),
        () => tx.select({ id: schema.invoice.id, number: schema.invoice.number }).from(schema.invoice),
        () => tx.select({ id: schema.address.id, name: schema.address.name }).from(schema.address),
        () => tx.select().from(schema.bankAccount),
      );
      return payments
        .filter((p) => p.date.startsWith(String(year)))
        .map((p) => ({
          ...p,
          payer: clients.find((c) => c.id === p.payerAddressId)?.name ?? null,
          bank: banks.find((b) => b.id === p.bankAccountId)?.name ?? null,
          allocations: allocations
            .filter((a) => a.paymentId === p.id)
            .map((a) => ({ ...a, number: invoices.find((i) => i.id === a.invoiceId)?.number ?? null, differenceLabel: a.differenceReason ? DIFFERENCE_LABELS[a.differenceReason as keyof typeof DIFFERENCE_LABELS] : null })),
        }));
    });
  });

  /** Zahlungseingang erfassen und zuordnen; Teilzahlung bleibt offen, Skonto/Einbehalt als Differenz mit Grund. */
  app.post('/payments', async (req) => {
    req.auth.require('payments.manage', {});
    const body = PaymentBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const states = await loadInvoiceStates(tx, req.auth.today);
      const allocated = body.allocations.reduce((s, a) => s + a.amountCents, 0);
      if (allocated > body.amountCents) throw new HttpError(400, 'validation', 'Die Zuordnungen übersteigen den Zahlbetrag.');
      for (const a of body.allocations) {
        const s = states.find((x) => x.id === a.invoiceId);
        if (!s || !s.isOpenItem) throw new HttpError(409, 'conflict', 'Die Rechnung ist kein offener Posten.');
        if (a.amountCents + a.differenceCents > s.openCents) throw new HttpError(409, 'conflict', `Zahlung und Differenz übersteigen den offenen Betrag der Rechnung ${s.number}.`);
        if (a.differenceCents !== 0 && !a.differenceReason) throw new HttpError(400, 'validation', 'Für eine Differenz ist ein Grund nötig (Skonto, Einbehalt, sonstige).');
      }
      const [p] = await tx
        .insert(schema.payment)
        .values({ tenantId: req.auth.tenantId, date: body.date, amountCents: body.amountCents, bankAccountId: body.bankAccountId, payerAddressId: body.payerAddressId, reference: body.reference ?? null, receiptNo: body.receiptNo ?? null, internalNote: body.internalNote ?? null, printNote: body.printNote ?? null })
        .returning({ id: schema.payment.id });
      if (body.allocations.length) {
        await tx.insert(schema.paymentAllocation).values(
          body.allocations.map((a) => ({ tenantId: req.auth.tenantId, paymentId: p!.id, invoiceId: a.invoiceId, amountCents: a.amountCents, differenceCents: a.differenceCents, differenceReason: a.differenceCents ? a.differenceReason : null })),
        );
      }
      return { id: p!.id };
    });
  });

  app.delete('/payments/:id', async (req) => {
    req.auth.require('payments.manage', {});
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const [p] = await tx.select().from(schema.payment).where(eq(schema.payment.id, id));
      if (!p) throw new HttpError(404, 'not_found', 'Zahlung nicht gefunden.');
      if (p.source !== 'manual') throw new HttpError(409, 'conflict', 'Importierte Zahlungen werden nicht gelöscht.');
      await tx.delete(schema.payment).where(eq(schema.payment.id, id));
      return { ok: true };
    });
  });

  app.get('/bank-balances', async (req) => {
    req.auth.requireAnywhere('payments.manage');
    return req.auth.db(async (tx) => {
      const [accounts, balances] = await inSeries(() => tx.select().from(schema.bankAccount), () => tx.select().from(schema.bankBalance).orderBy(desc(schema.bankBalance.date)));
      return { accounts: accounts.map((a) => ({ id: a.id, name: a.name, iban: a.iban, isDefault: a.isDefault, latest: balances.find((b) => b.bankAccountId === a.id) ?? null })), balances };
    });
  });

  app.post('/bank-balances', async (req) => {
    req.auth.require('payments.manage', {});
    const body = z.object({ bankAccountId: z.uuid(), date: zDate, balanceCents: zCentsInt }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      await tx
        .insert(schema.bankBalance)
        .values({ tenantId: req.auth.tenantId, ...body })
        .onConflictDoUpdate({ target: [schema.bankBalance.tenantId, schema.bankBalance.bankAccountId, schema.bankBalance.date], set: { balanceCents: body.balanceCents } });
      return { ok: true };
    });
  });

  /* 7.4 Mahnwesen ---------------------------------------------------------------------------------- */

  app.get('/dunning/proposal', async (req) => {
    req.auth.requireAnywhere('payments.manage');
    return req.auth.db(async (tx) => {
      const balances = await latestBalances(tx);
      const lastBalanceDate = balances.reduce<string | null>((m, b) => (!m || b.date > m ? b.date : m), null);
      const rates = await tx.select({ validFrom: schema.interestBaseRate.validFrom }).from(schema.interestBaseRate);
      return {
        lastBalanceDate,
        paymentsCurrent: !!lastBalanceDate && lastBalanceDate >= addDays(req.auth.today, -7),
        // Regel (Entscheidung Phase 7): Basiszinssatz jedes Halbjahr durch die Verwaltung pflegen
        halfYear: halfYearStart(req.auth.today),
        baseRateMissing: baseRateMissing(rates, req.auth.today),
        rows: await dunningProposal(req, tx, req.auth.today),
      };
    });
  });

  /** Mahnungen gesammelt erzeugen – nur mit aktuellem Zahlungsstand (Kontostand der letzten 7 Tage, 7.4). */
  app.post('/dunning', async (req) => {
    req.auth.require('payments.manage', {});
    const body = z.object({ invoiceIds: z.array(z.uuid()).min(1).max(200), sentVia: z.enum(['print', 'mail']).default('print'), joint: z.boolean().default(false) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const balances = await latestBalances(tx);
      const last = balances.reduce<string | null>((m, b) => (!m || b.date > m ? b.date : m), null);
      if (!last || last < addDays(req.auth.today, -7)) {
        throw new HttpError(409, 'payments_not_current', 'Bitte zuerst die Zahlungseingänge abgleichen und den aktuellen Kontostand erfassen; so werden keine bezahlten Rechnungen gemahnt (7.4).');
      }
      const proposal = await dunningProposal(req, tx, req.auth.today);
      const rates = await tx.select({ validFrom: schema.interestBaseRate.validFrom }).from(schema.interestBaseRate);
      const withInterest = proposal.filter((r) => body.invoiceIds.includes(r.invoiceId) && (r.next?.level ?? 0) >= 2);
      if (withInterest.length && baseRateMissing(rates, req.auth.today)) {
        const h = halfYearStart(req.auth.today);
        throw new HttpError(
          409,
          'base_rate_missing',
          `Der Basiszinssatz ab ${h.split('-').reverse().join('.')} fehlt. Die Verwaltung pflegt ihn jedes Halbjahr (Mahnwesen → Basiszinssatz); ohne ihn keine Mahnung mit Verzugszinsen.`,
        );
      }
      const created: string[] = [];
      // 7.4 Mahnnummer automatisch; offene Rechnungen eines Ansatzes (Projekt + Rechnungsfolge) gemeinsam mahnen
      const numbers = new Map<string, string>();
      for (const id of body.invoiceIds) {
        const r = proposal.find((x) => x.invoiceId === id);
        if (!r || !r.next || r.blocked) throw new HttpError(409, 'conflict', `Für die Rechnung ${r?.number ?? ''} ist keine Mahnung fällig (oder sie ist gesperrt).`);
        const key = body.joint ? `${r.projectId}:${r.addendumId ?? ''}` : id;
        if (!numbers.has(key)) numbers.set(key, await nextDunningNumber(tx, req.auth.tenantId, req.auth.today));
        const [d] = await tx
          .insert(schema.dunning)
          .values({
            tenantId: req.auth.tenantId,
            invoiceId: id,
            level: r.next.level,
            date: req.auth.today,
            openCents: r.openCents,
            feeCents: r.next.feeCents,
            interestCents: r.next.interestCents,
            flatFeeCents: r.next.flatFeeCents,
            interestBasis: r.next.interestBasis,
            sentVia: body.sentVia,
            number: numbers.get(key)!,
          })
          .returning({ id: schema.dunning.id });
        created.push(d!.id);
      }
      return { created };
    });
  });

  app.get('/dunnings', async (req) => {
    req.auth.requireAnywhere('payments.manage');
    return req.auth.db(async (tx) => {
      const [dunnings, invoices, projects, clients] = await inSeries(
        () => tx.select().from(schema.dunning).orderBy(desc(schema.dunning.date), desc(schema.dunning.level)),
        () => tx.select({ id: schema.invoice.id, number: schema.invoice.number, projectId: schema.invoice.projectId, clientAddressId: schema.invoice.clientAddressId }).from(schema.invoice),
        () => tx.select({ id: schema.project.id, number: schema.project.number, name: schema.project.name }).from(schema.project),
        () => tx.select({ id: schema.address.id, name: schema.address.name }).from(schema.address),
      );
      return dunnings.map((d) => {
        const i = invoices.find((x) => x.id === d.invoiceId)!;
        const p = projects.find((x) => x.id === i.projectId)!;
        return { ...d, label: DUNNING_LEVEL_LABELS[d.level - 1], invoiceNumber: i.number, project: `${p.number} ${p.name}`, client: clients.find((c) => c.id === i.clientAddressId)?.name ?? null };
      });
    });
  });

  /** Druckansicht einer Mahnung (Anredeformel des Auftraggebers). */
  app.get('/dunnings/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const [d] = await tx.select().from(schema.dunning).where(eq(schema.dunning.id, id));
      if (!d) throw new HttpError(404, 'not_found', 'Mahnung nicht gefunden.');
      const invoice = await invoiceDetail(req, tx, d.invoiceId);
      // gemeinsame Mahnung: alle Rechnungen mit derselben Mahnnummer
      const siblings = d.number ? (await tx.select().from(schema.dunning).where(eq(schema.dunning.number, d.number))).filter((x) => x.id !== d.id) : [];
      const others = [];
      for (const x of siblings) {
        const inv = await invoiceDetail(req, tx, x.invoiceId);
        others.push({ ...x, label: DUNNING_LEVEL_LABELS[x.level - 1], invoice: { id: inv.id, number: inv.number, invoiceDate: inv.invoiceDate, dueDate: inv.dueDate, payableCents: inv.payableCents, state: inv.state } });
      }
      return { ...d, label: DUNNING_LEVEL_LABELS[d.level - 1], invoice, others };
    });
  });

  app.get('/dunning-blocks', async (req) => {
    req.auth.requireAnywhere('payments.manage');
    return req.auth.db(async (tx) => {
      const [blocks, invoices, clients] = await inSeries(
        () => tx.select().from(schema.dunningBlock).orderBy(desc(schema.dunningBlock.createdAt)),
        () => tx.select({ id: schema.invoice.id, number: schema.invoice.number }).from(schema.invoice),
        () => tx.select({ id: schema.address.id, name: schema.address.name }).from(schema.address),
      );
      return blocks.map((b) => ({ ...b, number: invoices.find((i) => i.id === b.invoiceId)?.number ?? null, client: clients.find((c) => c.id === b.addressId)?.name ?? null }));
    });
  });

  app.post('/dunning-blocks', async (req) => {
    req.auth.require('payments.manage', {});
    const body = z
      .object({ invoiceId: z.uuid().nullable().default(null), addressId: z.uuid().nullable().default(null), reason: z.string().trim().min(3).max(300), until: zDate.nullable().default(null) })
      .strict()
      .refine((b) => (b.invoiceId === null) !== (b.addressId === null), 'Sperre gilt für eine Rechnung oder einen Auftraggeber.')
      .parse(req.body);
    return req.auth.db(async (tx) => {
      await tx.insert(schema.dunningBlock).values({ tenantId: req.auth.tenantId, ...body });
      return { ok: true };
    });
  });

  app.delete('/dunning-blocks/:id', async (req) => {
    req.auth.require('payments.manage', {});
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      await tx.delete(schema.dunningBlock).where(eq(schema.dunningBlock.id, id));
      return { ok: true };
    });
  });

  app.get('/settings/dunning', async (req) => {
    req.auth.requireAnywhere('payments.manage');
    return req.auth.db(async (tx) => {
      const [levels, rates, [o]] = await inSeries(
        () => tx.select().from(schema.dunningLevel).orderBy(asc(schema.dunningLevel.level)),
        () => tx.select().from(schema.interestBaseRate).orderBy(desc(schema.interestBaseRate.validFrom)),
        () => tx.select().from(schema.tenantOptions),
      );
      return {
        canEdit: req.auth.can('settings.edit', {}),
        levels: levels.map((l) => ({ ...l, label: DUNNING_LEVEL_LABELS[l.level - 1] })),
        baseRates: rates,
        invoiceApprovalLimitCents: o?.invoiceApprovalLimitCents ?? 5_000_000,
        incomingApprovalLimitCents: o?.incomingApprovalLimitCents ?? 5_000_000,
        invoiceNumberPattern: o?.invoiceNumberPattern ?? 'RE-{JJJJ}-{NNNN}',
        invoiceNumberPerUnit: o?.invoiceNumberPerUnit ?? false,
        offerNumberPattern: o?.offerNumberPattern ?? 'AN-{JJJJ}-{NNNN}',
        offerValidDays: o?.offerValidDays ?? 30,
        dunningNumberPattern: o?.dunningNumberPattern ?? 'MA-{JJJJ}-{NNNN}',
        paymentTermDays: o?.paymentTermDays ?? 14,
        warnBillableCents: o?.warnBillableCents ?? 1_000_000,
        warnBillableDays: o?.warnBillableDays ?? 30,
        vatTaxation: o?.vatTaxation ?? 'accrual',
        vatPeriod: o?.vatPeriod ?? 'month',
        vatExtension: o?.vatExtension ?? false,
        vatSpecialPrepaymentCents: o?.vatSpecialPrepaymentCents ?? 0,
      };
    });
  });

  /** 7.4 Basiszinssatz je Mandant – die Verwaltung pflegt ihn jedes Halbjahr (Entscheidung Phase 7). */
  app.get('/interest-rates', async (req) => {
    req.auth.requireAnywhere('payments.manage');
    return req.auth.db(async (tx) => {
      const [rates, template] = await inSeries(
        () => tx.select().from(schema.interestBaseRate).orderBy(desc(schema.interestBaseRate.validFrom)),
        () => tx.select().from(schema.baseInterestRate).orderBy(desc(schema.baseInterestRate.validFrom)),
      );
      return {
        canEdit: req.auth.can('payments.manage', {}),
        halfYear: halfYearStart(req.auth.today),
        missing: baseRateMissing(rates, req.auth.today),
        rates: rates.map((r) => ({ validFrom: r.validFrom, ratePct: r.ratePct, updatedAt: r.updatedAt })),
        template: template.map((r) => ({ validFrom: r.validFrom, ratePct: r.ratePct })),
      };
    });
  });

  app.put('/interest-rates', async (req) => {
    req.auth.require('payments.manage', {});
    const body = z
      .object({
        validFrom: zDate.refine((d) => /-(01-01|07-01)$/.test(d), 'Der Basiszinssatz gilt ab 1.1. oder 1.7.'),
        ratePct: z.union([z.number(), z.string()]).transform((v) => String(v).replace(',', '.')).refine((v) => /^-?\d{1,2}(\.\d{1,3})?$/.test(v), 'Satz ungültig'),
      })
      .strict()
      .parse(req.body);
    return req.auth.db(async (tx) => {
      try {
        await tx
          .insert(schema.interestBaseRate)
          .values({ tenantId: req.auth.tenantId, validFrom: body.validFrom, ratePct: body.ratePct })
          .onConflictDoUpdate({ target: [schema.interestBaseRate.tenantId, schema.interestBaseRate.validFrom], set: { ratePct: body.ratePct } });
      } catch (e) {
        conflictFrom(e, { interest_base_rate_range_ck: 'Der Satz liegt außerhalb von −10 bis 20 %.' });
      }
      return { ok: true };
    });
  });

  app.put('/settings/billing', async (req) => {
    req.auth.require('settings.edit', {});
    const body = z
      .object({
        levels: z.array(z.object({ level: z.number().int().min(1).max(4), daysAfterPrevious: z.number().int().min(0).max(365), feeCents: z.number().int().min(0).max(100_000) })).max(4).optional(),
        invoiceApprovalLimitCents: z.number().int().min(0).optional(),
        incomingApprovalLimitCents: z.number().int().min(0).optional(),
        invoiceNumberPattern: z
          .string()
          .trim()
          .min(3)
          .max(40)
          .superRefine((v, ctx) => {
            const e = invoiceNumberPatternError(v);
            if (e) ctx.addIssue({ code: 'custom', message: e });
          })
          .optional(),
        invoiceNumberPerUnit: z.boolean().optional(),
        offerNumberPattern: z
          .string()
          .trim()
          .min(3)
          .max(40)
          .superRefine((v, ctx) => {
            const e = invoiceNumberPatternError(v);
            if (e) ctx.addIssue({ code: 'custom', message: e });
          })
          .optional(),
        offerValidDays: z.number().int().min(1).max(365).optional(),
        dunningNumberPattern: z
          .string()
          .trim()
          .min(3)
          .max(40)
          .superRefine((v, ctx) => {
            const e = invoiceNumberPatternError(v);
            if (e) ctx.addIssue({ code: 'custom', message: e });
          })
          .optional(),
        paymentTermDays: z.number().int().min(0).max(365).optional(),
        warnBillableCents: z.number().int().min(0).optional(),
        warnBillableDays: z.number().int().min(1).max(366).optional(),
        vatTaxation: z.enum(['accrual', 'cash']).optional(),
        vatPeriod: z.enum(['month', 'quarter']).optional(),
        vatExtension: z.boolean().optional(),
        vatSpecialPrepaymentCents: z.number().int().min(0).optional(),
      })
      .strict()
      .parse(req.body);
    return req.auth.db(async (tx) => {
      const { levels, ...options } = body;
      if (Object.keys(options).length) await tx.update(schema.tenantOptions).set(options).where(eq(schema.tenantOptions.tenantId, req.auth.tenantId));
      for (const l of levels ?? []) {
        await tx.update(schema.dunningLevel).set({ daysAfterPrevious: l.daysAfterPrevious, feeCents: l.feeCents }).where(eq(schema.dunningLevel.level, l.level));
      }
      return { ok: true };
    });
  });

  /* 7.5 GoBD-Export (je Mandant) ------------------------------------------------------------------- */

  app.get('/gobd-export.csv', async (req, reply) => {
    req.auth.requireAnywhere('payments.manage');
    const { year } = z.object({ year: z.coerce.number().int() }).parse(req.query);
    const rows = await req.auth.db(async (tx) => {
      const invoices = await tx.select().from(schema.invoice).where(inArray(schema.invoice.status, ['released', 'cancelled']));
      const lines = await tx.select().from(schema.invoiceLine);
      const projects = await tx.select({ id: schema.project.id, number: schema.project.number }).from(schema.project);
      const clients = await tx.select({ id: schema.address.id, name: schema.address.name }).from(schema.address);
      return invoices
        .filter((i) => i.invoiceDate.startsWith(String(year)))
        .sort((a, b) => ((a.number ?? '') < (b.number ?? '') ? -1 : 1))
        .flatMap((i) =>
          lines
            .filter((l) => l.invoiceId === i.id)
            .map((l) => [
              i.number,
              i.invoiceDate,
              INVOICE_KIND_LABELS[i.kind as InvoiceKind],
              i.status === 'cancelled' ? 'storniert' : 'gültig',
              projects.find((p) => p.id === i.projectId)?.number ?? '',
              clients.find((c) => c.id === i.clientAddressId)?.name ?? '',
              l.description,
              (l.netCents / 100).toFixed(2).replace('.', ','),
              i.vatRatePct.replace('.', ','),
              (i.netCents / 100).toFixed(2).replace('.', ','),
              (i.vatCents / 100).toFixed(2).replace('.', ','),
              (i.grossCents / 100).toFixed(2).replace('.', ','),
              i.lockedAt?.toISOString() ?? '',
            ]),
        );
    });
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Rechnungsnummer', 'Datum', 'Art', 'Status', 'Projekt', 'Auftraggeber', 'Position', 'Netto Position', 'USt-Satz', 'Netto', 'USt', 'Brutto', 'gesperrt am'];
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="gobd-rechnungen-${year}.csv"`);
    return '﻿' + [header, ...rows].map((r) => r.map(esc).join(';')).join('\r\n');
  });

  /* 11.1 Zähler: Rechnungen zur Freigabe ----------------------------------------------------------- */
  app.get('/invoices-count', async (req) => {
    if (!req.auth.subject.grants.some((g) => g.permission === 'invoice_out.approve')) return { approvals: 0 };
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      const o = await optionsOf(tx);
      const rows = await tx.select().from(schema.invoice).where(eq(schema.invoice.status, 'in_approval'));
      return {
        approvals: rows.filter((i) => {
          const t = projectTarget(scope, i.projectId, req.auth.today);
          return i.createdBy !== req.auth.userId && i.submittedBy !== req.auth.userId && req.auth.can('invoice_out.approve', t) && (i.netCents < o.limit || req.auth.can('invoice_out.approve_large', t));
        }).length,
      };
    });
  });
}

