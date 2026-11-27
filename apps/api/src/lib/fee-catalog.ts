/**
 * 2.4 Kataloge des Honorarmoduls (Stufe 2b): Bürotafeln, eigene Teilleistungsbewertung und weitere Regelwerke je Mandant
 * laden; beauftragte Ansätze halten ihre Katalogwerte fest („Entwurf live, Auftrag fest“, Entscheidung 25.11.2026).
 */
import { schema, type Tx } from '@pulse/db';
import { catalogSnapshot, mergeCatalog, type CustomProfile, type FeeCatalog, type TableRows, type TlRows } from '@pulse/domain';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

/** aktueller Katalog des Mandanten (nur Abweichungen von der HOAI und eigene Leistungsbilder) */
export async function loadFeeCatalog(tx: Tx): Promise<FeeCatalog & { ruleSetNames: Record<string, string> }> {
  const overrides = await tx.select().from(schema.feeCatalogOverride);
  const sets = await tx.select().from(schema.feeRuleSet).orderBy(asc(schema.feeRuleSet.sort));
  const profiles = await tx.select().from(schema.feeRuleProfile).orderBy(asc(schema.feeRuleProfile.sort));
  const tables: Record<string, TableRows> = {};
  const rift: Record<string, TableRows> = {};
  const teilleistungen: Record<string, Record<string, TlRows>> = {};
  for (const o of overrides) {
    if (o.kind === 'table') tables[o.key] = o.data as TableRows;
    else if (o.kind === 'rift') rift[o.key] = o.data as TableRows;
    else teilleistungen[o.key] = o.data as Record<string, TlRows>;
  }
  return {
    tables,
    rift,
    teilleistungen,
    profiles: profiles.map((p) => customProfileOf(p)),
    ruleSetNames: Object.fromEntries(sets.map((s) => [s.id, s.name])),
  };
}

export function customProfileOf(p: typeof schema.feeRuleProfile.$inferSelect): CustomProfile {
  return {
    key: p.key,
    ruleSet: p.ruleSetId,
    section: p.section,
    name: p.name,
    unit: p.unit as CustomProfile['unit'],
    unitLabel: p.unitLabel,
    zones: p.zones,
    costKgs: (p.costKgs as string[] | null) ?? null,
    phases: p.phases as CustomProfile['phases'],
    rows: p.rows as TableRows,
    unchecked: p.unchecked,
  };
}

/** wirksamer Katalog eines Ansatzes: Snapshot (beauftragt) vor aktuellem Katalog */
export function catalogFor(current: FeeCatalog, snapshot: unknown): FeeCatalog {
  return snapshot ? mergeCatalog(current, snapshot as FeeCatalog) : current;
}

/** beim Beauftragen: verwendete Katalogwerte festhalten (nur Ansätze ohne Snapshot) */
export async function freezeCalculations(tx: Tx, where: { projectId: string; kind: 'main' } | { calcId: string }): Promise<void> {
  const calcs = await tx
    .select({ id: schema.feeCalculation.id })
    .from(schema.feeCalculation)
    .where(
      and(
        isNull(schema.feeCalculation.catalogSnapshot),
        'calcId' in where ? eq(schema.feeCalculation.id, where.calcId) : and(eq(schema.feeCalculation.projectId, where.projectId), eq(schema.feeCalculation.kind, 'main')),
      ),
    );
  if (!calcs.length) return;
  const catalog = await loadFeeCatalog(tx);
  const services = await tx
    .select({ calculationId: schema.feePosition.calculationId, profileKey: schema.feePosition.profileKey })
    .from(schema.feePosition)
    .where(and(inArray(schema.feePosition.calculationId, calcs.map((c) => c.id)), eq(schema.feePosition.kind, 'hoai')));
  for (const c of calcs) {
    const keys = services.filter((s) => s.calculationId === c.id && s.profileKey).map((s) => s.profileKey!);
    await tx.update(schema.feeCalculation).set({ catalogSnapshot: catalogSnapshot(keys, catalog) }).where(eq(schema.feeCalculation.id, c.id));
  }
}
