/**
 * Kap. 7 aus der Datenbank: Rechnungen mit offenen Posten (7.3), abgerechnetes Honorar je Projekt/Phase (aus den
 * Erlösbuchungen, 7.2), Zahlungseingänge, Mahnstand (7.4). Offene Posten werden nicht gespeichert, sondern gerechnet.
 */
import { schema, inSeries, type Tx } from '@pulse/db';
import { DOCUMENT_STATUS_LABELS, documentStatus, isBlocked, isCancellationKind, isoDate, openAmount, payableOf, type DocumentStatus, type IsoDate } from '@pulse/domain';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { Target } from '@pulse/domain';

/** Beträge von Rechnungen sehen: Honorare sehen oder mit Rechnungen/Zahlungen befasst. */
export function canSeeMoney(req: FastifyRequest, target: Target): boolean {
  return (
    req.auth.can('fee.view', target) ||
    req.auth.can('invoice_out.create', target) ||
    req.auth.can('invoice_out.approve', target) ||
    req.auth.can('payments.manage', target)
  );
}

export interface InvoiceState {
  id: string;
  projectId: string;
  clientAddressId: string | null;
  number: string | null;
  kind: string;
  status: string;
  invoiceDate: IsoDate;
  dueDate: IsoDate | null;
  netCents: number;
  grossCents: number;
  /** Zahlbetrag = Brutto − Einbehalt dieser Rechnung (Schlussrechnung: + aufgelöster Einbehalt) */
  payableCents: number;
  retentionCents: number;
  paidCents: number;
  differenceCents: number;
  openCents: number;
  lastPaymentDate: IsoDate | null;
  dunningLevel: number;
  lastDunningDate: IsoDate | null;
  blocked: boolean;
  /** offener Posten: freigegeben (nicht storniert, kein Storno) mit offenem Betrag */
  isOpenItem: boolean;
  overdue: boolean;
  /** 7.3 Zahlungsstatus: offen, Teilzahlung, Überzahlung, bezahlt, bezahlt (Einbehalt offen) */
  paymentStatus: 'open' | 'partial' | 'overpaid' | 'paid' | 'paid_retention_open' | null;
  /** 7.3 Rechnungsstatus inkl. Mahnstufe, Inkasso, Zahlungsausfall, storniert, erledigt (Spec-Update 25.11.2026) */
  docStatus: DocumentStatus | null;
  docStatusLabel: string | null;
  vatCents: number;
  /** anteilige USt der Zahlungen (Teilzahlung mit anteiliger Umsatzsteuer) */
  paidVatCents: number;
  /** Teilstornos (Brutto, negativ) und Zahlungsausfälle (Brutto) mindern den offenen Betrag */
  partialCancelledCents: number;
  writeOffCents: number;
  collectionSince: IsoDate | null;
  dunningDays: number | null;
  addendumId: string | null;
  passThroughCents: number;
}

export const PAYMENT_STATUS_LABELS = { open: 'offen', partial: 'Teilzahlung', overpaid: 'Überzahlung', paid: 'bezahlt', paid_retention_open: 'bezahlt (Einbehalt offen)' } as const;

/** Rechnungen mit Zahlungen und Mahnstand; `projectIds` begrenzt die Auswahl. */
export async function loadInvoiceStates(tx: Tx, today: IsoDate, projectIds?: readonly string[]): Promise<InvoiceState[]> {
  if (projectIds && projectIds.length === 0) return [];
  const where = projectIds ? inArray(schema.invoice.projectId, [...projectIds]) : sql`true`;
  const [invoices, allocations, dunnings, blocks, writeOffs] = await inSeries(
    () => tx.select().from(schema.invoice).where(where),
    () =>
      tx
        .select({ invoiceId: schema.paymentAllocation.invoiceId, amountCents: schema.paymentAllocation.amountCents, differenceCents: schema.paymentAllocation.differenceCents, date: schema.payment.date })
        .from(schema.paymentAllocation)
        .innerJoin(schema.payment, eq(schema.payment.id, schema.paymentAllocation.paymentId)),
    () => tx.select({ invoiceId: schema.dunning.invoiceId, level: schema.dunning.level, date: schema.dunning.date }).from(schema.dunning),
    () => tx.select().from(schema.dunningBlock),
    () => tx.select({ invoiceId: schema.invoiceWriteOff.invoiceId, amountCents: schema.invoiceWriteOff.amountCents }).from(schema.invoiceWriteOff),
  );
  // 7.1 Teilstornos mindern die Ursprungsrechnung (Brutto, negativ)
  const partials = new Map<string, number>();
  for (const i of invoices) if (i.kind === 'partial_cancellation' && i.status === 'released' && i.cancelsInvoiceId) partials.set(i.cancelsInvoiceId, (partials.get(i.cancelsInvoiceId) ?? 0) + i.grossCents);
  const blockRows = blocks.map((b) => ({ invoiceId: b.invoiceId, addressId: b.addressId, until: b.until ? isoDate(b.until) : null }));
  // offener Einbehalt je Rechnungsfolge (Projekt + Hauptvertrag/Nachtrag), aufgelöst mit der Schlussrechnung
  const retentionOpen = new Map<string, number>();
  for (const i of invoices) {
    if (i.status !== 'released' || i.kind === 'cancellation') continue; // Teilstornos (ohne Einbehalt) zählen mit 0
    const k = `${i.projectId}:${i.addendumId ?? ''}`;
    retentionOpen.set(k, (retentionOpen.get(k) ?? 0) + i.retentionCents);
  }
  return invoices.map((i) => {
    const allocs = allocations.filter((a) => a.invoiceId === i.id);
    const ds = dunnings.filter((d) => d.invoiceId === i.id).sort((a, b) => a.level - b.level);
    const isOpenItem = i.status === 'released' && !isCancellationKind(i.kind);
    const partialCancelled = partials.get(i.id) ?? 0;
    const writeOff = writeOffs.filter((w) => w.invoiceId === i.id).reduce((s, w) => s + w.amountCents, 0);
    const payable = payableOf(i);
    const open = isOpenItem ? openAmount(payable + partialCancelled - writeOff, allocs) : 0;
    const paid = allocs.reduce((s, a) => s + a.amountCents, 0);
    const paymentStatus: InvoiceState['paymentStatus'] = !isOpenItem
      ? null
      : open < 0
        ? 'overpaid'
        : open > 0
          ? paid > 0
            ? 'partial'
            : 'open'
          : i.retentionCents > 0 && (retentionOpen.get(`${i.projectId}:${i.addendumId ?? ''}`) ?? 0) > 0
            ? 'paid_retention_open'
            : 'paid';
    const due = i.dueDate ? isoDate(i.dueDate) : null;
    return {
      id: i.id,
      projectId: i.projectId,
      clientAddressId: i.clientAddressId,
      number: i.number,
      kind: i.kind,
      status: i.status,
      invoiceDate: isoDate(i.invoiceDate),
      dueDate: due,
      netCents: i.netCents,
      grossCents: i.grossCents,
      payableCents: payable,
      retentionCents: i.retentionCents,
      paidCents: paid,
      differenceCents: allocs.reduce((s, a) => s + a.differenceCents, 0),
      openCents: open,
      lastPaymentDate: allocs.reduce<IsoDate | null>((m, a) => (!m || a.date > m ? isoDate(a.date) : m), null),
      dunningLevel: ds.at(-1)?.level ?? 0,
      lastDunningDate: ds.at(-1) ? isoDate(ds.at(-1)!.date) : null,
      blocked: isBlocked(blockRows, i.id, i.clientAddressId, today),
      isOpenItem: isOpenItem && open !== 0,
      overdue: isOpenItem && open > 0 && !!due && due < today,
      paymentStatus,
      docStatus: null as DocumentStatus | null,
      docStatusLabel: null as string | null,
      vatCents: i.vatCents,
      paidVatCents: i.grossCents ? Math.round((paid * i.vatCents) / i.grossCents) : 0,
      partialCancelledCents: partialCancelled,
      writeOffCents: writeOff,
      collectionSince: i.collectionSince ? isoDate(i.collectionSince) : null,
      dunningDays: i.dunningDays,
      addendumId: i.addendumId,
      passThroughCents: i.passThroughCents,
    };
  }).map((st) => {
    const docStatus = documentStatus({ kind: st.kind, status: st.status, paymentStatus: st.paymentStatus, openCents: st.openCents, writeOffCents: st.writeOffCents, collection: !!st.collectionSince, dunningLevel: st.dunningLevel });
    return { ...st, docStatus, docStatusLabel: docStatus ? DOCUMENT_STATUS_LABELS[docStatus] : null, isOpenItem: st.isOpenItem && !(st.writeOffCents > 0 && st.openCents <= 0) };
  });
}

/**
 * 2.3 Schuldner je Projekt: Rechnungsempfänger (Projektrolle), sonst Auftraggeber (Entscheidung 26.11.2026). Gilt für neue
 * Rechnungen und für geplante Zahlungseingänge (Zahlungsziel, 9.4); bestehende Rechnungen behalten ihren Empfänger.
 */
export async function debtorByProject(tx: Tx, projectIds?: readonly string[]): Promise<Map<string, string | null>> {
  if (projectIds && projectIds.length === 0) return new Map();
  const [projects, recipients] = await inSeries(
    () => tx.select({ id: schema.project.id, client: schema.project.clientAddressId }).from(schema.project).where(projectIds ? inArray(schema.project.id, [...projectIds]) : sql`true`),
    () =>
      tx
        .select({ projectId: schema.projectAddressRole.projectId, addressId: schema.projectAddressRole.addressId })
        .from(schema.projectAddressRole)
        .where(and(eq(schema.projectAddressRole.role, 'invoice_recipient'), projectIds ? inArray(schema.projectAddressRole.projectId, [...projectIds]) : sql`true`)),
  );
  const rec = new Map(recipients.map((r) => [r.projectId, r.addressId]));
  return new Map(projects.map((p) => [p.id, rec.get(p.id) ?? p.client]));
}

/** Abgerechnetes Honorar (netto) je Projekt und Phase aus den Erlösbuchungen (7.2). */
export async function billedByProject(tx: Tx, projectIds?: readonly string[]) {
  if (projectIds && projectIds.length === 0) return new Map<string, Map<string | null, number>>();
  const ps = schema.posting;
  const rows = await tx
    .select({ projectId: ps.projectId, phaseId: ps.phaseId, cents: sql<number>`sum(${ps.amountCents})::bigint` })
    .from(ps)
    .where(and(eq(ps.sourceType, 'invoice'), projectIds ? inArray(ps.projectId, [...projectIds]) : sql`true`))
    .groupBy(ps.projectId, ps.phaseId);
  const out = new Map<string, Map<string | null, number>>();
  for (const r of rows) {
    const m = out.get(r.projectId!) ?? new Map<string | null, number>();
    m.set(r.phaseId, (m.get(r.phaseId) ?? 0) + Number(r.cents));
    out.set(r.projectId!, m);
  }
  return out;
}

/** Bisher abgerechnet je Phase für die kumulierte Abschlagsrechnung (nur Honorarzeilen, ohne die Rechnung selbst). */
export async function previousFeeByPhase(tx: Tx, projectId: string, exceptInvoiceId?: string): Promise<Map<string, number>> {
  const rows = await tx
    .select({ phaseId: schema.invoiceLine.phaseId, cents: sql<number>`sum(${schema.invoiceLine.netCents})::bigint` })
    .from(schema.invoiceLine)
    .innerJoin(schema.invoice, eq(schema.invoice.id, schema.invoiceLine.invoiceId))
    .where(
      and(
        eq(schema.invoice.projectId, projectId),
        sql`${schema.invoice.status} in ('released','cancelled')`,
        eq(schema.invoiceLine.kind, 'fee'),
        exceptInvoiceId ? sql`${schema.invoice.id} <> ${exceptInvoiceId}` : sql`true`,
      ),
    )
    .groupBy(schema.invoiceLine.phaseId);
  // stornierte Rechnungen und ihre Stornos heben sich auf (Storno-Zeilen negativ)
  return new Map(rows.filter((r) => r.phaseId).map((r) => [r.phaseId!, Number(r.cents)]));
}

/** Zahlungseingänge (Zuordnungen) mit Datum und Projekt für Kennzahlen (8.4, 8.5) und Liquidität (9.4). */
export async function paymentsByProject(tx: Tx, from: IsoDate, to: IsoDate) {
  return tx
    .select({ projectId: schema.invoice.projectId, date: schema.payment.date, amountCents: schema.paymentAllocation.amountCents })
    .from(schema.paymentAllocation)
    .innerJoin(schema.payment, eq(schema.payment.id, schema.paymentAllocation.paymentId))
    .innerJoin(schema.invoice, eq(schema.invoice.id, schema.paymentAllocation.invoiceId))
    .where(and(sql`${schema.payment.date} >= ${from}`, sql`${schema.payment.date} <= ${to}`));
}

/** Letzter erfasster Kontostand je Bankkonto (Startwert 9.4, Zahlungsabgleich vor dem Mahnen 7.4). */
export async function latestBalances(tx: Tx) {
  const rows = await tx.select().from(schema.bankBalance);
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!latest.has(r.bankAccountId) || latest.get(r.bankAccountId)!.date < r.date) latest.set(r.bankAccountId, r);
  return [...latest.values()];
}
