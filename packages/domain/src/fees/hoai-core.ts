/**
 * Rechenkern Honorarmodul (Spec-Update 25.11.2026, Stufe 2a; Anleitung docs/honorar Kap. 5–10):
 * Ansatz → Leistungsbilder (Rubriken) → Positionen; Bezugswert über Kostenregeln je Leistungsbild, Honorarzone frei /
 * Punkte / Objektliste, Honorarsatz, Interpolation (§ 13) mit RifT-Erweiterung oder gekennzeichneter Extrapolation,
 * Leistungsphasen mit Teilleistungen (Siemon), Spannen, Zuschläge (§§ 6, 11, 12, 56 Abs. 4, Erfolg/Malus), Positionen
 * prozentual / Menge × Einheitspreis / pauschal, Sonderpositionen, Rundung, Umsatzsteuer; Modus Angebot (vereinbart)
 * oder Rechnung (erbracht aus dem Leistungsstand); Hinweise. Reine Funktionen ohne I/O – läuft auch im Browser.
 */
import { allocate } from '../costs/costs';
import { Decimal, roundToCents, type DecimalValue } from '../money/money';
import { RIFT_TABLES } from './data/rift';
import { resolveProfile, type FeeCatalog, type TableRows } from './catalog';
import type { FeeTable } from './hoai2021-data';

type Dec = string | number;
const D = (v: Dec | null | undefined) => new Decimal(v === null || v === undefined || v === '' ? 0 : v);

/* Stammdaten (Anleitung 5.1, 5.3) ----------------------------------------------------------------------- */

/** Umbauzuschlag: Höchstwert je Leistungsbild (§ 6 Abs. 2 und Leistungsbild-Paragraphen); ohne Textform 20 %. */
export const UMBAU_MAX_PCT: Readonly<Record<string, number>> = { gebaeude: 33, innenraeume: 50, freianlagen: 33, ingenieurbau: 33, verkehr: 33, tragwerk: 50, tga: 50 };
export const UMBAU_DEFAULT_PCT = 20;

/** vereinbarbare Spannen der LPH-Bewertung in Textform (Anleitung 5.1, Fußnoten) */
export const PHASE_SPANS: Readonly<Record<string, Readonly<Record<number, readonly [number, number]>>>> = {
  ingenieurbau: { 2: [10, 20], 4: [5, 8], 5: [15, 35] },
  tragwerk: { 5: [20, 44] },
  tga: { 5: [14, 22] },
  bauvermessung: { 4: [45, 62] },
};

export interface ZoneScheme {
  merkmale: readonly { nr: number; text: string; max: number }[];
  /** Obergrenze der Punkte je Zone (aufsteigend) */
  bounds: readonly number[];
}
/** Punktsysteme (Anleitung 5.3) für die Objektplanung; Tragwerk und TGA ohne Punkte, Flächenplanung folgt mit 2b. */
export const ZONE_SCHEMES: Readonly<Record<string, ZoneScheme>> = {
  gebaeude: {
    merkmale: [
      { nr: 1, text: 'Einbindung in die Umgebung', max: 6 },
      { nr: 2, text: 'Anzahl der Funktionsbereiche', max: 9 },
      { nr: 3, text: 'Gestalterische Anforderungen', max: 9 },
      { nr: 4, text: 'Konstruktive Anforderungen', max: 6 },
      { nr: 5, text: 'Technische Ausrüstung', max: 6 },
      { nr: 6, text: 'Ausbau', max: 6 },
    ],
    bounds: [10, 18, 26, 34, 42],
  },
  innenraeume: {
    merkmale: [
      { nr: 1, text: 'Anzahl der Funktionsbereiche', max: 6 },
      { nr: 2, text: 'Anforderungen an die Lichtgestaltung', max: 6 },
      { nr: 3, text: 'Anforderungen an die Raumzuordnung und Raumproportion', max: 6 },
      { nr: 4, text: 'Technische Ausrüstung', max: 6 },
      { nr: 5, text: 'Farb- und Materialgestaltung', max: 9 },
      { nr: 6, text: 'Konstruktive Detailgestaltung', max: 9 },
    ],
    bounds: [10, 18, 26, 34, 42],
  },
  freianlagen: {
    merkmale: [
      { nr: 1, text: 'Einbindung in die Umgebung', max: 8 },
      { nr: 2, text: 'Schutz, Pflege und Entwicklung von Natur und Landschaft', max: 8 },
      { nr: 3, text: 'Anzahl der Funktionsbereiche', max: 6 },
      { nr: 4, text: 'Gestalterische Anforderungen', max: 8 },
      { nr: 5, text: 'Ver- und Entsorgungseinrichtungen', max: 6 },
    ],
    bounds: [8, 15, 22, 29, 36],
  },
  ingenieurbau: {
    merkmale: [
      { nr: 1, text: 'Geologische und baugrundtechnische Gegebenheiten', max: 5 },
      { nr: 2, text: 'Technische Ausrüstung oder Ausstattung', max: 5 },
      { nr: 3, text: 'Einbindung in die Umgebung oder das Objektumfeld', max: 5 },
      { nr: 4, text: 'Umfang der Funktionsbereiche oder der konstruktiven oder technischen Anforderungen', max: 10 },
      { nr: 5, text: 'Fachspezifische Bedingungen', max: 15 },
    ],
    bounds: [10, 17, 25, 33, 40],
  },
  verkehr: {
    merkmale: [
      { nr: 1, text: 'Geologische und baugrundtechnische Gegebenheiten', max: 5 },
      { nr: 2, text: 'Technische Ausrüstung oder Ausstattung', max: 5 },
      { nr: 3, text: 'Einbindung in die Umgebung oder in das Objektumfeld', max: 15 },
      { nr: 4, text: 'Umfang der Funktionsbereiche oder der konstruktiven oder technischen Anforderungen', max: 10 },
      { nr: 5, text: 'Fachspezifische Bedingungen', max: 5 },
    ],
    bounds: [10, 17, 25, 33, 40],
  },
};

export function zoneFromPoints(scheme: ZoneScheme, points: Readonly<Record<string, number>>): { zone: number; total: number; errors: string[] } {
  const errors: string[] = [];
  let total = 0;
  for (const m of scheme.merkmale) {
    const p = points[String(m.nr)] ?? 0;
    if (p < 0 || p > m.max) errors.push(`${m.text}: höchstens ${m.max} Punkte.`);
    total += p;
  }
  const idx = scheme.bounds.findIndex((b) => total <= b);
  return { zone: (idx === -1 ? scheme.bounds.length - 1 : idx) + 1, total, errors };
}

/** § 11 Abs. 3/4 Wiederholungsfaktor für LPH 1–6: 1. Objekt 100 %, 1.–4. Wiederholung 50 %, 5.–7. 40 %, ab 8. 10 %. */
export function repetitionFactor(n: number): number {
  if (n <= 0) return 1;
  if (n <= 4) return 0.5;
  if (n <= 7) return 0.4;
  return 0.1;
}

/* Bezugswert: Kostenregeln je Leistungsbild (Anleitung 5.2, 6.1) ---------------------------------------- */

export interface CostInput {
  /** Kostengruppen DIN 276 netto in Cent (beliebige Ebene, keine Doppelzählung von Eltern und Kindern) */
  kg: Readonly<Record<string, number>>;
  /** Anrechenbarkeit je Kostengruppe in % (Vorrang hat die tiefste angegebene Ebene); Standard 100 */
  chargeability?: Readonly<Record<string, number>>;
  /** Technik vom Auftragnehmer selbst geplant/überwacht (§ 33 Abs. 2 u. a.) → voll anrechenbar */
  technikSelbstGeplant?: boolean;
  /** mitzuverarbeitende Bausubstanz (§ 4 Abs. 3) in Cent, wird addiert */
  mvbCents?: number;
  /** Tragwerk: Ingenieurbauwerk bzw. Textform → 90 % KG 300 + 15 % KG 400 (§ 50 Abs. 2) */
  tragwerkIngenieurbau?: boolean;
  /** Verkehrsanlagen § 46: Erdarbeiten (Cent, nur LPH 1–7/9 bis 40 %), Ingenieurbauwerke nicht nach § 43 (10 %), Streifenfaktor */
  earthworksCents?: number;
  ibwCents?: number;
  laneFactor?: number;
  /** TGA: Anlagengruppen (KG 410…480), die dieses Leistungsbild umfasst; leer = KG 400 gesamt */
  anlagengruppen?: readonly string[];
}

export interface Basis {
  /** Bezugswert in Euro bzw. ha/VE als Dezimalzahl */
  value: DecimalValue;
  /** Verkehrsanlagen: eigener Bezugswert für LPH 8 (§ 46 Abs. 4/5) */
  lph8?: DecimalValue;
  rule: string;
  steps: string[];
}

function chargeableKg(c: CostInput, codeFilter: (code: string) => boolean): DecimalValue {
  let sum = new Decimal(0);
  for (const [code, cents] of Object.entries(c.kg)) {
    if (!codeFilter(code)) continue;
    // Anrechenbarkeit: tiefste passende Angabe (z. B. 331 vor 330 vor 300)
    const keys = Object.keys(c.chargeability ?? {}).filter((k) => code.startsWith(k.replace(/0+$/, '') || k)).sort((a, b) => b.replace(/0+$/, '').length - a.replace(/0+$/, '').length);
    const pct = keys.length ? c.chargeability![keys[0]!]! : 100;
    sum = sum.plus(new Decimal(cents).times(pct).dividedBy(100));
  }
  return sum;
}
const group = (prefix: string) => (code: string) => code.startsWith(prefix);

/** Bezugswert eines Leistungsbilds aus einem weiteren Regelwerk: Summe der gewählten Kostengruppen (anrechenbar) + mvB */
export function basisFromKgs(kgs: readonly string[] | null, c: CostInput): Basis {
  const list = kgs && kgs.length ? kgs : ['300', '400'];
  let total = new Decimal(0);
  for (const k of list) total = total.plus(chargeableKg(c, group(k.replace(/0+$/, '') || k)));
  const mvb = new Decimal(c.mvbCents ?? 0);
  const steps = [`KG ${list.join(' + ')} ${total.dividedBy(100).toDecimalPlaces(2).toNumber().toLocaleString('de-DE', { minimumFractionDigits: 2 })} €`];
  if (!mvb.isZero()) steps.push(`+ mitzuverarbeitende Bausubstanz ${mvb.dividedBy(100).toDecimalPlaces(2).toNumber().toLocaleString('de-DE', { minimumFractionDigits: 2 })} € (§ 4 Abs. 3)`);
  return { value: total.plus(mvb).dividedBy(100), rule: 'KATALOG', steps };
}

/** § 33 Abs. 2 (und §§ 42, 46): Technik voll bis 25 % der sonstigen anrechenbaren Kosten, darüber zur Hälfte. */
export function technikRule(otherCents: DecimalValue, technikCents: DecimalValue, selbstGeplant: boolean): DecimalValue {
  if (selbstGeplant) return technikCents;
  const cap = otherCents.times(0.25);
  return technikCents.lessThanOrEqualTo(cap) ? technikCents : cap.plus(technikCents.minus(cap).dividedBy(2));
}

export function basisFromCosts(profileKey: string, c: CostInput): Basis {
  const eur = (d: DecimalValue) => d.dividedBy(100);
  const fmt = (d: DecimalValue) => `${eur(d).toDecimalPlaces(2).toNumber().toLocaleString('de-DE', { minimumFractionDigits: 2 })} €`;
  const k300 = chargeableKg(c, group('3'));
  const k400 = chargeableKg(c, group('4'));
  const k500 = chargeableKg(c, group('5'));
  const mvb = new Decimal(c.mvbCents ?? 0);
  const steps: string[] = [];
  let total: DecimalValue;
  let lph8: DecimalValue | undefined;
  let rule: string;
  switch (profileKey) {
    case 'gebaeude':
    case 'innenraeume':
    case 'waermeschutz': {
      const t = technikRule(k300, k400, !!c.technikSelbstGeplant);
      steps.push(`KG 300 ${fmt(k300)}`, `KG 400 ${fmt(k400)} → anrechenbar ${fmt(t)}${c.technikSelbstGeplant ? ' (selbst geplant)' : ' (§ 33 Abs. 2)'}`);
      total = k300.plus(t);
      rule = 'GEB_33';
      break;
    }
    case 'bauakustik':
    case 'raumakustik':
      total = k300.plus(k400);
      steps.push(`KG 300 ${fmt(k300)} + KG 400 ${fmt(k400)}`);
      rule = profileKey === 'bauakustik' ? 'BA_124' : 'RA_125';
      break;
    case 'freianlagen':
      total = k500;
      steps.push(`KG 500 ${fmt(k500)} (§ 38)`);
      rule = 'FA_38';
      break;
    case 'ingenieurbau': {
      const t = technikRule(k300, k400, !!c.technikSelbstGeplant);
      total = k300.plus(t);
      steps.push(`Baukonstruktion ${fmt(k300)}`, `Technik ${fmt(k400)} → ${fmt(t)} (§ 42 Abs. 2)`);
      rule = 'IBW_42';
      break;
    }
    case 'verkehr': {
      const earth = new Decimal(c.earthworksCents ?? 0);
      const t = technikRule(k300, k400, !!c.technikSelbstGeplant);
      const earthCapped = Decimal.min(earth, k300.times(0.4));
      const ibw = new Decimal(c.ibwCents ?? 0).times(0.1);
      const lane = new Decimal(c.laneFactor ?? 1);
      lph8 = k300.plus(t).plus(earth).plus(mvb);
      total = k300.plus(t).plus(earthCapped).plus(ibw).times(lane);
      steps.push(
        `Baukonstruktion ${fmt(k300)}, Technik → ${fmt(t)}`,
        `Erdarbeiten ${fmt(earth)} → bis 40 %: ${fmt(earthCapped)}; Ingenieurbauwerke 10 %: ${fmt(ibw)}; Streifenfaktor ${lane.toString().replace('.', ',')} (LPH 1–7, 9)`,
        `LPH 8 ohne diese Kürzungen: ${fmt(lph8)} (§ 46 Abs. 4/5)`,
      );
      rule = 'VA_46';
      break;
    }
    case 'tragwerk': {
      const [a, b] = c.tragwerkIngenieurbau ? [0.9, 0.15] : [0.55, 0.1];
      total = k300.times(a).plus(k400.times(b));
      steps.push(`${a * 100} % KG 300 + ${b * 100} % KG 400 (§ 50 Abs. ${c.tragwerkIngenieurbau ? 2 : 1})`);
      rule = 'TW_50';
      break;
    }
    case 'tga': {
      const groups = c.anlagengruppen?.length ? c.anlagengruppen : null;
      total = groups ? groups.reduce((s, g) => s.plus(chargeableKg(c, group(g.slice(0, 2)))), new Decimal(0)) : k400;
      steps.push(groups ? `Anlagengruppen ${groups.join(', ')}: ${fmt(total)} (§ 54)` : `KG 400 ${fmt(total)} (§ 54)`);
      rule = 'TA_54';
      break;
    }
    case 'geotechnik': {
      total = k300.times(0.55).plus(k400.times(0.1));
      steps.push('anrechenbare Kosten der Tragwerksplanung (Anl. 1.3.2)');
      rule = 'GT_132';
      break;
    }
    case 'bauvermessung':
      total = k300.plus(k400).times(0.8);
      steps.push('Herstellkosten × 80 % (Gebäude/Verkehrsanlagen; Ingenieurbauwerke 100 % per Übersteuerung)');
      rule = 'BV_145';
      break;
    default:
      total = k300.plus(k400);
      steps.push(`KG 300 + KG 400 ${fmt(total)}`);
      rule = 'KG_300_400';
  }
  if (!mvb.isZero()) steps.push(`+ mitzuverarbeitende Bausubstanz ${fmt(mvb)} (§ 4 Abs. 3)`);
  if (profileKey !== 'verkehr') total = total.plus(mvb);
  return { value: eur(total), lph8: lph8 ? eur(lph8) : undefined, rule, steps };
}

/**
 * mvB-Assistent (Wertfaktorenmodell, Funktionsbeschreibung 4.2.1): Σ Menge × Einheitswert × Wertfaktor je Bauteil,
 * mal Gesamtleistungsfaktor = Σ (Phasenprozent × Leistungsfaktor der Phase) ÷ Σ Phasenprozent der vereinbarten Phasen.
 */
export function mvbAssistant(rows: readonly { qty: Dec; unitValueCents: number; valueFactor: Dec }[], phases: readonly { pct: Dec; factor: Dec }[]): { valueCents: number; factor: DecimalValue; mvbCents: number } {
  const value = rows.reduce((s, r) => s.plus(D(r.qty).times(r.unitValueCents).times(D(r.valueFactor))), new Decimal(0));
  const pctSum = phases.reduce((s, p) => s.plus(D(p.pct)), new Decimal(0));
  const factor = pctSum.isZero() ? new Decimal(1) : phases.reduce((s, p) => s.plus(D(p.pct).times(D(p.factor))), new Decimal(0)).dividedBy(pctSum);
  return { valueCents: roundToCents(value), factor, mvbCents: roundToCents(value.times(factor)) };
}

/* Interpolation mit Tafelerweiterung ---------------------------------------------------------------------- */

export type OutsideMode = 'free' | 'rift' | 'extrapolate';
export interface TableResult {
  feeCents: number | null;
  vonCents: number | null;
  bisCents: number | null;
  source: 'hoai' | 'rift' | 'extrapolated' | 'fixed' | 'none';
  outOfRange: 'below' | 'above' | null;
  /** Stützstellen x_u, x_o für den Rechenweg */
  xu: number | null;
  xo: number | null;
}

function interpolateRows(rows: readonly (readonly number[])[], basis: DecimalValue, zone: number, ratePct: Dec, extrapolate: boolean): Omit<TableResult, 'source' | 'outOfRange'> | null {
  const first = rows[0]!;
  const last = rows.at(-1)!;
  let lo: readonly number[];
  let hi: readonly number[];
  if (basis.lessThan(first[0]!)) {
    if (!extrapolate) return null;
    [lo, hi] = [rows[0]!, rows[1]!];
  } else if (basis.greaterThan(last[0]!)) {
    if (!extrapolate) return null;
    [lo, hi] = [rows.at(-2)!, last];
  } else {
    lo = first;
    hi = first;
    for (const r of rows) {
      if (basis.greaterThanOrEqualTo(r[0]!)) lo = r;
      if (basis.lessThanOrEqualTo(r[0]!)) {
        hi = r;
        break;
      }
    }
  }
  const iv = 1 + (zone - 1) * 2;
  const at = (col: number) => (lo === hi ? new Decimal(lo[col]!) : new Decimal(lo[col]!).plus(new Decimal(hi[col]! - lo[col]!).times(basis.minus(lo[0]!).dividedBy(hi[0]! - lo[0]!))));
  const von = at(iv).times(100);
  const bis = at(iv + 1).times(100);
  return { feeCents: roundToCents(von.plus(bis.minus(von).times(ratePct).dividedBy(100))), vonCents: roundToCents(von), bisCents: roundToCents(bis), xu: lo[0]!, xo: hi[0]! };
}

/** § 13 mit Tafelerweiterung: innerhalb der HOAI-Tafel, darüber RifT (falls vorhanden), sonst Extrapolation als Vorschlag oder frei. */
export function tableFee(table: FeeTable, profileKey: string, basis: Dec | DecimalValue, zone: number, ratePct: Dec, outside: OutsideMode, riftRows?: TableRows | null): TableResult {
  if (zone < 1 || zone > table.zones) throw new RangeError(`Honorarzone ${zone} gibt es in ${table.name} nicht.`);
  // Tafel noch nicht gepflegt (weiteres Regelwerk): nur freies Grundhonorar
  if (table.rows.length < 2) return { feeCents: null, vonCents: null, bisCents: null, source: 'none', outOfRange: null, xu: null, xo: null };
  const b = new Decimal(basis);
  const inner = interpolateRows(table.rows, b, zone, ratePct, false);
  if (inner) return { ...inner, source: 'hoai', outOfRange: null };
  const outOfRange = b.lessThan(table.rows[0]![0]!) ? 'below' : 'above';
  const rift = riftRows === undefined ? RIFT_TABLES[profileKey] : riftRows;
  if (outside === 'rift' && outOfRange === 'above' && rift && rift.length > 1) {
    const r = interpolateRows(rift, b, zone, ratePct, false);
    if (r) return { ...r, source: 'rift', outOfRange };
  }
  if (outside === 'extrapolate') {
    const r = interpolateRows(table.rows, b, zone, ratePct, true)!;
    return { ...r, source: 'extrapolated', outOfRange };
  }
  return { feeCents: null, vonCents: null, bisCents: null, source: 'none', outOfRange, xu: null, xo: null };
}

/* Eingaben ------------------------------------------------------------------------------------------------ */

export interface PhaseAgreement {
  lp: number;
  /** vereinbarter Anteil in % des Gesamthonorars */
  pct: Dec;
  /** § 8 Abs. 2: beauftragte Teilleistungen (Kürzel); gesetzt → Anteil = Σ Teilleistungs-% */
  teilleistungen?: readonly string[] | null;
  /** abweichende Kostenbasis dieser Phase (Bezugswert), z. B. LPH 1–4 alt, LPH 5–9 neu */
  basis?: Dec | null;
  /** 2.4: Teilleistungsbewertung je Ansatz überschrieben (Kürzel → % des Gesamthonorars) */
  tlPct?: Readonly<Record<string, Dec>> | null;
}

export interface ServiceInput {
  id: string;
  profileKey: string;
  label?: string | null;
  basisMode: 'costs' | 'manual';
  costs?: CostInput | null;
  /** manuell / vereinbart: Euro bzw. ha/VE */
  manualBasis?: Dec | null;
  zone: number;
  ratePct: Dec;
  /** Grundhonorar frei festgelegt (Cent) – Tafel wird übersprungen */
  fixedBaseFeeCents?: number | null;
  outside?: OutsideMode;
  /** null = alle Leistungsphasen mit HOAI-Bewertung */
  phases?: readonly PhaseAgreement[] | null;
  extraPhases?: readonly { key: string; name: string; pct: Dec }[];
  umbauPct?: Dec | null;
  /** § 12 Abs. 2: LPH-8-Bewertung um bis zu 50 % erhöhen (Prozent der Bewertung) */
  repairLph8Pct?: Dec | null;
  /** § 11: Nummer der Wiederholung (0 = erstes Objekt) */
  repetition?: number;
  /** freier Zu-/Abschlag in % auf das Grundleistungshonorar */
  adjustPct?: Dec | null;
  /** Erfolgs- (+, bis 20 %) bzw. Malushonorar (−, bis 5 %) auf das Grundleistungshonorar */
  successPct?: Dec | null;
  /** § 56 Abs. 4: Anlagengruppe in mehreren Zonen → Kosten je Zone */
  tgaZones?: readonly { zone: number; costsCents: number }[] | null;
  /** Vereinbarung in Textform (§ 7) – sonst Hinweis bei Satz > 0 oder Umbau ≠ 20 % */
  textForm?: boolean;
  /** Basis der Hinweise: Kostenberechnung vorhanden? */
  costStage?: 'estimate' | 'calculation' | 'tender' | 'final' | null;
}

export type ItemKind = 'special' | 'surcharge' | 'deduction' | 'additional' | 'flat' | 'time' | 'special_total';
export type ItemCalc = 'pct' | 'qty' | 'flat';
export type PctBasis = 'base_fee' | 'lph_sum' | 'service_total' | 'net_total';
export interface ItemInput {
  id: string;
  /** null = ansatzweit (Sonderposition bzw. Position auf die Summe aller Leistungsbilder) */
  serviceId: string | null;
  kind: ItemKind;
  label: string;
  calc: ItemCalc;
  pct?: Dec | null;
  pctBasis?: PctBasis | null;
  qty?: Dec | null;
  unitPriceCents?: number | null;
  amountCents?: number | null;
  /** optional = nicht summiert (Druckoption) */
  optional?: boolean;
}

export interface ComputeInput {
  services: readonly ServiceInput[];
  items: readonly ItemInput[];
  vatRatePct: Dec;
  /** Rundung auf Schritt (Cent, z. B. 1000 = 10 €) oder auf festen Nettobetrag */
  rounding?: { stepCents?: number | null; targetNetCents?: number | null } | null;
  mode: 'offer' | 'invoice';
  /** erbracht in % des vereinbarten Betrags je Zeilenschlüssel (aus dem Leistungsstand, 5.5) */
  delivered?: Readonly<Record<string, number>>;
  /** erbracht je Teilleistung (Schlüssel `${serviceId}:LP3:a`) in % der Teilleistung */
  deliveredItems?: Readonly<Record<string, number>>;
  consumer?: boolean;
  /** 2.4 Kataloge des Büros (Bürotafeln, Teilleistungen, weitere Regelwerke); beauftragte Ansätze mit Snapshot */
  catalog?: FeeCatalog | null;
}

/* Ergebnis ------------------------------------------------------------------------------------------------ */

export interface Hint {
  code: string;
  level: 'info' | 'warnung' | 'fehler';
  text: string;
  serviceId?: string;
}

export interface CoreLine {
  /** stabiler Schlüssel ohne Ansatz-Präfix: `${serviceId}:LP3`, `${serviceId}:X:${key}`, `${serviceId}:umbau`, `item:${id}`, `rounding` */
  key: string;
  serviceId: string | null;
  kind: 'phase' | 'extra_phase' | 'surcharge' | 'item' | 'special' | 'rounding';
  label: string;
  lp: number | null;
  /** Grundphase – Ziel verteilter Zuschläge */
  base: boolean;
  agreedCents: number;
  deliveredCents: number;
}

export interface PhaseResult {
  key: string;
  lp: number;
  name: string;
  hoaiPct: number;
  agreedPct: DecimalValue;
  deliveredPct: DecimalValue;
  agreedCents: number;
  deliveredCents: number;
  teilleistungen: { k: string; text: string; pct: number; agreed: boolean; deliveredPct: number }[] | null;
}

export interface ServiceResult {
  id: string;
  profileKey: string;
  label: string;
  unit: 'eur' | 'ha' | 've';
  basis: { value: DecimalValue; lph8?: DecimalValue; rule: string; steps: string[] };
  zone: number;
  ratePct: DecimalValue;
  table: TableResult;
  baseFeeCents: number;
  phases: PhaseResult[];
  lines: CoreLine[];
  agreedCents: number;
  deliveredCents: number;
}

export interface ComputeResult {
  services: ServiceResult[];
  lines: CoreLine[];
  /** Summe nach Modus (Angebot: vereinbart, Rechnung: erbracht) */
  netCents: number;
  agreedNetCents: number;
  deliveredNetCents: number;
  vatCents: number;
  grossCents: number;
  hints: Hint[];
}

const ITEM_LABEL: Record<ItemKind, string> = {
  special: 'Besondere Leistung',
  surcharge: 'Zuschlag',
  deduction: 'Abschlag',
  additional: 'Nebenkosten',
  flat: 'Pauschalhonorar',
  time: 'Zeithonorar',
  special_total: 'Sonderposition',
};
export const ITEM_KIND_LABELS = ITEM_LABEL;

function itemAmount(it: ItemInput, bases: Record<PctBasis, number>): number {
  let v: number;
  if (it.calc === 'pct') v = roundToCents(new Decimal(bases[it.pctBasis ?? 'service_total']).times(D(it.pct)).dividedBy(100));
  else if (it.calc === 'qty') v = roundToCents(D(it.qty).times(it.unitPriceCents ?? 0));
  else v = it.amountCents ?? 0;
  return it.kind === 'deduction' ? -Math.abs(v) : v;
}

/* Berechnung ---------------------------------------------------------------------------------------------- */

export function computeFees(input: ComputeInput): ComputeResult {
  const hints: Hint[] = [];
  const results: ServiceResult[] = [];
  const allLines: CoreLine[] = [];
  const dPct = (key: string) => input.delivered?.[key];

  for (const s of input.services) {
    const lines: CoreLine[] = [];
    const resolved = resolveProfile(s.profileKey, input.catalog);
    if (!resolved) throw new RangeError(`Unbekanntes Leistungsbild: ${s.profileKey}`);
    const { profile, table, rift } = resolved;
    const label = s.label || profile.name;
    const hint = (code: string, level: Hint['level'], text: string) => hints.push({ code, level, text: `${label}: ${text}`, serviceId: s.id });
    if (resolved.tableSource === 'office') hint('BUEROTAFEL', 'info', 'Grundhonorar aus der Bürotafel (abweichend von der HOAI-Tafel).');
    if (resolved.custom?.unchecked) hint('REGELWERK_UNGEPRUEFT', 'warnung', 'Leistungsbild aus einem weiteren Regelwerk, vom Büro noch nicht geprüft.');
    if (resolved.custom && table.rows.length < 2 && (s.fixedBaseFeeCents === null || s.fixedBaseFeeCents === undefined)) hint('TAFEL_FEHLT', 'fehler', 'Für dieses Leistungsbild ist noch keine Tafel gepflegt. Grundhonorar frei festlegen oder Tafel im Katalog erfassen.');

    // 1 Bezugswert
    let basis: Basis;
    if (s.basisMode === 'costs' && s.costs && table.unit === 'eur') basis = resolved.custom ? basisFromKgs(resolved.custom.costKgs, s.costs) : basisFromCosts(s.profileKey, s.costs);
    else basis = { value: D(s.manualBasis), rule: 'manuell', steps: ['vereinbarter Bezugswert'] };
    if (s.basisMode === 'costs' && (s.costStage ?? null) === 'estimate') hint('KEINE_KOSTENBERECHNUNG', 'info', 'Honorar auf Basis der Kostenschätzung (§ 6 Abs. 1).');

    // 2–4 Zone, Satz, Grundhonorar
    const rate = D(s.ratePct);
    let tr: TableResult;
    if (s.fixedBaseFeeCents !== null && s.fixedBaseFeeCents !== undefined) {
      const o = tableFee(table, s.profileKey, basis.value, s.zone, 0, 'free', rift);
      const u = tableFee(table, s.profileKey, basis.value, s.zone, 100, 'free', rift);
      tr = { feeCents: s.fixedBaseFeeCents, vonCents: o.vonCents, bisCents: u.bisCents, source: 'fixed', outOfRange: o.outOfRange, xu: o.xu, xo: o.xo };
    } else if (s.profileKey === 'tga' && s.tgaZones && s.tgaZones.length > 1) {
      // § 56 Abs. 4: Honorar aus der Summe je Zone, anteilig nach den Kosten der Zone
      const sum = s.tgaZones.reduce((a, z) => a + z.costsCents, 0);
      const sumEur = new Decimal(sum).dividedBy(100);
      let fee = new Decimal(0);
      let ok = true;
      for (const z of s.tgaZones) {
        const r = tableFee(table, s.profileKey, sumEur, z.zone, rate.toString(), s.outside ?? 'rift', rift);
        if (r.feeCents === null) ok = false;
        else fee = fee.plus(new Decimal(r.feeCents).times(z.costsCents).dividedBy(sum));
      }
      basis = { ...basis, value: sumEur, steps: [...basis.steps, `§ 56 Abs. 4: ${s.tgaZones.map((z) => `Zone ${z.zone}`).join(' / ')} anteilig nach Kosten`] };
      tr = { feeCents: ok ? roundToCents(fee) : null, vonCents: null, bisCents: null, source: ok ? 'hoai' : 'none', outOfRange: null, xu: null, xo: null };
    } else {
      tr = tableFee(table, s.profileKey, basis.value, s.zone, rate.toString(), s.outside ?? 'rift', rift);
    }
    if (tr.feeCents === null && table.rows.length >= 2) hint('AUSSERHALB_TAFEL', 'fehler', 'Der Bezugswert liegt außerhalb der Honorartafel. Bitte Grundhonorar frei vereinbaren.');
    if (tr.source === 'extrapolated') hint('EXTRAPOLATION', 'warnung', 'Grundhonorar durch Fortschreibung der Tafel – nicht HOAI, nur Vorschlag.');
    if (tr.source === 'rift') hint('RIFT', 'info', 'Grundhonorar aus den erweiterten Honorartafeln (RifT) oberhalb der HOAI-Tafel.');
    if (!s.textForm && (rate.greaterThan(0) || (s.umbauPct !== null && s.umbauPct !== undefined && !D(s.umbauPct).equals(UMBAU_DEFAULT_PCT) && !D(s.umbauPct).isZero())))
      hint('TEXTFORM_FEHLT', 'warnung', 'Ohne Vereinbarung in Textform gilt der Basishonorarsatz (§ 7 Abs. 1) und ein Umbauzuschlag von 20 %.');
    const gh = tr.feeCents ?? 0;
    const ghLph8 = basis.lph8 ? (tableFee(table, s.profileKey, basis.lph8, s.zone, rate.toString(), s.outside ?? 'rift', rift).feeCents ?? 0) : gh;

    // 5 Leistungsphasen
    const agreed: PhaseAgreement[] = (s.phases ?? profile.phases.map((p) => ({ lp: p.lp, pct: p.pct }))).map((a) => ({ ...a }));
    const tl = resolved.teilleistungen;
    const phases: PhaseResult[] = [];
    let lphAgreed = 0;
    let lphDelivered = 0;
    const repeat = repetitionFactor(s.repetition ?? 0);
    for (const a of agreed) {
      const ph = profile.phases.find((x) => x.lp === a.lp);
      if (!ph) throw new RangeError(`Leistungsphase ${a.lp} gibt es in ${profile.name} nicht.`);
      const raw = tl?.[String(a.lp)] ?? null;
      const items = raw?.map((i): readonly [string, string, number] => (a.tlPct?.[i[0]] !== undefined && a.tlPct?.[i[0]] !== null ? [i[0], i[1], Number(a.tlPct[i[0]])] : i)) ?? null;
      let pct = D(a.pct);
      if (a.teilleistungen && items) pct = items.filter((i) => a.teilleistungen!.includes(i[0])).reduce((x, i) => x.plus(i[2]), new Decimal(0));
      if (a.lp === 8 && s.repairLph8Pct && !D(s.repairLph8Pct).isZero()) {
        if (D(s.repairLph8Pct).greaterThan(50)) hint('INSTANDSETZUNG_UEBER_MAX', 'warnung', 'LPH 8 höchstens um 50 % ihrer Bewertung erhöhen (§ 12 Abs. 2).');
        pct = pct.times(new Decimal(1).plus(D(s.repairLph8Pct).dividedBy(100)));
      }
      const span = PHASE_SPANS[s.profileKey]?.[a.lp];
      if (span ? pct.lessThan(span[0]) || pct.greaterThan(span[1]) : pct.greaterThan(ph.pct) && !(a.lp === 8 && s.repairLph8Pct))
        hint(span ? 'SPANNE_VERLETZT' : 'LPH_UEBER_BEWERTUNG', span ? 'fehler' : 'warnung', `LPH ${a.lp}: ${pct.toString().replace('.', ',')} % ${span ? `außerhalb der Spanne ${span[0]}–${span[1]} %` : `über der Bewertung (${ph.pct} %)`}.`);
      const phaseGh = a.basis !== null && a.basis !== undefined ? (tableFee(table, s.profileKey, D(a.basis), s.zone, rate.toString(), s.outside ?? 'rift', rift).feeCents ?? 0) : a.lp === 8 ? ghLph8 : gh;
      const factor = a.lp <= 6 ? repeat : 1;
      const agreedCents = roundToCents(new Decimal(phaseGh).times(pct).dividedBy(100).times(factor));
      const key = `${s.id}:LP${a.lp}`;
      // erbracht: Leistungsstand der Phase (% des vereinbarten) bzw. gewichtet je Teilleistung
      let deliveredShare = new Decimal(dPct(key) ?? 0);
      const tlRows =
        items && a.teilleistungen
          ? items.map((i) => ({ k: i[0], text: i[1], pct: i[2], agreed: a.teilleistungen!.includes(i[0]), deliveredPct: input.deliveredItems?.[`${key}:${i[0]}`] ?? 0 }))
          : items
            ? items.map((i) => ({ k: i[0], text: i[1], pct: i[2], agreed: true, deliveredPct: input.deliveredItems?.[`${key}:${i[0]}`] ?? 0 }))
            : null;
      if (tlRows && Object.keys(input.deliveredItems ?? {}).some((k) => k.startsWith(`${key}:`))) {
        const w = tlRows.filter((r) => r.agreed).reduce((x, r) => x + r.pct, 0);
        deliveredShare = w === 0 ? new Decimal(0) : tlRows.filter((r) => r.agreed).reduce((x, r) => x.plus(new Decimal(r.pct).times(r.deliveredPct)), new Decimal(0)).dividedBy(w);
      }
      if (deliveredShare.greaterThan(100)) hint('ERBRACHT_GT_VEREINBART', 'warnung', `LPH ${a.lp}: erbrachter Anteil übersteigt den vereinbarten.`);
      const deliveredCents = roundToCents(new Decimal(agreedCents).times(deliveredShare).dividedBy(100));
      lphAgreed += agreedCents;
      lphDelivered += deliveredCents;
      phases.push({ key, lp: a.lp, name: ph.name, hoaiPct: ph.pct, agreedPct: pct, deliveredPct: pct.times(deliveredShare).dividedBy(100), agreedCents, deliveredCents, teilleistungen: tlRows });
      lines.push({ key, serviceId: s.id, kind: 'phase', label: `LP ${a.lp} ${ph.name}`, lp: a.lp, base: true, agreedCents, deliveredCents });
    }
    for (const x of s.extraPhases ?? []) {
      const key = `${s.id}:X:${x.key}`;
      const agreedCents = roundToCents(new Decimal(gh).times(D(x.pct)).dividedBy(100));
      const deliveredCents = roundToCents(new Decimal(agreedCents).times(dPct(key) ?? 0).dividedBy(100));
      lphAgreed += agreedCents;
      lphDelivered += deliveredCents;
      lines.push({ key, serviceId: s.id, kind: 'extra_phase', label: x.name, lp: null, base: true, agreedCents, deliveredCents });
    }
    if (!s.phases) {
      // Vollbeauftragung: keine Prüfung auf 100 %
    } else {
      const sum = agreed.reduce((x, a) => x.plus(D(a.pct)), new Decimal(0));
      if (!sum.equals(100) && agreed.length === profile.phases.length) hint('LPH_SUMME_UNGLEICH_100', 'info', `Summe der vereinbarten Anteile ${sum.toString().replace('.', ',')} %.`);
    }
    const deliveredRatio = lphAgreed === 0 ? new Decimal(0) : new Decimal(lphDelivered).dividedBy(lphAgreed);
    const surcharge = (key: string, lbl: string, base: number, pct: Dec) => {
      const agreedCents = roundToCents(new Decimal(base).times(D(pct)).dividedBy(100));
      const deliveredCents = dPct(`${s.id}:${key}`) !== undefined ? roundToCents(new Decimal(agreedCents).times(dPct(`${s.id}:${key}`)!).dividedBy(100)) : roundToCents(deliveredRatio.times(agreedCents));
      lines.push({ key: `${s.id}:${key}`, serviceId: s.id, kind: 'surcharge', label: lbl, lp: null, base: false, agreedCents, deliveredCents });
      return agreedCents;
    };
    const pctLabel = (v: Dec | DecimalValue) => new Decimal(v).abs().toString().replace('.', ',');

    // 6 Zu- und Abschläge auf das Grundleistungshonorar
    let grund = lphAgreed;
    if (s.umbauPct && !D(s.umbauPct).isZero()) {
      const max = UMBAU_MAX_PCT[s.profileKey];
      if (max && D(s.umbauPct).greaterThan(max)) hint('UMBAU_UEBER_MAX', 'warnung', `Umbauzuschlag über dem HOAI-Orientierungswert (${max} %).`);
      grund += surcharge('umbau', `Umbauzuschlag ${pctLabel(s.umbauPct)} %`, lphAgreed, s.umbauPct);
    }
    const grundForPct = grund;
    if (s.adjustPct && !D(s.adjustPct).isZero()) grund += surcharge('adjust', `${D(s.adjustPct).isNegative() ? 'Abschlag' : 'Zuschlag'} ${pctLabel(s.adjustPct)} %`, grundForPct, s.adjustPct);
    if (s.successPct && !D(s.successPct).isZero()) {
      const v = D(s.successPct);
      if (v.greaterThan(20) || v.lessThan(-5)) hint('ERFOLG_MALUS_GRENZE', 'warnung', 'Erfolgshonorar bis 20 %, Malus bis 5 % (§ 7 Abs. 6).');
      grund += surcharge('success', `${v.isNegative() ? 'Malushonorar' : 'Erfolgshonorar'} ${pctLabel(v)} %`, grundForPct, v.toString());
    }

    // 7 Positionen des Leistungsbilds (Besondere Leistungen, Zu-/Abschläge, Pauschal-, Zeithonorar, Nebenkosten zuletzt)
    const own = input.items.filter((i) => i.serviceId === s.id);
    let serviceTotal = grund;
    for (const pass of [false, true]) {
      for (const it of own.filter((i) => (i.kind === 'additional') === pass)) {
        const bases: Record<PctBasis, number> = { base_fee: gh, lph_sum: lphAgreed, service_total: serviceTotal, net_total: serviceTotal };
        const amount = itemAmount(it, bases);
        const key = `item:${it.id}`;
        const deliveredCents = dPct(key) !== undefined ? roundToCents(new Decimal(amount).times(dPct(key)!).dividedBy(100)) : roundToCents(deliveredRatio.times(amount));
        lines.push({ key, serviceId: s.id, kind: 'item', label: it.label || ITEM_LABEL[it.kind], lp: null, base: false, agreedCents: it.optional ? 0 : amount, deliveredCents: it.optional ? 0 : deliveredCents });
        if (!it.optional) serviceTotal += amount;
      }
    }
    const agreedCents = lines.reduce((x, l) => x + l.agreedCents, 0);
    const deliveredCents = lines.reduce((x, l) => x + l.deliveredCents, 0);
    results.push({ id: s.id, profileKey: s.profileKey, label, unit: table.unit, basis: { value: basis.value, lph8: basis.lph8, rule: basis.rule, steps: basis.steps }, zone: s.zone, ratePct: rate, table: tr, baseFeeCents: gh, phases, lines, agreedCents, deliveredCents });
    allLines.push(...lines);

    if (s.profileKey === 'freianlagen' && basis.value.lessThan(7500) && input.services.some((x) => x.profileKey === 'gebaeude')) hint('FREIANLAGE_KLEIN', 'info', 'Getrennte Berechnung entfällt bei anrechenbaren Kosten unter 7.500 € (§ 37 Abs. 1).');
  }
  if (input.services.some((x) => x.profileKey === 'gebaeude') && input.services.some((x) => x.profileKey === 'innenraeume'))
    hints.push({ code: 'INNENRAUM_DOPPELT', level: 'warnung', text: 'Innenräume beim selben Auftragnehmer des Gebäudes nicht gesondert berechnen (§ 37 Abs. 2).' });
  if (input.consumer) hints.push({ code: 'VERBRAUCHERHINWEIS', level: 'warnung', text: 'Hinweis nach § 7 Abs. 2 HOAI in Textform vor Vertragsschluss erforderlich.' });

  // ansatzweite Positionen und Sonderpositionen auf die Nettosumme aller Leistungsbilder
  const servicesAgreed = allLines.reduce((x, l) => x + l.agreedCents, 0);
  const servicesDelivered = allLines.reduce((x, l) => x + l.deliveredCents, 0);
  const ratio = servicesAgreed === 0 ? new Decimal(0) : new Decimal(servicesDelivered).dividedBy(servicesAgreed);
  let running = servicesAgreed;
  for (const pass of [false, true]) {
    for (const it of input.items.filter((i) => i.serviceId === null && (i.kind === 'additional') === pass)) {
      const amount = itemAmount(it, { base_fee: running, lph_sum: running, service_total: running, net_total: running });
      const key = `item:${it.id}`;
      const deliveredCents = dPct(key) !== undefined ? roundToCents(new Decimal(amount).times(dPct(key)!).dividedBy(100)) : roundToCents(ratio.times(amount));
      allLines.push({ key, serviceId: null, kind: it.kind === 'special_total' ? 'special' : 'item', label: it.label || ITEM_LABEL[it.kind], lp: null, base: false, agreedCents: it.optional ? 0 : amount, deliveredCents: it.optional ? 0 : deliveredCents });
      if (!it.optional) running += amount;
    }
  }
  // Rundung (eigene Position)
  const net0 = allLines.reduce((x, l) => x + l.agreedCents, 0);
  let roundingCents = 0;
  if (input.rounding?.targetNetCents !== null && input.rounding?.targetNetCents !== undefined) roundingCents = input.rounding.targetNetCents - net0;
  else if (input.rounding?.stepCents && input.rounding.stepCents > 0) roundingCents = roundToCents(new Decimal(net0).dividedBy(input.rounding.stepCents).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).times(input.rounding.stepCents)) - net0;
  if (roundingCents !== 0) {
    const del0 = allLines.reduce((x, l) => x + l.deliveredCents, 0);
    allLines.push({ key: 'rounding', serviceId: null, kind: 'rounding', label: 'Rundung', lp: null, base: false, agreedCents: roundingCents, deliveredCents: net0 === 0 ? 0 : roundToCents(new Decimal(roundingCents).times(del0).dividedBy(net0)) });
  }
  const agreedNet = allLines.reduce((x, l) => x + l.agreedCents, 0);
  const deliveredNet = allLines.reduce((x, l) => x + l.deliveredCents, 0);
  const net = input.mode === 'offer' ? agreedNet : deliveredNet;
  const vat = roundToCents(new Decimal(net).times(D(input.vatRatePct)).dividedBy(100));
  return { services: results, lines: allLines, netCents: net, agreedNetCents: agreedNet, deliveredNetCents: deliveredNet, vatCents: vat, grossCents: net + vat, hints };
}

/** Honorarsatz-Stufen (Anleitung 6.3) */
export const RATE_STEPS = [
  { pct: 0, label: 'Basishonorarsatz' },
  { pct: 25, label: 'Viertelsatz' },
  { pct: 50, label: 'Mittelsatz' },
  { pct: 75, label: 'Dreiviertelsatz' },
  { pct: 100, label: 'Oberer Honorarsatz' },
] as const;

/* 5.1.2 Automatische Zuordnung auf Basis der Zeilen ------------------------------------------------------- */

export interface CoreMappedPhase {
  key: string;
  parentKey: string | null;
  code: string | null;
  name: string;
  amountCents: number;
  sort: number;
}

/**
 * Je Honorarposition eine Phase (Schlüssel = Zeilenschlüssel); mehrere Leistungsbilder → je Leistungsbild eine
 * übergeordnete Phase. „Zuschläge verteilen“: Zuschläge und Positionen eines Leistungsbilds anteilig auf seine
 * Grundphasen, ansatzweite Positionen und Rundung auf alle Grundphasen; Summe bleibt die Angebotssumme.
 */
export function mapCoreLines(result: ComputeResult, distribute: boolean): CoreMappedPhase[] {
  const base = result.lines.filter((l) => l.base);
  const amounts = new Map(result.lines.map((l) => [l.key, l.agreedCents]));
  const extras = result.lines.filter((l) => !l.base && l.agreedCents !== 0);
  if (distribute && base.length) {
    for (const e of extras) {
      const own = e.serviceId ? base.filter((b) => b.serviceId === e.serviceId) : [];
      const targets = own.length ? own : base;
      const weights = targets.map((b) => Math.max(1, b.agreedCents));
      allocate(e.agreedCents, weights).forEach((v, i) => amounts.set(targets[i]!.key, amounts.get(targets[i]!.key)! + v));
    }
  }
  const withBase = result.services.filter((s) => s.lines.some((l) => l.base));
  const grouped = withBase.length > 1;
  const out: CoreMappedPhase[] = [];
  let sort = 0;
  for (const s of result.services) {
    const parentKey = grouped && s.lines.some((l) => l.base) ? `group:${s.id}` : null;
    if (parentKey) out.push({ key: parentKey, parentKey: null, code: null, name: s.label, amountCents: 0, sort: sort++ });
    for (const l of s.lines.filter((x) => x.base)) out.push({ key: l.key, parentKey, code: l.lp ? `LP${l.lp}` : null, name: l.kind === 'phase' ? l.label.replace(/^LP \d+ /, '') : l.label, amountCents: amounts.get(l.key)!, sort: sort++ });
    if (!distribute || !s.lines.some((l) => l.base)) {
      for (const l of s.lines.filter((x) => !x.base && x.agreedCents !== 0)) out.push({ key: l.key, parentKey, code: null, name: l.label, amountCents: l.agreedCents, sort: sort++ });
    }
  }
  if (!distribute || !base.length) {
    for (const l of result.lines.filter((x) => x.serviceId === null && x.agreedCents !== 0)) out.push({ key: l.key, parentKey: null, code: null, name: l.label, amountCents: l.agreedCents, sort: sort++ });
  }
  return out;
}

/* Gespeicherte Zeilen → Eingaben (gemeinsam für API und Live-Vorschau im Browser) ------------------------ */

export interface CostSourceLike {
  id: string;
  stage: 'estimate' | 'calculation' | 'tender' | 'final';
  lines: readonly { code: string; amountCents: number; mvbCents?: number | null }[];
}
export interface FeeRowLike {
  id: string;
  kind: string;
  serviceId?: string | null;
  label?: string | null;
  profileKey?: string | null;
  basis?: string | null;
  basisMode?: string | null;
  costSourceId?: string | null;
  costOptions?: unknown;
  zone?: number | null;
  zoneMode?: string | null;
  zonePoints?: unknown;
  ratePct?: string | null;
  phases?: unknown;
  extraPhases?: unknown;
  surchargePct?: string | null;
  adjustPct?: string | null;
  repairLph8Pct?: string | null;
  repetition?: number | null;
  successPct?: string | null;
  tgaZones?: unknown;
  textForm?: boolean | null;
  fixedBaseFeeCents?: number | null;
  outsideMode?: string | null;
  calc?: string | null;
  pct?: string | null;
  pctBasis?: string | null;
  qty?: string | null;
  unitPriceCents?: number | null;
  amountCents?: number | null;
  optional?: boolean | null;
}

/** maßgebliche Kostenermittlung (§ 6): Kostenberechnung vor Kostenschätzung, danach die weiteren Stände */
export function defaultCostSource<T extends { stage: CostSourceLike['stage'] }>(sources: readonly T[]): T | null {
  for (const st of ['calculation', 'estimate', 'tender', 'final'] as const) {
    const f = sources.find((s) => s.stage === st);
    if (f) return f;
  }
  return null;
}

export function buildFeeInputs(rows: readonly FeeRowLike[], sources: readonly CostSourceLike[]): { services: ServiceInput[]; items: ItemInput[] } {
  const services: ServiceInput[] = [];
  const items: ItemInput[] = [];
  const fallback = defaultCostSource(sources);
  for (const r of rows) {
    if (r.kind === 'hoai') {
      const src = (r.costSourceId ? sources.find((s) => s.id === r.costSourceId) : null) ?? fallback;
      const opts = (r.costOptions ?? {}) as Partial<CostInput> & { mvbCents?: number };
      const kg: Record<string, number> = {};
      let mvbLines = 0;
      for (const l of src?.lines ?? []) {
        kg[l.code] = (kg[l.code] ?? 0) + l.amountCents;
        mvbLines += l.mvbCents ?? 0;
      }
      let zone = r.zone ?? 1;
      if (r.zoneMode === 'points' && ZONE_SCHEMES[r.profileKey!] && r.zonePoints) zone = zoneFromPoints(ZONE_SCHEMES[r.profileKey!]!, r.zonePoints as Record<string, number>).zone;
      services.push({
        id: r.id,
        profileKey: r.profileKey!,
        label: r.label,
        basisMode: r.basisMode === 'costs' && src ? 'costs' : 'manual',
        costs: { ...opts, kg, mvbCents: (opts.mvbCents ?? 0) + mvbLines },
        manualBasis: r.basis ?? '0',
        zone,
        ratePct: r.ratePct ?? '0',
        fixedBaseFeeCents: r.fixedBaseFeeCents ?? null,
        outside: (r.outsideMode as OutsideMode | null) ?? 'rift',
        phases: (r.phases as PhaseAgreement[] | null) ?? null,
        extraPhases: (r.extraPhases as ServiceInput['extraPhases'] | null) ?? [],
        umbauPct: r.surchargePct ?? null,
        adjustPct: r.adjustPct ?? null,
        repairLph8Pct: r.repairLph8Pct ?? null,
        repetition: r.repetition ?? 0,
        successPct: r.successPct ?? null,
        tgaZones: (r.tgaZones as ServiceInput['tgaZones']) ?? null,
        textForm: !!r.textForm,
        costStage: r.basisMode === 'costs' ? (src?.stage ?? null) : null,
      });
    } else {
      items.push({
        id: r.id,
        serviceId: r.serviceId ?? null,
        kind: r.kind as ItemKind,
        label: r.label ?? '',
        calc: (r.calc as ItemCalc | null) ?? 'flat',
        pct: r.pct ?? null,
        pctBasis: (r.pctBasis as PctBasis | null) ?? null,
        qty: r.qty ?? null,
        unitPriceCents: r.unitPriceCents ?? null,
        amountCents: r.amountCents ?? null,
        optional: !!r.optional,
      });
    }
  }
  return { services, items };
}
