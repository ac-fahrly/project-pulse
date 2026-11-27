/**
 * 4.3 Nachträge (Spec-Update 25.11.2026): Bestehende Nachträge aus dem Auftragseingang (`order_intake` kind `addendum`
 * auf vorhandenen Phasen) werden zu Nachtrag-Ansätzen umgestellt: je Nachtrag ein beauftragter Ansatz der Art
 * „Nachtrag“ mit fortlaufender Nummer, je Zeile eine Pauschalposition und eine eigene Phase („N01-LP3“), deren Honorar
 * aus der ursprünglichen Phase herausgelöst wird. Auftragseingang und Summe des Projekts bleiben gleich.
 * Läuft beim Migrieren für jeden Mandanten (als Eigentümer) und im Demo-Seed; wiederholbar (bereits umgestellte bleiben).
 */
import { addendumNumber, addendumShort } from '@pulse/domain';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Db, Tx } from '../client';
import { feeCalculation, feePosition, orderIntake, orderIntakeLine, phase, project } from '../schema/index';

export async function convertLegacyAddenda(db: Db | Tx, tenantId: string): Promise<number> {
  const legacy = await db
    .select()
    .from(orderIntake)
    .where(and(eq(orderIntake.tenantId, tenantId), eq(orderIntake.kind, 'addendum'), isNull(orderIntake.addendumId)))
    .orderBy(asc(orderIntake.projectId), asc(orderIntake.date), asc(orderIntake.createdAt));
  for (const oi of legacy) {
    const [p] = await db.select().from(project).where(and(eq(project.tenantId, tenantId), eq(project.id, oi.projectId)));
    const [{ n }] = (await db
      .select({ n: sql<number>`coalesce(max(${feeCalculation.addendumNo}), 0)::int + 1` })
      .from(feeCalculation)
      .where(and(eq(feeCalculation.tenantId, tenantId), eq(feeCalculation.projectId, oi.projectId)))) as [{ n: number }];
    const short = addendumShort(n);
    const [calc] = await db
      .insert(feeCalculation)
      .values({
        tenantId,
        projectId: oi.projectId,
        name: oi.description ?? `Nachtrag ${short}`,
        basis: 'free',
        vatRatePct: p!.vatRatePct,
        retentionPct: '0',
        retentionMode: 'none',
        mappingMode: 'auto',
        distributeSurcharges: false,
        sort: 100 + n,
        note: oi.description,
        kind: 'addendum',
        addendumNo: n,
        number: addendumNumber(p!.number, n),
        reason: 'other',
        status: 'commissioned',
        acceptedOn: oi.date,
      })
      .returning({ id: feeCalculation.id });
    const lines = await db.select().from(orderIntakeLine).where(eq(orderIntakeLine.orderIntakeId, oi.id)).orderBy(asc(orderIntakeLine.phaseId));
    const [{ maxSort }] = (await db.select({ maxSort: sql<number>`coalesce(max(${phase.sort}), 0)::int` }).from(phase).where(eq(phase.projectId, oi.projectId))) as [{ maxSort: number }];
    for (const [i, l] of lines.entries()) {
      const [orig] = await db.select().from(phase).where(eq(phase.id, l.phaseId));
      await db.insert(feePosition).values({ tenantId, calculationId: calc!.id, sort: i, kind: 'flat', label: orig!.name, amountCents: l.amountCents });
      const [np] = await db
        .insert(phase)
        .values({
          tenantId,
          projectId: oi.projectId,
          sort: maxSort + i + 1,
          code: orig!.code ? `${short}-${orig!.code}` : short,
          name: orig!.name,
          activeMode: orig!.activeMode,
          agreedFeeCents: l.amountCents,
          feeSource: 'fee_calc',
          feeKey: `${calc!.id}:${i}`,
          addendumId: calc!.id,
        })
        .returning({ id: phase.id });
      await db.update(phase).set({ agreedFeeCents: sql`${phase.agreedFeeCents} - ${l.amountCents}` }).where(eq(phase.id, orig!.id));
      await db.update(orderIntakeLine).set({ phaseId: np!.id }).where(and(eq(orderIntakeLine.orderIntakeId, oi.id), eq(orderIntakeLine.phaseId, l.phaseId)));
    }
    await db.update(orderIntake).set({ addendumId: calc!.id }).where(eq(orderIntake.id, oi.id));
  }
  return legacy.length;
}
