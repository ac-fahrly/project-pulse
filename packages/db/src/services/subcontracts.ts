/**
 * Phase 8 / Punkt 4, gemeinsam für API und Seed: Nachunternehmer-Wert je Phase aus den Auftragspositionen (5.2/5.4.2)
 * und Kostenbuchung freigegebener Eingangsrechnungen ins Hauptbuch (Kostenart Fremdleister 2998, 5.4.3).
 */
import { isoDate, monthStart, phasesWithPositions, subcontractCentsByPhase, type SubcontractStatus } from '@pulse/domain';
import { and, eq } from 'drizzle-orm';
import type { Tx } from '../client';
import { costType, incomingInvoice, incomingInvoiceLine, phase, posting, subcontractOrder, subcontractPosition } from '../schema/index';

/** Phasen mit Auftragspositionen erhalten als NU-Wert die Summe der Positionen nicht stornierter Aufträge. */
export async function syncPhaseSubcontractCents(tx: Tx, tenantId: string, projectId: string): Promise<void> {
  const rows = await tx
    .select({ phaseId: subcontractPosition.phaseId, amountCents: subcontractPosition.amountCents, orderStatus: subcontractOrder.status })
    .from(subcontractPosition)
    .innerJoin(subcontractOrder, eq(subcontractOrder.id, subcontractPosition.orderId))
    .where(and(eq(subcontractOrder.tenantId, tenantId), eq(subcontractOrder.projectId, projectId)));
  const positions = rows.map((r) => ({ ...r, orderStatus: r.orderStatus as SubcontractStatus }));
  const sums = subcontractCentsByPhase(positions);
  for (const phaseId of phasesWithPositions(positions)) {
    await tx.update(phase).set({ subcontractorCents: sums.get(phaseId) ?? 0 }).where(and(eq(phase.tenantId, tenantId), eq(phase.id, phaseId)));
  }
}

/** Freigegebene Eingangsrechnung: je Zeile eine Kostenbuchung (negativ) auf Projekt und Phase der Position. */
export async function syncIncomingInvoicePostings(tx: Tx, tenantId: string, invoiceId: string): Promise<void> {
  await tx.delete(posting).where(and(eq(posting.tenantId, tenantId), eq(posting.sourceType, 'incoming_invoice'), eq(posting.sourceId, invoiceId)));
  const [inv] = await tx
    .select({ status: incomingInvoice.status, invoiceDate: incomingInvoice.invoiceDate, projectId: subcontractOrder.projectId })
    .from(incomingInvoice)
    .innerJoin(subcontractOrder, eq(subcontractOrder.id, incomingInvoice.orderId))
    .where(and(eq(incomingInvoice.tenantId, tenantId), eq(incomingInvoice.id, invoiceId)));
  if (!inv || inv.status !== 'approved') return;
  const lines = await tx
    .select({ netCents: incomingInvoiceLine.netCents, phaseId: subcontractPosition.phaseId })
    .from(incomingInvoiceLine)
    .innerJoin(subcontractPosition, eq(subcontractPosition.id, incomingInvoiceLine.positionId))
    .where(eq(incomingInvoiceLine.invoiceId, invoiceId));
  const [ct] = await tx.select({ id: costType.id }).from(costType).where(and(eq(costType.tenantId, tenantId), eq(costType.templateNumber, 2998)));
  if (!ct) throw new Error('Kostenart 2998 (Fremdleister) fehlt.');
  const date = isoDate(inv.invoiceDate);
  const rows = lines
    .filter((l) => l.netCents !== 0)
    .map((l) => ({ tenantId, month: monthStart(date), date, costTypeId: ct.id, projectId: inv.projectId, phaseId: l.phaseId, amountCents: -l.netCents, sourceType: 'incoming_invoice', sourceId: invoiceId }));
  if (rows.length) await tx.insert(posting).values(rows);
}
