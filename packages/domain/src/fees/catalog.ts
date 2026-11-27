/**
 * Honorar-Kataloge je Mandant (2.4, Spec-Update 25.11.2026, Stufe 2b): Bürotafeln (HOAI- und RifT-Tafeln je Mandant
 * änderbar, jederzeit auf den Ursprung zurücksetzbar), eigene Teilleistungsbewertung, weitere Regelwerke (AHO, BDVI, VSB,
 * AKBW) mit Leistungsbildern, Phasen und Tafeln, die das Büro pflegt. Die HOAI-2021-Grundlagen bleiben im Code; ein
 * Katalog enthält nur Abweichungen und eigene Leistungsbilder. Beauftragte Ansätze halten einen Auszug fest (Snapshot).
 */
import { RIFT_TABLES } from './data/rift';
import { TEILLEISTUNGEN } from './data/teilleistungen';
import { profileByKey, tableByKey } from './fees';
import type { FeeBasisUnit, FeeTable, ServiceProfile } from './hoai2021-data';

export type TableRows = readonly (readonly number[])[];
export type TlRows = readonly (readonly [string, string, number])[];

/** Leistungsbild eines weiteren Regelwerks (vom Büro gepflegt) */
export interface CustomProfile {
  key: string;
  ruleSet: string;
  section: string;
  name: string;
  unit: FeeBasisUnit;
  /** Bezeichnung der Bezugsgröße, z. B. „Verkehrswert (€)“ */
  unitLabel: string | null;
  zones: number;
  /** anrechenbare Kostengruppen bei Bezugswert aus der Kostenermittlung (null = KG 300 + 400) */
  costKgs: readonly string[] | null;
  phases: readonly { lp: number; name: string; pct: number }[];
  /** Tafel wie HOAI: [Bezugswert, Zone I von, Zone I bis, …] in Euro; leer = noch nicht gepflegt */
  rows: TableRows;
  /** Gerüst aus dem Wissen des Programms, vom Büro noch nicht geprüft */
  unchecked: boolean;
}

export interface FeeCatalog {
  /** Bürotafel statt HOAI-Tafel (Schlüssel = Tafelschlüssel, z. B. `gebaeude`) */
  tables?: Readonly<Record<string, TableRows>>;
  /** eigene erweiterte Tafel (RifT) je Leistungsbild */
  rift?: Readonly<Record<string, TableRows>>;
  /** eigene Teilleistungsbewertung je Leistungsbild → LPH */
  teilleistungen?: Readonly<Record<string, Readonly<Record<string, TlRows>>>>;
  profiles?: readonly CustomProfile[];
}

export interface ResolvedProfile {
  profile: ServiceProfile;
  table: FeeTable;
  custom: CustomProfile | null;
  /** Herkunft der Tafel: HOAI 2021, Bürotafel (abweichend) oder Tafel eines weiteren Regelwerks */
  tableSource: 'hoai' | 'office' | 'ruleset';
  rift: TableRows | null;
  teilleistungen: Readonly<Record<string, TlRows>> | null;
  teilleistungenChanged: boolean;
}

/** Leistungsbild mit Tafel, RifT und Teilleistungen nach Katalog (Bürowerte vor HOAI) */
export function resolveProfile(key: string, catalog?: FeeCatalog | null): ResolvedProfile | null {
  const custom = catalog?.profiles?.find((p) => p.key === key) ?? null;
  if (custom) {
    return {
      profile: { key: custom.key, section: custom.section, name: custom.name, group: 'Beratungsleistungen', table: custom.key, phases: custom.phases },
      table: { key: custom.key, section: custom.section, name: custom.name, unit: custom.unit, zones: custom.zones, rows: custom.rows },
      custom,
      tableSource: 'ruleset',
      rift: catalog?.rift?.[key] ?? null,
      teilleistungen: catalog?.teilleistungen?.[key] ?? null,
      teilleistungenChanged: false,
    };
  }
  const profile = profileByKey(key);
  if (!profile) return null;
  const base = tableByKey(profile.table)!;
  const own = catalog?.tables?.[profile.table];
  const tl = catalog?.teilleistungen?.[key];
  return {
    profile,
    table: own ? { ...base, rows: own } : base,
    custom: null,
    tableSource: own ? 'office' : 'hoai',
    rift: catalog?.rift?.[key] ?? RIFT_TABLES[key] ?? null,
    teilleistungen: tl ?? TEILLEISTUNGEN[key] ?? null,
    teilleistungenChanged: !!tl,
  };
}

/** Snapshot (beauftragter Ansatz) über den aktuellen Katalog legen */
export function mergeCatalog(base: FeeCatalog | null | undefined, over: FeeCatalog | null | undefined): FeeCatalog {
  const profiles = [...(over?.profiles ?? [])];
  for (const p of base?.profiles ?? []) if (!profiles.some((x) => x.key === p.key)) profiles.push(p);
  return {
    tables: { ...(base?.tables ?? {}), ...(over?.tables ?? {}) },
    rift: { ...(base?.rift ?? {}), ...(over?.rift ?? {}) },
    teilleistungen: { ...(base?.teilleistungen ?? {}), ...(over?.teilleistungen ?? {}) },
    profiles,
  };
}

/** Auszug der wirksamen Werte für die verwendeten Leistungsbilder (beim Beauftragen festgehalten, „Auftrag fest“) */
export function catalogSnapshot(profileKeys: readonly string[], catalog?: FeeCatalog | null): FeeCatalog {
  const out: { tables: Record<string, TableRows>; rift: Record<string, TableRows>; teilleistungen: Record<string, Readonly<Record<string, TlRows>>>; profiles: CustomProfile[] } = { tables: {}, rift: {}, teilleistungen: {}, profiles: [] };
  for (const key of new Set(profileKeys)) {
    const r = resolveProfile(key, catalog);
    if (!r) continue;
    if (r.custom) out.profiles.push(r.custom);
    else out.tables[r.profile.table] = r.table.rows;
    if (r.rift) out.rift[key] = r.rift;
    if (r.teilleistungen) out.teilleistungen[key] = r.teilleistungen;
  }
  return out;
}

/** Prüfung einer Tafel: Spaltenzahl, aufsteigende Bezugswerte, von ≤ bis, nicht negativ */
export function tableRowErrors(rows: TableRows, zones: number): string[] {
  const errors: string[] = [];
  const cols = 1 + zones * 2;
  rows.forEach((r, i) => {
    if (r.length !== cols) errors.push(`Zeile ${i + 1}: ${cols} Werte erwartet (Bezugswert und je Zone von/bis).`);
    if (r.some((v) => !Number.isFinite(v) || v < 0)) errors.push(`Zeile ${i + 1}: nur Zahlen ≥ 0.`);
    if (i > 0 && !(r[0]! > rows[i - 1]![0]!)) errors.push(`Zeile ${i + 1}: Bezugswert muss größer sein als in der Zeile davor.`);
    for (let z = 0; z < zones; z++) if (r[1 + z * 2]! > r[2 + z * 2]!) errors.push(`Zeile ${i + 1}, Zone ${z + 1}: „von“ größer als „bis“.`);
  });
  return errors;
}

/** Prüfung einer Teilleistungsbewertung: eindeutige Kürzel, Prozente ≥ 0; Summe je LPH als Hinweis */
export function teilleistungErrors(lps: Readonly<Record<string, TlRows>>): string[] {
  const errors: string[] = [];
  for (const [lp, rows] of Object.entries(lps)) {
    const seen = new Set<string>();
    for (const [k, text, pct] of rows) {
      if (!k || seen.has(k)) errors.push(`LPH ${lp}: Kürzel „${k}“ fehlt oder doppelt.`);
      seen.add(k);
      if (!text.trim()) errors.push(`LPH ${lp} ${k}): Text fehlt.`);
      if (!(pct >= 0)) errors.push(`LPH ${lp} ${k}): Prozent ungültig.`);
    }
  }
  return errors;
}

/* Gerüst weiterer Regelwerke (Antwort 25.11.2026: „Gerüst mit ‚bitte prüfen‘“) ----------------------------- */

const OBJ9 = ['Grundlagenermittlung', 'Vorplanung', 'Entwurfsplanung', 'Genehmigungsplanung', 'Ausführungsplanung', 'Vorbereitung der Vergabe', 'Mitwirkung bei der Vergabe', 'Objektüberwachung', 'Objektbetreuung'];
const ph = (names: readonly string[]) => names.map((name, i) => ({ lp: i + 1, name, pct: 0 }));

export interface RuleSetScaffold {
  key: string;
  name: string;
  note: string;
  /** Regelwerk entspricht einem HOAI-Leistungsbild (AHO Heft 3, Heft 23) */
  hoaiProfile: string | null;
  profiles: readonly Omit<CustomProfile, 'ruleSet' | 'rows' | 'unchecked'>[];
}

/**
 * Struktur der weiteren Regelwerke: nur Namen, Bezugsgröße und Phasenbezeichnungen (ungeprüft). Tafeln, Prozentsätze und
 * anrechenbare Kostengruppen pflegt das Büro aus den Heften – das Programm erfindet keine Werte.
 */
export const RULE_SET_SCAFFOLD: readonly RuleSetScaffold[] = [
  { key: 'aho3', name: 'AHO Heft 3 – Tragwerksplanung', note: 'Entspricht der HOAI 2021 (Fachplanung Tragwerksplanung, §§ 49 ff.).', hoaiProfile: 'tragwerk', profiles: [] },
  {
    key: 'aho9',
    name: 'AHO Heft 9 – Projektmanagementleistungen',
    note: 'Projektsteuerung nach Projektstufen; Tafel, Prozentsätze und Kostengruppen aus dem Heft.',
    hoaiProfile: null,
    profiles: [{ key: 'aho9_projektsteuerung', section: 'AHO Heft 9', name: 'Projektsteuerung', unit: 'eur', unitLabel: 'Projektkosten (€)', zones: 5, costKgs: null, phases: ph(['Projektvorbereitung', 'Planung', 'Ausführungsvorbereitung', 'Ausführung', 'Projektabschluss']) }],
  },
  {
    key: 'aho11',
    name: 'AHO Heft 11 – Leistungen Building Information Modeling',
    note: 'BIM-Leistungen; Gliederung und Werte aus dem Heft.',
    hoaiProfile: null,
    profiles: [{ key: 'aho11_bim', section: 'AHO Heft 11', name: 'BIM-Management', unit: 'eur', unitLabel: null, zones: 3, costKgs: null, phases: ph(OBJ9) }],
  },
  {
    key: 'aho15',
    name: 'AHO Heft 15 – Koordination nach Baustellenverordnung',
    note: 'Sicherheits- und Gesundheitsschutzkoordination; Werte aus dem Heft.',
    hoaiProfile: null,
    profiles: [{ key: 'aho15_sige', section: 'AHO Heft 15', name: 'SiGe-Koordination', unit: 'eur', unitLabel: null, zones: 3, costKgs: null, phases: ph(['Planung der Ausführung des Bauvorhabens', 'Ausführung des Bauvorhabens']) }],
  },
  {
    key: 'aho17',
    name: 'AHO Heft 17 – Leistungen für Brandschutz',
    note: 'Brandschutzplanung; Werte aus dem Heft.',
    hoaiProfile: null,
    profiles: [{ key: 'aho17_brandschutz', section: 'AHO Heft 17', name: 'Brandschutz', unit: 'eur', unitLabel: null, zones: 3, costKgs: null, phases: ph(OBJ9) }],
  },
  { key: 'aho23', name: 'AHO Heft 23 – Wärmeschutz und Energiebilanzierung', note: 'Entspricht der HOAI 2021 (Anlage 1 Nr. 1.2 Bauphysik – Wärmeschutz und Energiebilanzierung).', hoaiProfile: 'waermeschutz', profiles: [] },
  {
    key: 'aho40',
    name: 'AHO Heft 40 – Barrierefreiheit',
    note: 'Leistungen für barrierefreies Planen und Bauen; Werte aus dem Heft.',
    hoaiProfile: null,
    profiles: [{ key: 'aho40_barrierefreiheit', section: 'AHO Heft 40', name: 'Barrierefreies Planen und Bauen', unit: 'eur', unitLabel: null, zones: 3, costKgs: null, phases: ph(OBJ9) }],
  },
  {
    key: 'bdvi',
    name: 'BDVI – Honorierungsempfehlung Immobilienwertermittlung',
    note: 'Verkehrswertgutachten nach dem Verkehrswert; Tafel aus der Empfehlung.',
    hoaiProfile: null,
    profiles: [{ key: 'bdvi_wertermittlung', section: 'BDVI', name: 'Verkehrswertgutachten', unit: 'eur', unitLabel: 'Verkehrswert (€)', zones: 2, costKgs: null, phases: ph(['Gutachten']) }],
  },
  {
    key: 'vsb',
    name: 'VSB – Honorarempfehlung Kanal- und Schachtsanierung',
    note: 'Sanierungsplanung; Tafel und Prozentsätze aus der Empfehlung.',
    hoaiProfile: null,
    profiles: [{ key: 'vsb_kanalsanierung', section: 'VSB', name: 'Kanal- und Schachtsanierung', unit: 'eur', unitLabel: null, zones: 3, costKgs: null, phases: ph(OBJ9) }],
  },
  {
    key: 'akbw',
    name: 'AKBW – Honorarempfehlung städtebaulicher Entwurf',
    note: 'Städtebaulicher Entwurf nach Fläche (vgl. HOAI Anlage 9); Tafel und Prozentsätze aus der Empfehlung.',
    hoaiProfile: null,
    profiles: [{ key: 'akbw_staedtebau', section: 'AKBW', name: 'Städtebaulicher Entwurf', unit: 'ha', unitLabel: null, zones: 3, costKgs: null, phases: ph(['Grundlagenermittlung', 'Vorentwurf', 'Entwurf']) }],
  },
];

/* Nebenkosten-Katalog (§ 14, Anleitung 6.7) – mitgelieferte Textvorlagen ------------------------------------ */

export const NEBENKOSTEN_TEXTS: readonly (readonly [string, string])[] = [
  ['nk:pauschal', 'Nebenkosten pauschal (in Textform vereinbart, % des Honorars)'],
  ['nk:versand', 'Versand- und Datenübertragungskosten'],
  ['nk:vervielfaeltigung', 'Kosten für Vervielfältigungen von Zeichnungen und schriftlichen Unterlagen'],
  ['nk:baustellenbuero', 'Kosten für ein Baustellenbüro einschließlich Einrichtung, Beleuchtung und Beheizung'],
  ['nk:fahrten', 'Fahrtkosten für Reisen über 15 km Umkreis vom Geschäftssitz (steuerliche Pauschalen)'],
  ['nk:trennung', 'Trennungsentschädigungen und Kosten für Familienheimfahrten'],
  ['nk:reise', 'Entschädigungen für den sonstigen Aufwand bei längeren Reisen'],
  ['nk:fremd', 'Entgelte für nicht dem Auftragnehmer obliegende Leistungen, die von ihm im Einvernehmen mit dem Auftraggeber Dritten übertragen worden sind'],
];
