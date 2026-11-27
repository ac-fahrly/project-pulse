/**
 * 5.5 Fortschritt je Teilleistung (Spec-Update 25.11.2026): Phasen, die über die automatische Zuordnung aus einem
 * Leistungsbild mit Teilleistungsbewertung (Siemon) stammen, lassen sich je Grundleistung erfassen. Der Phasenfortschritt
 * ergibt sich gewichtet nach der Teilleistungsbewertung der beauftragten Grundleistungen; derselbe Stand ist „erbracht“
 * im Honorarmodul und Vorschlag der Rechnung (eine Quelle).
 */
import { schema, type Tx } from '@pulse/db';
import { Decimal, resolveProfile } from '@pulse/domain';
import { eq, inArray } from 'drizzle-orm';
import { catalogFor, loadFeeCatalog } from './fee-catalog';

export interface PhaseTeilleistungen {
  phaseId: string;
  items: { k: string; text: string; weight: number }[];
}

/** Teilleistungen (beauftragte Grundleistungen) je Phase eines Projekts */
export async function phaseTeilleistungen(tx: Tx, projectId: string): Promise<Map<string, PhaseTeilleistungen>> {
  const phases = await tx.select({ id: schema.phase.id, feeKey: schema.phase.feeKey }).from(schema.phase).where(eq(schema.phase.projectId, projectId));
  const parsed = phases
    .map((p) => {
      const m = /^([0-9a-f-]{36}):([0-9a-f-]{36}):LP(\d)$/.exec(p.feeKey ?? '');
      return m ? { phaseId: p.id, serviceId: m[2]!, lp: Number(m[3]) } : null;
    })
    .filter((x): x is { phaseId: string; serviceId: string; lp: number } => !!x);
  const out = new Map<string, PhaseTeilleistungen>();
  if (!parsed.length) return out;
  const services = await tx.select().from(schema.feePosition).where(inArray(schema.feePosition.id, [...new Set(parsed.map((p) => p.serviceId))]));
  const calcs = services.length ? await tx.select({ id: schema.feeCalculation.id, snapshot: schema.feeCalculation.catalogSnapshot }).from(schema.feeCalculation).where(inArray(schema.feeCalculation.id, [...new Set(services.map((s) => s.calculationId))])) : [];
  const current = await loadFeeCatalog(tx);
  for (const p of parsed) {
    const s = services.find((x) => x.id === p.serviceId);
    if (!s?.profileKey) continue;
    // Teilleistungsbewertung des Büros bzw. des beauftragten Ansatzes (Snapshot), je Ansatz überschriebene Prozente (2.4)
    const catalog = catalogFor(current, calcs.find((c) => c.id === s.calculationId)?.snapshot);
    const rows = resolveProfile(s.profileKey, catalog)?.teilleistungen?.[String(p.lp)];
    if (!rows) continue;
    const agreement = ((s.phases as { lp: number; teilleistungen?: string[] | null; tlPct?: Record<string, string> | null }[] | null) ?? []).find((x) => x.lp === p.lp);
    const agreed = agreement?.teilleistungen ?? null;
    out.set(p.phaseId, {
      phaseId: p.phaseId,
      items: rows.filter((r) => !agreed || agreed.includes(r[0])).map((r) => ({ k: r[0], text: r[1], weight: agreement?.tlPct?.[r[0]] !== undefined && agreement?.tlPct?.[r[0]] !== null ? Number(agreement.tlPct[r[0]]) : r[2] })),
    });
  }
  return out;
}

/** Phasenfortschritt aus dem Fortschritt je Teilleistung, gewichtet (2 Nachkommastellen) */
export function weightedProgress(items: PhaseTeilleistungen['items'], done: Readonly<Record<string, number>>): string {
  const w = items.reduce((s, i) => s.plus(i.weight), new Decimal(0));
  if (w.isZero()) return '0';
  return items
    .reduce((s, i) => s.plus(new Decimal(i.weight).times(done[i.k] ?? 0)), new Decimal(0))
    .dividedBy(w)
    .toDecimalPlaces(2)
    .toString();
}
