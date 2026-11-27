/**
 * Demo Nachunternehmer (5.4): 2026-001 TGA-Fachplanung bei Haustechnik Meier (LP 5, 12.000 €) mit einer von der
 * Verwaltung erfassten Abschlagsrechnung, die auf die Freigabe des Projektleiters (TW) wartet; 2026-004 Tragwerk und
 * Fachbauleitung bei Statik Plus (LP 5 40.000 €, LP 8 25.000 €). Die Werte entsprechen dem bisherigen NU-Budget.
 */
import { eq } from 'drizzle-orm';
import type { Tx } from '../client';
import { address, employee, incomingInvoice, incomingInvoiceLine, phase, project, subcontractOrder, subcontractOrderStatus, subcontractPosition } from '../schema/index';
import { syncPhaseSubcontractCents } from '../services/subcontracts';

export async function seedSubcontracts(tx: Tx, tenantId: string): Promise<void> {
  const [projects, phases, addresses, employees] = [
    await tx.select().from(project).where(eq(project.tenantId, tenantId)),
    await tx.select().from(phase).where(eq(phase.tenantId, tenantId)),
    await tx.select().from(address).where(eq(address.tenantId, tenantId)),
    await tx.select({ shortcode: employee.shortcode, userId: employee.userId }).from(employee).where(eq(employee.tenantId, tenantId)),
  ];
  const pid = (n: string) => projects.find((p) => p.number === n)!.id;
  const phid = (n: string, code: string) => phases.find((p) => p.projectId === pid(n) && p.code === code)!.id;
  const aid = (name: string) => addresses.find((a) => a.name === name)!.id;
  const uid = (sc: string) => employees.find((e) => e.shortcode === sc)?.userId ?? null;

  const order = async (number: string, projectNumber: string, nu: string, title: string, history: [string, string][], positions: [string, string, number][]) => {
    const last = history.at(-1)!;
    const dates = Object.fromEntries(history.map(([s, d]) => [s, d]));
    const [o] = await tx
      .insert(subcontractOrder)
      .values({ tenantId, projectId: pid(projectNumber), addressId: aid(nu), number, title, status: last[0], offerDate: dates.offer ?? null, orderedOn: dates.ordered ?? null, vatRatePct: '19' })
      .returning({ id: subcontractOrder.id });
    await tx.insert(subcontractOrderStatus).values(history.map(([status, date]) => ({ tenantId, orderId: o!.id, status, date })));
    const ids: string[] = [];
    for (const [i, [code, description, cents]] of positions.entries()) {
      const [p] = await tx.insert(subcontractPosition).values({ tenantId, orderId: o!.id, phaseId: phid(projectNumber, code), sort: i, description, amountCents: cents }).returning({ id: subcontractPosition.id });
      ids.push(p!.id);
    }
    return { id: o!.id, positions: ids };
  };

  const meier = await order('NU-2026-001-01', '2026-001', 'Haustechnik Meier GmbH', 'TGA-Fachplanung Heizung/Lüftung/Sanitär', [['offer', '2026-02-27'], ['ordered', '2026-03-10']], [['LP5', 'Ausführungsplanung TGA', 1_200_000]]);
  await order('NU-2026-004-01', '2026-004', 'Ingenieurbüro Statik Plus', 'Tragwerksplanung und Fachbauleitung', [['offer', '2026-03-02'], ['ordered', '2026-03-20']], [
    ['LP5', 'Ausführungsplanung Tragwerk', 4_000_000],
    ['LP8', 'Fachbauleitung Tragwerk', 2_500_000],
  ]);

  // Abschlagsrechnung 1 der Haustechnik Meier: erfasst von der Verwaltung, wartet auf den Projektleiter (TW)
  const [inv] = await tx
    .insert(incomingInvoice)
    .values({
      tenantId,
      orderId: meier.id,
      addressId: aid('Haustechnik Meier GmbH'),
      documentNo: 'HTM-2026-118',
      kind: 'progress',
      invoiceDate: '2026-11-16',
      receivedOn: '2026-11-18',
      dueDate: '2026-12-16',
      netCents: 400_000,
      vatRatePct: '19',
      vatCents: 76_000,
      grossCents: 476_000,
      status: 'received',
      enteredBy: uid('EH'),
    })
    .returning({ id: incomingInvoice.id });
  await tx.insert(incomingInvoiceLine).values({ tenantId, invoiceId: inv!.id, positionId: meier.positions[0]!, netCents: 400_000 });

  for (const n of ['2026-001', '2026-004']) await syncPhaseSubcontractCents(tx, tenantId, pid(n));
}
