/**
 * Demo Phase 7: Abschlags- und Schlussrechnungen mit Nummernkreis und Erlösbuchung (7.1, 7.2), Zahlungen mit
 * Teilzahlung und Skonto (7.3), eine überfällige Rechnung für den Mahnvorschlag (7.4), ein Entwurf in der Freigabe,
 * Kontostand als Startwert des Liquiditätsplans (9.4).
 */
import { addDays, cumulativeLines, invoiceTotals, isoDate, rollupPhases } from '@pulse/domain';
import { and, eq } from 'drizzle-orm';
import type { Tx } from '../client';
import { address, bankAccount, bankBalance, employee, invoice, invoiceLine, payment, paymentAllocation, phase, project } from '../schema/index';
import { nextInvoiceNumber, recipientSnapshot, syncInvoicePostings } from '../services/invoices';

export async function seedBilling(tx: Tx, tenantId: string): Promise<void> {
  const projects = await tx.select().from(project).where(eq(project.tenantId, tenantId));
  const phases = await tx.select().from(phase).where(eq(phase.tenantId, tenantId));
  const clients = await tx.select().from(address).where(eq(address.tenantId, tenantId));
  const previous = new Map<string, number>();

  const create = async (number: string, kind: 'progress' | 'final', date: string, pct: Record<string, number>, status: 'released' | 'in_approval', createdBy: string | null = null) => {
    const p = projects.find((x) => x.number === number)!;
    const ph = phases.filter((x) => x.projectId === p.id);
    const { rollup } = rollupPhases(ph);
    // Hauptvertrag; Nachtrag-Phasen haben eine eigene Rechnungsfolge (4.3)
    const leaves = ph.filter((x) => rollup.get(x.id)?.isLeaf && !x.addendumId);
    const chosen = leaves
      .filter((l) => kind === 'final' || (l.code && pct[l.code] !== undefined))
      .map((l) => ({ phaseId: l.id, agreedFeeCents: l.agreedFeeCents, previousCents: previous.get(l.id) ?? 0, cumulativeCents: Math.round((l.agreedFeeCents * (pct[l.code ?? ''] ?? 100)) / 100) }));
    const { lines } = cumulativeLines(kind, chosen);
    const totals = invoiceTotals(lines.map((l) => l.netCents), '19');
    const client = clients.find((c) => c.id === p.clientAddressId);
    const d = isoDate(date);
    const released = status === 'released';
    const [inv] = await tx
      .insert(invoice)
      .values({
        tenantId,
        projectId: p.id,
        clientAddressId: p.clientAddressId,
        kind,
        invoiceDate: d,
        dueDate: released ? addDays(d, client?.paymentTermDays ?? 14) : null,
        ...totals,
        status: 'draft',
        createdBy,
      })
      .returning({ id: invoice.id });
    await tx.insert(invoiceLine).values(
      lines.map((l, i) => {
        const leaf = leaves.find((x) => x.id === l.phaseId)!;
        return { tenantId, invoiceId: inv!.id, phaseId: l.phaseId, sort: i, kind: 'fee', description: [leaf.code, leaf.name].filter(Boolean).join(' '), cumulativeCents: l.cumulativeCents, previousCents: l.previousCents, netCents: l.netCents };
      }),
    );
    if (released) {
      for (const l of lines) previous.set(l.phaseId, l.cumulativeCents);
      const no = await nextInvoiceNumber(tx, tenantId, isoDate(date));
      const at = new Date(`${date}T10:00:00Z`);
      await tx.update(invoice).set({ status: 'released', number: no, submittedAt: at, approvedAt: at, lockedAt: at, recipient: recipientSnapshot(client, p.salutationOverride) }).where(eq(invoice.id, inv!.id));
      await syncInvoicePostings(tx, tenantId, inv!.id);
    } else {
      await tx.update(invoice).set({ status, submittedAt: new Date('2026-11-23T08:00:00Z'), submittedBy: createdBy }).where(eq(invoice.id, inv!.id));
    }
    return { id: inv!.id, grossCents: totals.grossCents, clientId: p.clientAddressId };
  };

  const [bank] = await tx.select().from(bankAccount).where(and(eq(bankAccount.tenantId, tenantId), eq(bankAccount.isDefault, true)));
  const pay = async (inv: { id: string; grossCents: number; clientId: string | null }, date: string, amount: number, difference = 0, reason: 'skonto' | null = null) => {
    const [p] = await tx
      .insert(payment)
      .values({ tenantId, bankAccountId: bank?.id ?? null, date, amountCents: amount, payerAddressId: inv.clientId, reference: 'Zahlung lt. Rechnung' })
      .returning({ id: payment.id });
    await tx.insert(paymentAllocation).values({ tenantId, paymentId: p!.id, invoiceId: inv.id, amountCents: amount, differenceCents: difference, differenceReason: reason });
  };

  // 2026-001 Neubau Kita: zwei Abschläge (kumuliert), der zweite teilweise bezahlt
  const k1 = await create('2026-001', 'progress', '2026-04-30', { LP1: 100, LP2: 100, LP3: 30 }, 'released');
  await pay(k1, '2026-05-22', k1.grossCents);
  const k2 = await create('2026-001', 'progress', '2026-08-31', { LP1: 100, LP2: 100, LP3: 60, LP4: 40 }, 'released');
  await pay(k2, '2026-10-05', 2_000_000);
  // 2026-004 Klinikum Leipzig: Abschlag mit Skonto bezahlt, zweiter Abschlag überfällig (Mahnvorschlag)
  const l1 = await create('2026-004', 'progress', '2026-06-30', { LP1: 100, LP2: 100 }, 'released');
  const skonto = Math.round(l1.grossCents * 0.02);
  await pay(l1, '2026-07-20', l1.grossCents - skonto, skonto, 'skonto');
  await create('2026-004', 'progress', '2026-10-15', { LP1: 100, LP2: 100, LP3: 50 }, 'released');
  // 2025-014 Grundschule: Schlussrechnung, bezahlt
  const s1 = await create('2025-014', 'final', '2026-10-05', {}, 'released');
  await pay(s1, '2026-11-02', s1.grossCents);
  // 2026-002 Wohnanlage: erster Abschlag von JN, wartet auf die Freigabe durch den Teamleiter (Vier-Augen-Prinzip)
  const [jn] = await tx.select({ userId: employee.userId }).from(employee).where(and(eq(employee.tenantId, tenantId), eq(employee.shortcode, 'JN')));
  await create('2026-002', 'progress', '2026-11-23', { LP1: 100 }, 'in_approval', jn?.userId ?? null);

  if (bank) await tx.insert(bankBalance).values({ tenantId, bankAccountId: bank.id, date: '2026-11-23', balanceCents: 18_500_000 });
}

