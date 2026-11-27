/**
 * Phase 7, gemeinsam für API und Seed: lückenlose Rechnungsnummer (7.1) und Erlösbuchung auf die Phasen (7.2).
 */
import { allocate, DEFAULT_INVOICE_NUMBER_PATTERN, formatInvoiceNumber, invoiceNumberResetsYearly, isoDate, monthStart, netShareOf, revenueByPhase, rollupPhases, type IsoDate } from '@pulse/domain';
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '../client';
import { costType, invoice, invoiceLine, invoiceNumberSequence, invoiceWriteOff, phase, posting, tenantOptions, type address } from '../schema/index';

/**
 * Nächste Nummer nach dem Muster des Mandanten (7.1); Zeilensperre verhindert Lücken und Doppelvergabe. Mit
 * „eigene Kreise je OE“ zählt jede Organisationseinheit getrennt (`unit`), ohne Jahr im Muster fortlaufend.
 */
export async function nextInvoiceNumber(tx: Tx, tenantId: string, date: IsoDate, unit: { id: string; shortCode: string | null } | null = null): Promise<string> {
  return nextDocumentNumber(tx, tenantId, date, unit, 'invoice');
}

/** 7.4 Mahnnummer: eigenes Muster, eigener Zähler (ohne Kreise je OE) */
export async function nextDunningNumber(tx: Tx, tenantId: string, date: IsoDate): Promise<string> {
  return nextDocumentNumber(tx, tenantId, date, null, 'dunning');
}

/** 4.2.3 Angebotsnummer: eigenes Muster, eigener Kreis (bei „eigene Kreise je OE“ wie Rechnungen je OE) */
export async function nextOfferNumber(tx: Tx, tenantId: string, date: IsoDate, unit: { id: string; shortCode: string | null } | null = null): Promise<string> {
  return nextDocumentNumber(tx, tenantId, date, unit, 'offer');
}

async function nextDocumentNumber(tx: Tx, tenantId: string, date: IsoDate, unit: { id: string; shortCode: string | null } | null, kind: 'invoice' | 'offer' | 'dunning'): Promise<string> {
  const [o] = await tx
    .select({ invoicePattern: tenantOptions.invoiceNumberPattern, offerPattern: tenantOptions.offerNumberPattern, dunningPattern: tenantOptions.dunningNumberPattern, perUnit: tenantOptions.invoiceNumberPerUnit })
    .from(tenantOptions)
    .where(eq(tenantOptions.tenantId, tenantId));
  const pattern =
    (kind === 'offer' ? o?.offerPattern : kind === 'dunning' ? o?.dunningPattern : o?.invoicePattern) ?? (kind === 'offer' ? 'AN-{JJJJ}-{NNNN}' : kind === 'dunning' ? 'MA-{JJJJ}-{NNNN}' : DEFAULT_INVOICE_NUMBER_PATTERN);
  const year = Number(date.slice(0, 4));
  const key = invoiceNumberResetsYearly(pattern) ? year : 0;
  const unitScope = o?.perUnit && unit ? unit.id : '';
  // Rechnungen behalten ihren bisherigen Kreis (scope = OE-ID bzw. ''), Angebote zählen getrennt („offer“, „offer:<OE>“)
  const scope = kind === 'offer' ? (unitScope ? `offer:${unitScope}` : 'offer') : kind === 'dunning' ? 'dunning' : unitScope;
  await tx.insert(invoiceNumberSequence).values({ tenantId, year: key, scope, nextValue: 1 }).onConflictDoNothing();
  const rows = await tx.execute<{ next_value: number }>(
    sql`select next_value from invoice_number_sequence where tenant_id = ${tenantId} and year = ${key} and scope = ${scope} for update`,
  );
  const value = Number(rows.rows[0]!.next_value);
  await tx
    .update(invoiceNumberSequence)
    .set({ nextValue: value + 1 })
    .where(and(eq(invoiceNumberSequence.tenantId, tenantId), eq(invoiceNumberSequence.year, key), eq(invoiceNumberSequence.scope, scope)));
  return formatInvoiceNumber(pattern, { year, month: Number(date.slice(5, 7)), value, unitCode: unit?.shortCode ?? null });
}

/**
 * 7.2: Erlösbuchung einer freigegebenen Rechnung (oder eines Stornos) ins Hauptbuch: Honorar/Zeithonorar/Abzug auf
 * Kostenart 3100, Nebenkosten auf 3300; Zeilen ohne Phase anteilig nach vereinbartem Honorar (F6). Abgleich wie bei
 * den übrigen Quellen: alte Buchungen der Rechnung löschen, neu buchen („neu verbuchen“ bei geänderter Honorarzuordnung).
 */
export async function syncInvoicePostings(tx: Tx, tenantId: string, invoiceId: string): Promise<void> {
  await tx.delete(posting).where(and(eq(posting.tenantId, tenantId), eq(posting.sourceType, 'invoice'), eq(posting.sourceId, invoiceId)));
  const [inv] = await tx.select().from(invoice).where(and(eq(invoice.tenantId, tenantId), eq(invoice.id, invoiceId)));
  if (!inv || !inv.lockedAt) return;
  const [lines, phases, types] = [
    await tx.select().from(invoiceLine).where(eq(invoiceLine.invoiceId, invoiceId)),
    await tx.select().from(phase).where(and(eq(phase.tenantId, tenantId), eq(phase.projectId, inv.projectId))),
    await tx.select({ id: costType.id, templateNumber: costType.templateNumber }).from(costType).where(eq(costType.tenantId, tenantId)),
  ];
  const { rollup } = rollupPhases(phases);
  const leaves = phases.filter((p) => rollup.get(p.id)?.isLeaf).map((p) => ({ phaseId: p.id, agreedFeeCents: p.agreedFeeCents }));
  const typeId = (n: number) => types.find((t) => t.templateNumber === n)!.id;
  const date = isoDate(inv.invoiceDate);
  const rows: (typeof posting.$inferInsert)[] = [];
  for (const [ct, kinds] of [
    [3100, ['fee', 'time_fee', 'deduction']],
    [3300, ['additional_cost']],
  ] as const) {
    const ls = lines.filter((l) => (kinds as readonly string[]).includes(l.kind)).map((l) => ({ phaseId: l.phaseId, netCents: l.netCents }));
    for (const r of revenueByPhase(ls, leaves)) {
      rows.push({
        tenantId,
        month: monthStart(date),
        date,
        costTypeId: typeId(ct),
        projectId: inv.projectId,
        phaseId: r.phaseId,
        amountCents: r.netCents,
        sourceType: 'invoice',
        sourceId: invoiceId,
      });
    }
  }
  // 7.3 Zahlungsausfall mindert den Erlös (Entscheidung 26.11.2026): Nettoanteil je Ausfall anteilig auf die Erlöszeilen
  const writeOffs = await tx.select().from(invoiceWriteOff).where(eq(invoiceWriteOff.invoiceId, invoiceId));
  const revenue = rows.filter((r) => r.amountCents !== 0);
  for (const w of writeOffs) {
    if (!revenue.length) break;
    const net = netShareOf(w.amountCents, inv.vatRatePct);
    const parts = allocate(-net, revenue.map((r) => Math.abs(r.amountCents)));
    const wDate = isoDate(w.date);
    revenue.forEach((r, i) => rows.push({ ...r, month: monthStart(wDate), date: wDate, amountCents: parts[i]! }));
  }
  if (rows.length) await tx.insert(posting).values(rows);
}

/** 7.5 Empfänger zum Zeitpunkt der Freigabe (Snapshot am Beleg). */
export interface InvoiceRecipient {
  addressId: string | null;
  name: string;
  name2: string | null;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
  vatId: string | null;
  salutation: string | null;
}

export function recipientSnapshot(a: typeof address.$inferSelect | undefined | null, salutationOverride?: string | null): InvoiceRecipient | null {
  if (!a) return null;
  return {
    addressId: a.id,
    name: a.name,
    name2: a.name2,
    street: a.street,
    postalCode: a.postalCode,
    city: a.city,
    country: a.country,
    vatId: a.vatId,
    salutation: salutationOverride ?? a.salutation,
  };
}
