/**
 * Demo Honorarmodul (4.2): Angebot 2026-003 mit Kostenschätzung (DIN 276) und Leistungsbild Gebäude inkl.
 * Umbauzuschlag und Nebenkosten, Zuordnung „automatisch“ (noch nicht an die Phasen übernommen);
 * 2026-005 mit Bebauungsplan nach Fläche und Zeithonorar, ohne Zuordnung.
 */
import { anrechenbareKostenGebaeude } from '@pulse/domain';
import { eq } from 'drizzle-orm';
import type { Tx } from '../client';
import { costEstimate, costEstimateLine, feeCalculation, feePosition, project } from '../schema/index';

export async function seedFees(tx: Tx, tenantId: string): Promise<void> {
  const projects = await tx.select().from(project).where(eq(project.tenantId, tenantId));
  const pid = (n: string) => projects.find((p) => p.number === n)!.id;

  const [est] = await tx.insert(costEstimate).values({ tenantId, projectId: pid('2026-003'), stage: 'estimate', date: '2026-09-10', note: 'Kostenschätzung zum Angebot' }).returning({ id: costEstimate.id });
  await tx.insert(costEstimateLine).values([
    { tenantId, estimateId: est!.id, code: '300', amountCents: 18_000_000 },
    { tenantId, estimateId: est!.id, code: '400', amountCents: 6_000_000 },
    { tenantId, estimateId: est!.id, code: '500', amountCents: 2_500_000 },
    { tenantId, estimateId: est!.id, code: '700', amountCents: 4_000_000 },
  ]);
  const [c1] = await tx
    .insert(feeCalculation)
    .values({ tenantId, projectId: pid('2026-003'), name: 'Umbau Einfamilienhaus', basis: 'hoai2021', vatRatePct: '19', retentionPct: '0', mappingMode: 'auto', distributeSurcharges: true })
    .returning({ id: feeCalculation.id });
  // Leistungsbild Gebäude: anrechenbare Kosten aus der Kostenschätzung (Quelle, § 33), Zone III per Punkte, Umbauzuschlag 20 %
  const [g] = await tx
    .insert(feePosition)
    .values({
      tenantId,
      calculationId: c1!.id,
      sort: 0,
      kind: 'hoai',
      profileKey: 'gebaeude',
      basis: (anrechenbareKostenGebaeude(18_000_000, 6_000_000) / 100).toFixed(2),
      basisSource: 'cost_estimate',
      basisMode: 'costs',
      costSourceId: est!.id,
      zone: 3,
      zoneMode: 'points',
      zonePoints: { 1: 4, 2: 5, 3: 5, 4: 4, 5: 3, 6: 3 },
      ratePct: '0',
      surchargePct: '20',
      textForm: true,
      label: 'Objektplanung Gebäude (Umbau)',
      shortCode: 'GEB',
    })
    .returning({ id: feePosition.id });
  await tx.insert(feePosition).values([
    { tenantId, calculationId: c1!.id, serviceId: g!.id, sort: 1000, kind: 'special', calc: 'flat', label: 'Bestandsaufnahme und Aufmaß', amountCents: 350_000 },
    { tenantId, calculationId: c1!.id, sort: 1001, kind: 'additional', calc: 'pct', pct: '5', pctBasis: 'net_total', label: 'Nebenkosten pauschal 5 %' },
  ]);

  const [c2] = await tx
    .insert(feeCalculation)
    .values({ tenantId, projectId: pid('2026-005'), name: 'Rahmenplan als Bebauungsplan', basis: 'hoai2021', vatRatePct: '19', retentionPct: '0', mappingMode: 'none' })
    .returning({ id: feeCalculation.id });
  await tx.insert(feePosition).values([
    { tenantId, calculationId: c2!.id, sort: 0, kind: 'hoai', profileKey: 'bplan', basis: '25.00', zone: 2, ratePct: '25', textForm: true, label: 'Bebauungsplan Quartier Nord' },
    { tenantId, calculationId: c2!.id, sort: 1000, kind: 'time', calc: 'qty', qty: '24', unit: 'h', unitPriceCents: 11_500, label: 'Bürgerbeteiligung (Zeithonorar)' },
  ]);
}
