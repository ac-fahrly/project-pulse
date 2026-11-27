/**
 * Feiertage (2.4): Regeln je Land und Region mit Gültigkeitszeitraum, zentral gepflegt für alle Mandanten.
 * Zum Start Deutschland (Bundesländer) und Polen. Teilweise geltende Feiertage zählen dort, wo sie überwiegend
 * gelten (Mehrheitsregel, Entscheidung Phase 2): Mariä Himmelfahrt in BY und SL, Fronleichnam nicht in SN/TH.
 * Abweichungen laufen über die Feiertagsregel je Mitarbeiter (2.1.2).
 * Halbe Tage am 24. und 31.12. sind je Mandant einstellbar.
 */
import { addDays, isoDate, type IsoDate } from '../versioning/dates';

export type HolidayRule =
  | { kind: 'fixed'; month: number; day: number }
  | { kind: 'easter'; offset: number }
  /** Buß- und Bettag: Mittwoch vor dem 23. November */
  | { kind: 'wednesday_before_nov_23' };

export interface HolidayDefinition {
  key: string;
  name: string;
  country: 'DE' | 'PL';
  /** null = landesweit, sonst Liste der Regionen */
  regions: readonly string[] | null;
  rule: HolidayRule;
  validFromYear?: number;
  validToYear?: number;
}

export const HOLIDAY_COUNTRIES = [
  { code: 'DE', name: 'Deutschland' },
  { code: 'PL', name: 'Polen' },
] as const;

export const HOLIDAY_REGIONS: Record<string, readonly { code: string; name: string }[]> = {
  DE: [
    { code: 'BW', name: 'Baden-Württemberg' },
    { code: 'BY', name: 'Bayern' },
    { code: 'BE', name: 'Berlin' },
    { code: 'BB', name: 'Brandenburg' },
    { code: 'HB', name: 'Bremen' },
    { code: 'HH', name: 'Hamburg' },
    { code: 'HE', name: 'Hessen' },
    { code: 'MV', name: 'Mecklenburg-Vorpommern' },
    { code: 'NI', name: 'Niedersachsen' },
    { code: 'NW', name: 'Nordrhein-Westfalen' },
    { code: 'RP', name: 'Rheinland-Pfalz' },
    { code: 'SL', name: 'Saarland' },
    { code: 'SN', name: 'Sachsen' },
    { code: 'ST', name: 'Sachsen-Anhalt' },
    { code: 'SH', name: 'Schleswig-Holstein' },
    { code: 'TH', name: 'Thüringen' },
  ],
  PL: [],
};

const fixed = (month: number, day: number): HolidayRule => ({ kind: 'fixed', month, day });
const easter = (offset: number): HolidayRule => ({ kind: 'easter', offset });

export const HOLIDAY_DEFINITIONS: readonly HolidayDefinition[] = [
  // Deutschland, bundesweit
  { key: 'de_neujahr', name: 'Neujahr', country: 'DE', regions: null, rule: fixed(1, 1) },
  { key: 'de_karfreitag', name: 'Karfreitag', country: 'DE', regions: null, rule: easter(-2) },
  { key: 'de_ostermontag', name: 'Ostermontag', country: 'DE', regions: null, rule: easter(1) },
  { key: 'de_tag_der_arbeit', name: 'Tag der Arbeit', country: 'DE', regions: null, rule: fixed(5, 1) },
  { key: 'de_himmelfahrt', name: 'Christi Himmelfahrt', country: 'DE', regions: null, rule: easter(39) },
  { key: 'de_pfingstmontag', name: 'Pfingstmontag', country: 'DE', regions: null, rule: easter(50) },
  { key: 'de_einheit', name: 'Tag der Deutschen Einheit', country: 'DE', regions: null, rule: fixed(10, 3) },
  { key: 'de_weihnachten1', name: '1. Weihnachtstag', country: 'DE', regions: null, rule: fixed(12, 25) },
  { key: 'de_weihnachten2', name: '2. Weihnachtstag', country: 'DE', regions: null, rule: fixed(12, 26) },
  // Deutschland, regional
  { key: 'de_drei_koenige', name: 'Heilige Drei Könige', country: 'DE', regions: ['BW', 'BY', 'ST'], rule: fixed(1, 6) },
  { key: 'de_frauentag_be', name: 'Internationaler Frauentag', country: 'DE', regions: ['BE'], rule: fixed(3, 8), validFromYear: 2019 },
  { key: 'de_frauentag_mv', name: 'Internationaler Frauentag', country: 'DE', regions: ['MV'], rule: fixed(3, 8), validFromYear: 2023 },
  { key: 'de_ostersonntag', name: 'Ostersonntag', country: 'DE', regions: ['BB'], rule: easter(0) },
  { key: 'de_pfingstsonntag', name: 'Pfingstsonntag', country: 'DE', regions: ['BB'], rule: easter(49) },
  { key: 'de_fronleichnam', name: 'Fronleichnam', country: 'DE', regions: ['BW', 'BY', 'HE', 'NW', 'RP', 'SL'], rule: easter(60) },
  { key: 'de_befreiung_2020', name: 'Tag der Befreiung', country: 'DE', regions: ['BE'], rule: fixed(5, 8), validFromYear: 2020, validToYear: 2020 },
  { key: 'de_befreiung_2025', name: 'Tag der Befreiung', country: 'DE', regions: ['BE'], rule: fixed(5, 8), validFromYear: 2025, validToYear: 2025 },
  { key: 'de_mariae_himmelfahrt', name: 'Mariä Himmelfahrt', country: 'DE', regions: ['BY', 'SL'], rule: fixed(8, 15) },
  { key: 'de_weltkindertag', name: 'Weltkindertag', country: 'DE', regions: ['TH'], rule: fixed(9, 20), validFromYear: 2019 },
  { key: 'de_reformation_ost', name: 'Reformationstag', country: 'DE', regions: ['BB', 'MV', 'SN', 'ST', 'TH'], rule: fixed(10, 31) },
  { key: 'de_reformation_nord', name: 'Reformationstag', country: 'DE', regions: ['HB', 'HH', 'NI', 'SH'], rule: fixed(10, 31), validFromYear: 2018 },
  {
    key: 'de_reformation_2017',
    name: 'Reformationstag (500 Jahre)',
    country: 'DE',
    regions: ['BW', 'BY', 'BE', 'HB', 'HH', 'HE', 'NI', 'NW', 'RP', 'SL', 'SH'],
    rule: fixed(10, 31),
    validFromYear: 2017,
    validToYear: 2017,
  },
  { key: 'de_allerheiligen', name: 'Allerheiligen', country: 'DE', regions: ['BW', 'BY', 'NW', 'RP', 'SL'], rule: fixed(11, 1) },
  { key: 'de_buss_und_bettag', name: 'Buß- und Bettag', country: 'DE', regions: ['SN'], rule: { kind: 'wednesday_before_nov_23' } },
  // Polen (landesweit)
  { key: 'pl_nowy_rok', name: 'Nowy Rok (Neujahr)', country: 'PL', regions: null, rule: fixed(1, 1) },
  { key: 'pl_trzech_kroli', name: 'Trzech Króli (Heilige Drei Könige)', country: 'PL', regions: null, rule: fixed(1, 6), validFromYear: 2011 },
  { key: 'pl_wielkanoc', name: 'Wielkanoc (Ostersonntag)', country: 'PL', regions: null, rule: easter(0) },
  { key: 'pl_poniedzialek_wielkanocny', name: 'Poniedziałek Wielkanocny (Ostermontag)', country: 'PL', regions: null, rule: easter(1) },
  { key: 'pl_swieto_pracy', name: 'Święto Pracy (Tag der Arbeit)', country: 'PL', regions: null, rule: fixed(5, 1) },
  { key: 'pl_konstytucja', name: 'Święto Konstytucji 3 Maja', country: 'PL', regions: null, rule: fixed(5, 3) },
  { key: 'pl_zielone_swiatki', name: 'Zielone Świątki (Pfingstsonntag)', country: 'PL', regions: null, rule: easter(49) },
  { key: 'pl_boze_cialo', name: 'Boże Ciało (Fronleichnam)', country: 'PL', regions: null, rule: easter(60) },
  { key: 'pl_wniebowziecie', name: 'Wniebowzięcie NMP (Mariä Himmelfahrt)', country: 'PL', regions: null, rule: fixed(8, 15) },
  { key: 'pl_wszystkich_swietych', name: 'Wszystkich Świętych (Allerheiligen)', country: 'PL', regions: null, rule: fixed(11, 1) },
  { key: 'pl_niepodleglosc', name: 'Narodowe Święto Niepodległości', country: 'PL', regions: null, rule: fixed(11, 11) },
  { key: 'pl_wigilia', name: 'Wigilia (Heiligabend)', country: 'PL', regions: null, rule: fixed(12, 24), validFromYear: 2025 },
  { key: 'pl_boze_narodzenie1', name: 'Boże Narodzenie (1. Weihnachtstag)', country: 'PL', regions: null, rule: fixed(12, 25) },
  { key: 'pl_boze_narodzenie2', name: 'Drugi dzień Bożego Narodzenia (2. Weihnachtstag)', country: 'PL', regions: null, rule: fixed(12, 26) },
];

/** Ostersonntag nach dem gregorianischen Kalender (Algorithmus von Meeus/Jones/Butcher). */
export function easterSunday(year: number): IsoDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return ymd(year, month, day);
}

function ymd(year: number, month: number, day: number): IsoDate {
  return isoDate(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
}

/** Wochentag 0 = Sonntag … 6 = Samstag */
export function weekday(date: IsoDate): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

function resolveRule(rule: HolidayRule, year: number): IsoDate {
  switch (rule.kind) {
    case 'fixed':
      return ymd(year, rule.month, rule.day);
    case 'easter':
      return addDays(easterSunday(year), rule.offset);
    case 'wednesday_before_nov_23': {
      const nov23 = ymd(year, 11, 23);
      const back = ((weekday(nov23) - 3 + 7) % 7) || 7;
      return addDays(nov23, -back);
    }
  }
}

export interface HolidayOptions {
  /** halber Tag am 24.12. (Mandant, 2.4) */
  halfDayDec24?: boolean;
  /** halber Tag am 31.12. (Mandant, 2.4) */
  halfDayDec31?: boolean;
}

export interface Holiday {
  date: IsoDate;
  name: string;
  /** 1 = ganzer Tag, 0.5 = halber Tag */
  fraction: 1 | 0.5;
}

/** Alle Feiertage eines Jahres für Land und Region, nach Datum sortiert. */
export function holidaysFor(country: string, region: string | null, year: number, options: HolidayOptions = {}): Holiday[] {
  const result = new Map<IsoDate, Holiday>();
  for (const def of HOLIDAY_DEFINITIONS) {
    if (def.country !== country) continue;
    if (def.validFromYear !== undefined && year < def.validFromYear) continue;
    if (def.validToYear !== undefined && year > def.validToYear) continue;
    if (def.regions !== null && (region === null || !def.regions.includes(region))) continue;
    const date = resolveRule(def.rule, year);
    if (!result.has(date)) result.set(date, { date, name: def.name, fraction: 1 });
  }
  const half = (month: number, day: number, name: string) => {
    const date = ymd(year, month, day);
    if (!result.has(date)) result.set(date, { date, name, fraction: 0.5 });
  };
  if (options.halfDayDec24) half(12, 24, 'Heiligabend (halber Tag)');
  if (options.halfDayDec31) half(12, 31, 'Silvester (halber Tag)');
  return [...result.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

export function isValidHolidayRegion(country: string, region: string | null): boolean {
  const regions = HOLIDAY_REGIONS[country];
  if (!regions) return false;
  if (region === null) return true;
  return regions.some((r) => r.code === region);
}

/**
 * Welche Feiertagsregel gilt? (1.2, 2.1.1, 2.1.2) – Mitarbeiter-Abweichung vor Organisationseinheit
 * (von unten nach oben) vor Mandant.
 */
export function resolveHolidayRegion(
  chain: readonly { country: string | null; region: string | null }[],
): { country: string; region: string | null } {
  for (const level of chain) {
    if (level.country) return { country: level.country, region: level.region };
  }
  return { country: 'DE', region: null };
}
