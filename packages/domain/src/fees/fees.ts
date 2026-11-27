/**
 * 4.2 Honorarberechnung: Tafelwerte mit linearer Interpolation (§ 13), Honorarsatz innerhalb der Spanne,
 * Leistungsphasen mit vereinbarten Anteilen, Zu-/Abschläge (z. B. Umbauzuschlag), Pauschal- und Zeithonorar,
 * besondere Leistungen, Nebenkosten, Sicherheitseinbehalt; anrechenbare Kosten Gebäude nach § 33 Abs. 2;
 * automatische Honorarzuordnung an Projektphasen (5.1.2).
 */
import { Decimal, roundToCents, type DecimalValue } from '../money/money';
import { HOAI2021_PROFILES, HOAI2021_TABLES, type FeeTable, type ServiceProfile } from './hoai2021-data';

export const ZONE_LABELS = ['I', 'II', 'III', 'IV', 'V'] as const;

export function profileByKey(key: string): ServiceProfile | undefined {
  return HOAI2021_PROFILES.find((p) => p.key === key);
}

export function tableByKey(key: string): FeeTable | undefined {
  return HOAI2021_TABLES.find((t) => t.key === key);
}

export interface TableFee {
  /** Honorar in Cent beim gewählten Satz; null außerhalb der Tafel (frei vereinbar) */
  feeCents: number | null;
  vonCents: number | null;
  bisCents: number | null;
  outOfRange: 'below' | 'above' | null;
}

/**
 * § 13: Zwischenwerte linear interpolieren. `basis` in der Einheit der Tafel (Euro, ha, VE), `zone` 1-basiert,
 * `ratePct` 0 = Basishonorarsatz (unterer Wert), 100 = oberer Honorarsatz.
 */
export function interpolateFee(table: FeeTable, basis: DecimalValue | number | string, zone: number, ratePct: DecimalValue | number | string = 0): TableFee {
  if (zone < 1 || zone > table.zones) throw new RangeError(`Honorarzone ${zone} gibt es in ${table.name} nicht.`);
  const b = new Decimal(basis);
  const rows = table.rows;
  const first = rows[0]!;
  const last = rows.at(-1)!;
  if (b.lessThan(first[0]!)) return { feeCents: null, vonCents: null, bisCents: null, outOfRange: 'below' };
  if (b.greaterThan(last[0]!)) return { feeCents: null, vonCents: null, bisCents: null, outOfRange: 'above' };
  const iv = 1 + (zone - 1) * 2;
  let lo = first;
  let hi = first;
  for (let i = 0; i < rows.length; i++) {
    if (b.greaterThanOrEqualTo(rows[i]![0]!)) lo = rows[i]!;
    if (b.lessThanOrEqualTo(rows[i]![0]!)) {
      hi = rows[i]!;
      break;
    }
  }
  const at = (col: number) => {
    if (lo === hi) return new Decimal(lo[col]!);
    const t = b.minus(lo[0]!).dividedBy(new Decimal(hi[0]!).minus(lo[0]!));
    return new Decimal(lo[col]!).plus(new Decimal(hi[col]! - lo[col]!).times(t));
  };
  const von = at(iv).times(100);
  const bis = at(iv + 1).times(100);
  const fee = von.plus(bis.minus(von).times(ratePct).dividedBy(100));
  return { feeCents: roundToCents(fee), vonCents: roundToCents(von), bisCents: roundToCents(bis), outOfRange: null };
}

/**
 * § 33 Abs. 2 (Gebäude, Innenräume): Kosten der Technischen Anlagen (KG 400) sind voll anrechenbar bis 25 % der
 * sonstigen anrechenbaren Kosten, darüber zur Hälfte.
 */
export function anrechenbareKostenGebaeude(otherCents: number, technicalCents: number): number {
  const quarter = new Decimal(otherCents).times(0.25);
  const full = Decimal.min(technicalCents, quarter);
  const half = Decimal.max(0, new Decimal(technicalCents).minus(quarter)).dividedBy(2);
  return roundToCents(new Decimal(otherCents).plus(full).plus(half));
}

/* Honorarpositionen eines Ansatzes ------------------------------------------------------------------ */

/* Honorarberechnung: Rechenkern in hoai-core.ts (Spec-Update 25.11.2026, Stufe 2a). */

export const COST_ESTIMATE_STAGES = ['estimate', 'calculation', 'tender', 'final'] as const;
export type CostEstimateStage = (typeof COST_ESTIMATE_STAGES)[number];
export const COST_STAGE_LABELS: Record<CostEstimateStage, string> = {
  estimate: 'Kostenschätzung',
  calculation: 'Kostenberechnung',
  tender: 'Kostenanschlag',
  final: 'Kostenfeststellung',
};

/** § 6: Honorar nach der Kostenberechnung, solange keine vorliegt nach der Kostenschätzung. */
