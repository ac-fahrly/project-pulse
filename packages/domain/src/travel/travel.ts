/**
 * 6.4 Reise- und Nebenkosten (Phase 8 / Punkt 5a): Verpflegungspauschalen aus Abreise, Rückkehr und Zielland mit Kürzung
 * für gestellte Mahlzeiten, Beträge je Position (brutto = Erstattung, netto = Kosten), Kostenart je Art, Ablauf.
 * Reine Funktionen; Uhrzeiten werden als lokale Zeit „YYYY-MM-DDTHH:MM“ (Europe/Berlin) übergeben.
 */
import { Decimal, roundToCents } from '../money/money';
import type { IsoDate } from '../versioning/dates';

export const TRAVEL_ITEM_KINDS = ['km', 'ticket', 'hotel', 'per_diem', 'flat', 'quantity'] as const;
export type TravelItemKind = (typeof TRAVEL_ITEM_KINDS)[number];
export const TRAVEL_ITEM_KIND_LABELS: Record<TravelItemKind, string> = {
  km: 'Kilometer',
  ticket: 'Ticket',
  hotel: 'Übernachtung',
  per_diem: 'Verpflegungspauschale',
  flat: 'pauschal',
  quantity: 'mengenbezogen',
};

export const TRAVEL_STATUSES = ['draft', 'submitted', 'approved', 'reimbursed'] as const;
export type TravelStatus = (typeof TRAVEL_STATUSES)[number];
export const TRAVEL_STATUS_LABELS: Record<TravelStatus, string> = { draft: 'Entwurf', submitted: 'eingereicht', approved: 'freigegeben', reimbursed: 'erstattet' };

/** Vorgabe Kilometersatz (6.4) */
export const DEFAULT_KM_RATE_CENTS = 30;

export interface TravelRateRow {
  country: string;
  validFrom: IsoDate;
  fullDayCents: number;
  partialDayCents: number;
  overnightCents: number;
}

/**
 * Inlandssätze (§ 9 Abs. 4a EStG, Stand 2020; mitgeliefert, „bitte prüfen“): 28 € bei 24 Stunden Abwesenheit, 14 € für
 * An-/Abreisetag und eintägige Abwesenheit über 8 Stunden; Übernachtungspauschale 20 €.
 */
export const DOMESTIC_TRAVEL_RATE: TravelRateRow = { country: 'DE', validFrom: '2020-01-01' as IsoDate, fullDayCents: 2800, partialDayCents: 1400, overnightCents: 2000 };

/** Kürzung je gestellter Mahlzeit in % der Tagespauschale für 24 Stunden (Frühstück 20 %, Mittag- und Abendessen je 40 %). */
export const MEAL_DEDUCTION_PCT = { breakfast: 20, lunch: 40, dinner: 40 } as const;

/** Pauschalen des Landes zum Datum (letzte gültige Zeile). */
export function travelRateAt(rates: readonly TravelRateRow[], country: string, date: IsoDate): TravelRateRow | null {
  return rates.filter((r) => r.country === country && r.validFrom <= date).sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0] ?? null;
}

export interface PerDiemDay {
  date: IsoDate;
  /** full = 24 Stunden, partial = An-/Abreisetag bzw. eintägig über 8 Stunden */
  kind: 'full' | 'partial';
  baseCents: number;
}

const dateOf = (local: string) => local.slice(0, 10) as IsoDate;
const minutesOf = (local: string) => Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
const addDay = (d: IsoDate, n = 1): IsoDate => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10) as IsoDate;
};

/**
 * Tage mit Verpflegungspauschale einer Reise. Eintägig: nur bei mehr als 8 Stunden Abwesenheit. Mehrtägig (mit
 * Übernachtung): An- und Abreisetag Teilpauschale, Tage dazwischen volle Pauschale. Satz des Ziellandes für alle Tage
 * (Ort, der vor 24 Uhr zuletzt erreicht wird bzw. letzter Tätigkeitsort). Fehlt der Satz des Landes, gilt das Inland nicht
 * stillschweigend: `missingRate` wird gemeldet und der Tag mit 0 angesetzt.
 */
export function perDiemDays(trip: { departure: string; return: string; country: string }, rates: readonly TravelRateRow[]): { days: PerDiemDay[]; missingRate: boolean } {
  const from = dateOf(trip.departure);
  const to = dateOf(trip.return);
  const days: PerDiemDay[] = [];
  let missingRate = false;
  const base = (d: IsoDate, kind: PerDiemDay['kind']) => {
    const r = travelRateAt(rates, trip.country, d);
    if (!r) missingRate = true;
    return r ? (kind === 'full' ? r.fullDayCents : r.partialDayCents) : 0;
  };
  if (from === to) {
    if (minutesOf(trip.return) - minutesOf(trip.departure) > 8 * 60) days.push({ date: from, kind: 'partial', baseCents: base(from, 'partial') });
    return { days, missingRate };
  }
  for (let d = from; d <= to; d = addDay(d)) {
    const kind = d === from || d === to ? 'partial' : 'full';
    days.push({ date: d, kind, baseCents: base(d, kind) });
  }
  return { days, missingRate };
}

/** Pauschale eines Tages nach Kürzung für gestellte Mahlzeiten (Kürzung vom Satz für 24 Stunden, nie unter 0). */
export function perDiemAmount(day: { date: IsoDate; baseCents: number }, meals: { breakfast: boolean; lunch: boolean; dinner: boolean }, rates: readonly TravelRateRow[], country: string): number {
  const full = travelRateAt(rates, country, day.date)?.fullDayCents ?? 0;
  const pct = (meals.breakfast ? MEAL_DEDUCTION_PCT.breakfast : 0) + (meals.lunch ? MEAL_DEDUCTION_PCT.lunch : 0) + (meals.dinner ? MEAL_DEDUCTION_PCT.dinner : 0);
  const deduction = roundToCents(new Decimal(full).times(pct).dividedBy(100));
  return Math.max(0, day.baseCents - deduction);
}

export interface TravelItemInput {
  kind: TravelItemKind;
  date: IsoDate;
  km?: number | null;
  kmStart?: number | null;
  kmEnd?: number | null;
  quantity?: string | number | null;
  unitPriceCents?: number | null;
  /** Beleg- bzw. Pauschalbetrag brutto (Ticket, Übernachtung mit Beleg, pauschal, Verpflegung nach Berechnung) */
  amountCents?: number | null;
  vatRatePct?: string | number | null;
  overnightFlat?: boolean;
}

/** Gefahrene Kilometer: aus dem Kilometerstand, sonst die Eingabe. */
export function kmOf(i: Pick<TravelItemInput, 'km' | 'kmStart' | 'kmEnd'>): number | null {
  if (i.kmStart !== null && i.kmStart !== undefined && i.kmEnd !== null && i.kmEnd !== undefined) return i.kmEnd - i.kmStart;
  return i.km ?? null;
}

/** Fehler einer Position (leer = in Ordnung). */
export function travelItemErrors(i: TravelItemInput, ctx: { vehicleKind?: 'private' | 'company' | null } = {}): string[] {
  const out: string[] = [];
  if (i.kind === 'km') {
    if (!ctx.vehicleKind) out.push('Bitte ein Fahrzeug wählen.');
    const km = kmOf(i);
    if (i.kmStart !== null && i.kmStart !== undefined && i.kmEnd !== null && i.kmEnd !== undefined && i.kmEnd < i.kmStart) out.push('Kilometerstand am Ende liegt unter dem am Anfang.');
    else if (km === null || km < 0) out.push('Bitte Kilometer oder Kilometerstand angeben.');
  }
  if (i.kind === 'quantity' && (i.quantity === null || i.quantity === undefined || Number(i.quantity) <= 0 || i.unitPriceCents === null || i.unitPriceCents === undefined)) out.push('Bitte Menge und Einzelpreis angeben.');
  if ((i.kind === 'ticket' || i.kind === 'flat' || (i.kind === 'hotel' && !i.overnightFlat)) && (i.amountCents === null || i.amountCents === undefined || i.amountCents < 0)) out.push('Bitte den Betrag angeben.');
  return out;
}

export interface TravelItemAmounts {
  /** Betrag brutto */
  grossCents: number;
  /** Kosten netto (Hauptbuch) */
  netCents: number;
  /** Erstattung an den Mitarbeiter (Firmenwagen: 0) */
  reimburseCents: number;
}

/**
 * Beträge einer Position. Kilometer: km × Satz des Fahrzeugs (ohne USt); Firmenwagen ohne Erstattung. Mengenbezogen:
 * Menge × Einzelpreis. Übernachtung als Pauschale: Übernachtungspauschale des Landes. Verpflegung: berechneter Betrag.
 */
export function travelItemAmounts(i: TravelItemInput, ctx: { vehicleKind?: 'private' | 'company' | null; kmRateCents?: number; overnightCents?: number } = {}): TravelItemAmounts {
  let gross: number;
  let vat = new Decimal(i.vatRatePct ?? 0);
  if (i.kind === 'km') {
    gross = roundToCents(new Decimal(Math.max(0, kmOf(i) ?? 0)).times(ctx.kmRateCents ?? DEFAULT_KM_RATE_CENTS));
    vat = new Decimal(0);
  } else if (i.kind === 'quantity') gross = roundToCents(new Decimal(i.quantity ?? 0).times(i.unitPriceCents ?? 0));
  else if (i.kind === 'hotel' && i.overnightFlat) {
    gross = ctx.overnightCents ?? 0;
    vat = new Decimal(0);
  } else if (i.kind === 'per_diem') {
    gross = i.amountCents ?? 0;
    vat = new Decimal(0);
  } else gross = i.amountCents ?? 0;
  const net = vat.isZero() ? gross : roundToCents(new Decimal(gross).times(100).dividedBy(vat.plus(100)));
  return { grossCents: gross, netCents: net, reimburseCents: i.kind === 'km' && ctx.vehicleKind === 'company' ? 0 : gross };
}

/** Schlüssel der Kostenart-Zuordnung: Firmenwagen-Kilometer getrennt (Fahrzeugkosten 2300). */
export type TravelCostKey = TravelItemKind | 'km_company';
export const TRAVEL_COST_KEYS: readonly TravelCostKey[] = ['km', 'km_company', 'ticket', 'hotel', 'per_diem', 'flat', 'quantity'];
export const TRAVEL_COST_KEY_LABELS: Record<TravelCostKey, string> = { ...TRAVEL_ITEM_KIND_LABELS, km: 'Kilometer (Privatwagen)', km_company: 'Kilometer (Firmenwagen)' };
/** Vorgabe-Kostenarten (Nummer im Kostenrahmen PeP-7) */
export const TRAVEL_DEFAULT_COST_NUMBER: Record<TravelCostKey, number> = { km: 2400, km_company: 2300, ticket: 2400, hotel: 2400, per_diem: 2400, flat: 2400, quantity: 2400 };
export const travelCostKey = (kind: TravelItemKind, vehicleKind?: 'private' | 'company' | null): TravelCostKey => (kind === 'km' && vehicleKind === 'company' ? 'km_company' : kind);

export interface TravelPostingInput {
  itemId: string;
  date: IsoDate;
  costKey: TravelCostKey;
  netCents: number;
  center: { projectId: string; phaseId: string | null } | { orgUnitId: string };
  /** OE des Mitarbeiters (Entlastung bei Firmenwagen) */
  employeeOrgUnitId: string | null;
}

/**
 * Buchungen bei Freigabe: Kosten (negativ) auf die Kostenstelle der Position; Firmenwagen-Kilometer entlasten die OE des
 * Mitarbeiters in gleicher Höhe (positiv, gleiche Kostenart) – keine Erstattung.
 */
export function travelPostings(items: readonly TravelPostingInput[]) {
  const out: { itemId: string; date: IsoDate; costKey: TravelCostKey; amountCents: number; projectId: string | null; phaseId: string | null; orgUnitId: string | null }[] = [];
  for (const i of items) {
    if (i.netCents === 0) continue;
    const c = i.center;
    out.push({ itemId: i.itemId, date: i.date, costKey: i.costKey, amountCents: -i.netCents, projectId: 'projectId' in c ? c.projectId : null, phaseId: 'projectId' in c ? c.phaseId : null, orgUnitId: 'orgUnitId' in c ? c.orgUnitId : null });
    if (i.costKey === 'km_company' && i.employeeOrgUnitId) {
      out.push({ itemId: i.itemId, date: i.date, costKey: i.costKey, amountCents: i.netCents, projectId: null, phaseId: null, orgUnitId: i.employeeOrgUnitId });
    }
  }
  return out;
}

/** Erlaubte Statuswechsel: einreichen, zurückgeben, freigeben (nie der Mitarbeiter selbst), erstatten (Stufe 5b). */
export function canChangeTravelStatus(from: TravelStatus, to: TravelStatus | 'returned'): boolean {
  if (to === 'submitted') return from === 'draft';
  if (to === 'returned') return from === 'submitted';
  if (to === 'approved') return from === 'submitted';
  if (to === 'reimbursed') return from === 'approved';
  return false;
}

/** Länderliste aus der BMF-Tabelle (CSV): Land (ISO-Kürzel); gültig ab; 24 Stunden; An-/Abreisetag; Übernachtung – Beträge in Euro. */
export function parseTravelRateCsv(rows: readonly string[][]): { rates: TravelRateRow[]; errors: { line: number; message: string }[] } {
  const rates: TravelRateRow[] = [];
  const errors: { line: number; message: string }[] = [];
  const euro = (v: string | undefined) => {
    const t = (v ?? '').trim().replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
    return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null;
  };
  rows.forEach((r, i) => {
    const line = i + 1;
    if (i === 0 && !/^[A-Za-z]{2}$/.test((r[0] ?? '').trim())) return; // Kopfzeile
    const country = (r[0] ?? '').trim().toUpperCase();
    const d = (r[1] ?? '').trim();
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : /^(\d{2})\.(\d{2})\.(\d{4})$/.test(d) ? `${d.slice(6, 10)}-${d.slice(3, 5)}-${d.slice(0, 2)}` : null;
    const full = euro(r[2]);
    const partial = euro(r[3]);
    const overnight = r[4] === undefined || r[4].trim() === '' ? 0 : euro(r[4]);
    if (!/^[A-Z]{2}$/.test(country)) errors.push({ line, message: `Land „${r[0] ?? ''}“: bitte ISO-Kürzel mit zwei Buchstaben` });
    else if (!iso) errors.push({ line, message: `Datum „${d}“ ungültig (TT.MM.JJJJ oder JJJJ-MM-TT)` });
    else if (full === null || partial === null || overnight === null) errors.push({ line, message: 'Beträge ungültig (Euro, z. B. 28,00)' });
    else rates.push({ country, validFrom: iso as IsoDate, fullDayCents: full, partialDayCents: partial, overnightCents: overnight });
  });
  return { rates, errors };
}
