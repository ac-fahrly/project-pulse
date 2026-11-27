/**
 * Kap. 7: Rechnungsbeträge (kumulierte Abschläge, Entscheidung Phase 7), Erlösverteilung auf Phasen (7.2, F6),
 * offene Posten (7.3), Mahnvorschlag mit Gebühren und Verzugszinsen nach § 288 BGB (7.4),
 * Umsatzsteuer-Zahllast im Liquiditätsplan (9.4), Warnungen „Leistung nicht abgerechnet“ und „Rechnung überfällig“ (9.3).
 * Vorzeichen: Erlöse und Forderungen positiv; Storno negativ.
 */
import { allocate } from '../costs/costs';
import { Decimal, roundToCents } from '../money/money';
import { addDays, daysInclusive, maxDate, minDate, monthEnd, monthStart, type IsoDate } from '../versioning/dates';

export const INVOICE_KINDS = ['progress', 'partial', 'final', 'cancellation', 'partial_cancellation'] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];
export const INVOICE_KIND_LABELS: Record<InvoiceKind, string> = {
  progress: 'Abschlagsrechnung',
  partial: 'Teilrechnung',
  final: 'Schlussrechnung',
  cancellation: 'Stornorechnung',
  partial_cancellation: 'Teilstornorechnung',
};
/** Stornobelege (ganz oder teilweise) – keine offenen Posten, Gegenbuchung zur Ursprungsrechnung */
export const isCancellationKind = (kind: string) => kind === 'cancellation' || kind === 'partial_cancellation';

export const INVOICE_STATUSES = ['draft', 'in_approval', 'released', 'cancelled'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: 'Entwurf',
  in_approval: 'in Freigabe',
  released: 'freigegeben',
  cancelled: 'storniert',
};

/* 7.1 Beträge -------------------------------------------------------------------------------------- */

export interface InvoiceTotals {
  netCents: number;
  vatCents: number;
  grossCents: number;
}

/** Netto = Σ Zeilen; USt kaufmännisch auf Cent je Rechnung; Brutto = Netto + USt. */
export function invoiceTotals(lineNets: readonly number[], vatRatePct: string | number): InvoiceTotals {
  const net = lineNets.reduce((s, n) => s + n, 0);
  const vat = roundToCents(new Decimal(net).times(vatRatePct).dividedBy(100));
  return { netCents: net, vatCents: vat, grossCents: net + vat };
}

export interface CumulativePhaseInput {
  phaseId: string;
  agreedFeeCents: number;
  /** bisher abgerechnet (freigegebene, nicht stornierte Rechnungen) */
  previousCents: number;
  /** eingetragener Leistungsstand kumuliert in € */
  cumulativeCents: number;
}

export interface CumulativeLine {
  phaseId: string;
  cumulativeCents: number;
  previousCents: number;
  netCents: number;
}

/**
 * 7.1 (Entscheidung Phase 7): kumulierte Abschlagsrechnung – je Phase Leistungsstand kumuliert minus bisher abgerechnet.
 * Schlussrechnung: Leistungsstand = vereinbartes Honorar (100 %). Prüfungen liefern deutsche Meldungen.
 */
export function cumulativeLines(kind: Exclude<InvoiceKind, 'cancellation'>, phases: readonly CumulativePhaseInput[]): { lines: CumulativeLine[]; errors: string[] } {
  const errors: string[] = [];
  const lines = phases.map((p) => {
    const cumulative = kind === 'final' ? p.agreedFeeCents : p.cumulativeCents;
    if (cumulative < 0) errors.push('Der Leistungsstand darf nicht negativ sein.');
    if (kind !== 'final' && cumulative > p.agreedFeeCents) errors.push('Der Leistungsstand übersteigt das vereinbarte Honorar der Phase.');
    if (kind !== 'final' && cumulative < p.previousCents) errors.push('Der Leistungsstand liegt unter dem bisher abgerechneten Betrag; Korrekturen über Storno oder Schlussrechnung.');
    return { phaseId: p.phaseId, cumulativeCents: cumulative, previousCents: p.previousCents, netCents: cumulative - p.previousCents };
  });
  return { lines: lines.filter((l) => l.netCents !== 0 || kind === 'final'), errors: [...new Set(errors)] };
}

/** 7.1: Fälligkeit = Rechnungsdatum + Zahlungsziel des Auftraggebers. */
export function dueDate(invoiceDate: IsoDate, termDays: number): IsoDate {
  return addDays(invoiceDate, termDays);
}

/**
 * 7.1 Rechnungsnummer aus einem Muster (Spec-Update 25.11.2026): Präfix + laufende Nummer + Suffix mit Variablen
 * `{JJJJ}` Jahr, `{JJ}` Jahr zweistellig, `{MM}` Monat, `{OE}` Kürzel der Organisationseinheit, `{N…}` laufende Nummer
 * (Anzahl N = Stellen). Standard „RE-{JJJJ}-{NNNN}“ → „RE-2026-0001“.
 */
export const DEFAULT_INVOICE_NUMBER_PATTERN = 'RE-{JJJJ}-{NNNN}';

export function invoiceNumberPatternError(pattern: string): string | null {
  const counters = pattern.match(/\{N+\}/g) ?? [];
  if (counters.length !== 1) return 'Das Muster braucht genau eine laufende Nummer, z. B. {NNNN}.';
  const unknown = (pattern.match(/\{[^}]*\}/g) ?? []).filter((t) => !/^\{(N+|JJJJ|JJ|MM|OE)\}$/.test(t));
  if (unknown.length) return `Unbekannte Variable: ${unknown.join(', ')}`;
  if (pattern.length > 40) return 'Das Muster ist zu lang.';
  return null;
}

/** Nummernkreis zählt je Jahr neu, wenn das Muster das Jahr enthält, sonst fortlaufend. */
export function invoiceNumberResetsYearly(pattern: string): boolean {
  return /\{JJ(JJ)?\}/.test(pattern);
}

export function formatInvoiceNumber(pattern: string, v: { year: number; month: number; value: number; unitCode?: string | null }): string {
  return pattern
    .replace(/\{JJJJ\}/g, String(v.year))
    .replace(/\{JJ\}/g, String(v.year % 100).padStart(2, '0'))
    .replace(/\{MM\}/g, String(v.month).padStart(2, '0'))
    .replace(/\{OE\}/g, v.unitCode ?? '')
    .replace(/\{(N+)\}/, (_m, n: string) => String(v.value).padStart(n.length, '0'));
}

/* 7.1 Sicherheitseinbehalt (Spec-Update 25.11.2026) ---------------------------------------------------- */

export const RETENTION_MODES = ['none', 'cumulative', 'invoice', 'flat'] as const;
export type RetentionMode = (typeof RETENTION_MODES)[number];
export const RETENTION_MODE_LABELS: Record<RetentionMode, string> = {
  none: 'kein Einbehalt',
  cumulative: '% der Leistung brutto (kumuliert)',
  invoice: '% vom Rechnungsbetrag',
  flat: 'pauschal',
};

/**
 * Einbehalt dieser Rechnung (Differenz zum bisherigen Einbehalt der Folge). Die Schlussrechnung stellt den offenen
 * Einbehalt in Rechnung (negativer Einbehalt). Beispiel 10 % kumuliert: TR1 2.000, TR2 +1.000, TR3 +500, SR −3.500.
 */
export function retentionFor(i: {
  mode: RetentionMode;
  pct: string | number;
  flatCents: number;
  final: boolean;
  /** Leistung kumuliert brutto (alle Rechnungen der Folge einschließlich dieser) */
  cumulativeGrossCents: number;
  invoiceGrossCents: number;
  previousRetentionCents: number;
}): number {
  if (i.final) return -i.previousRetentionCents;
  switch (i.mode) {
    case 'none':
      return 0;
    case 'cumulative':
      return roundToCents(new Decimal(i.cumulativeGrossCents).times(i.pct).dividedBy(100)) - i.previousRetentionCents;
    case 'invoice':
      return roundToCents(new Decimal(i.invoiceGrossCents).times(i.pct).dividedBy(100));
    case 'flat':
      return Math.max(0, Math.min(i.flatCents, i.cumulativeGrossCents)) - i.previousRetentionCents;
  }
}

/* 4.3 Nachträge (Spec-Update 25.11.2026) ---------------------------------------------------------------- */

export const ADDENDUM_STATUSES = ['draft', 'sent', 'commissioned', 'rejected', 'withdrawn'] as const;
export type AddendumStatus = (typeof ADDENDUM_STATUSES)[number];
export const ADDENDUM_STATUS_LABELS: Record<AddendumStatus, string> = {
  draft: 'Entwurf',
  sent: 'versendet',
  commissioned: 'beauftragt',
  rejected: 'abgelehnt',
  withdrawn: 'zurückgezogen',
};
export const ADDENDUM_REASONS = ['planning_change', 'extension', 'time_extension', 'special_service', 'other'] as const;
export type AddendumReason = (typeof ADDENDUM_REASONS)[number];
export const ADDENDUM_REASON_LABELS: Record<AddendumReason, string> = {
  planning_change: 'Planungsänderung',
  extension: 'Leistungserweiterung',
  time_extension: 'Bauzeitverlängerung',
  special_service: 'Besondere Leistung',
  other: 'Sonstiges',
};

/** Nachtrag-Nummer je Projekt fortlaufend, nie neu vergeben: „2026-002-N01“. */
export function addendumNumber(projectNumber: string, seq: number): string {
  return `${projectNumber}-N${String(seq).padStart(2, '0')}`;
}
/** Kürzel für Phasen und Belege: „N01“ */
export function addendumShort(seq: number): string {
  return `N${String(seq).padStart(2, '0')}`;
}

/** Statusfolge: Entwurf → versendet → beauftragt / abgelehnt; zurückziehen bis zur Beauftragung. Beauftragt ist endgültig. */
export function canChangeAddendumStatus(from: AddendumStatus, to: AddendumStatus): boolean {
  if (from === to) return false;
  switch (from) {
    case 'draft':
      return to === 'sent' || to === 'commissioned' || to === 'withdrawn';
    case 'sent':
      return to === 'commissioned' || to === 'rejected' || to === 'withdrawn';
    case 'rejected':
    case 'withdrawn':
      return to === 'draft';
    case 'commissioned':
      return false;
  }
}

/* 7.2 Erlösbuchung auf Phasen ------------------------------------------------------------------------ */

export interface RevenueLineInput {
  phaseId: string | null;
  netCents: number;
}

/**
 * 7.2: Erlös je Phase. Zeilen ohne Phase werden anteilig nach vereinbartem Honorar der Phasen verteilt (F6);
 * ohne Phasen bleibt der Betrag auf dem Projekt (phaseId null).
 */
export function revenueByPhase(lines: readonly RevenueLineInput[], phases: readonly { phaseId: string; agreedFeeCents: number }[]): { phaseId: string | null; netCents: number }[] {
  const out = new Map<string | null, number>();
  const add = (k: string | null, v: number) => out.set(k, (out.get(k) ?? 0) + v);
  const weighted = phases.filter((p) => p.agreedFeeCents > 0);
  for (const l of lines) {
    if (l.phaseId !== null || l.netCents === 0) add(l.phaseId, l.netCents);
    else if (weighted.length === 0) add(null, l.netCents);
    else allocate(l.netCents, weighted.map((p) => p.agreedFeeCents)).forEach((v, i) => add(weighted[i]!.phaseId, v));
  }
  return [...out.entries()].filter(([, v]) => v !== 0).map(([phaseId, netCents]) => ({ phaseId, netCents }));
}

/* 7.3 Offene Posten -------------------------------------------------------------------------------- */

export type DifferenceReason = 'skonto' | 'retention' | 'partial' | 'other';
export const DIFFERENCE_LABELS: Record<DifferenceReason, string> = {
  skonto: 'Skonto',
  retention: 'Sicherheitseinbehalt',
  partial: 'Teilzahlung (Rest offen)',
  other: 'sonstige Differenz',
};

/** Offen = Brutto − Σ Zahlungen − Σ ausgebuchte Differenzen (Skonto, Einbehalt, sonstige). */
export function openAmount(grossCents: number, allocations: readonly { amountCents: number; differenceCents: number }[]): number {
  return grossCents - allocations.reduce((s, a) => s + a.amountCents + a.differenceCents, 0);
}

/* 7.4 Mahnwesen ------------------------------------------------------------------------------------ */

export const DUNNING_LEVEL_LABELS = ['Zahlungserinnerung', '1. Mahnung', '2. Mahnung', 'letzte Mahnung'] as const;

export interface DunningLevel {
  level: number;
  daysAfterPrevious: number;
  feeCents: number;
}

/** Vorschlag (7.4: 7, 14, 14, 10 Tage; erste Stufe nach Entscheidung Phase 7 nach 5 Tagen); Gebühren einstellbar. */
export const DEFAULT_DUNNING_LEVELS: DunningLevel[] = [
  // Entscheidung Phase 7: Zahlungserinnerung nach 5 Tagen Zahlungsverzug
  { level: 1, daysAfterPrevious: 5, feeCents: 0 },
  { level: 2, daysAfterPrevious: 14, feeCents: 500 },
  { level: 3, daysAfterPrevious: 14, feeCents: 1000 },
  { level: 4, daysAfterPrevious: 10, feeCents: 1500 },
];

/**
 * Nächste Mahnstufe am Stichtag oder null: Stufe 1 ab Fälligkeit + Abstand, jede weitere ab der letzten Mahnung
 * + Abstand der nächsten Stufe; nach der letzten Mahnung keine weitere.
 */
export function nextDunningLevel(dueDate: IsoDate, last: { level: number; date: IsoDate } | null, today: IsoDate, levels: readonly DunningLevel[] = DEFAULT_DUNNING_LEVELS): DunningLevel | null {
  const next = levels.find((l) => l.level === (last?.level ?? 0) + 1);
  if (!next) return null;
  const from = last ? last.date : dueDate;
  return addDays(from, next.daysAfterPrevious) <= today ? next : null;
}

export function isBlocked(blocks: readonly { invoiceId: string | null; addressId: string | null; until: IsoDate | null }[], invoiceId: string, addressId: string | null, today: IsoDate): boolean {
  return blocks.some((b) => (b.invoiceId === invoiceId || (b.addressId !== null && b.addressId === addressId)) && (b.until === null || b.until >= today));
}

/** § 288 BGB: Unternehmen 9, Verbraucher 5 Prozentpunkte über dem Basiszinssatz; Pauschale 40 € nur bei Unternehmen. */
export const DEFAULT_INTEREST_POINTS = { business: 9, consumer: 5 } as const;
export const BUSINESS_FLAT_FEE_CENTS = 4000;

/**
 * Verzugszinsen auf den offenen Betrag vom Tag nach Fälligkeit bis zum Stichtag, taggenau (act/365),
 * mit dem jeweils gültigen Basiszinssatz (Halbjahreswechsel).
 */
export function defaultInterest(
  openCents: number,
  dueDate: IsoDate,
  until: IsoDate,
  baseRates: readonly { validFrom: IsoDate; ratePct: string }[],
  points: number,
): { interestCents: number; days: number; periods: { from: IsoDate; to: IsoDate; ratePct: string; days: number }[] } {
  const start = addDays(dueDate, 1);
  if (openCents <= 0 || until < start) return { interestCents: 0, days: 0, periods: [] };
  const sorted = [...baseRates].sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1));
  const periods: { from: IsoDate; to: IsoDate; ratePct: string; days: number }[] = [];
  let total = new Decimal(0);
  for (let i = 0; i < sorted.length; i++) {
    const from = maxDate(sorted[i]!.validFrom, start);
    const to = minDate(i + 1 < sorted.length ? addDays(sorted[i + 1]!.validFrom, -1) : until, until);
    if (to < from) continue;
    const days = daysInclusive(from, to);
    const rate = new Decimal(sorted[i]!.ratePct).plus(points);
    total = total.plus(new Decimal(openCents).times(rate).dividedBy(100).times(days).dividedBy(365));
    periods.push({ from, to, ratePct: rate.toString(), days });
  }
  return { interestCents: roundToCents(total), days: periods.reduce((s, p) => s + p.days, 0), periods };
}

/* 9.3 Warnungen ------------------------------------------------------------------------------------ */

/** „Leistung nicht abgerechnet“: abrechenbar über Grenze (10.000 €) oder seit mehr als n Tagen (30) ohne Rechnung. */
export function billableNotInvoiced(billableCents: number | null, lastInvoiceOrStart: IsoDate | null, today: IsoDate, opts = { limitCents: 1_000_000, days: 30 }): boolean {
  if (billableCents === null || billableCents <= 0) return false;
  if (billableCents > opts.limitCents) return true;
  return lastInvoiceOrStart !== null && addDays(lastInvoiceOrStart, opts.days) < today;
}

/* 9.4 Umsatzsteuer im Liquiditätsplan -------------------------------------------------------------- */

export interface VatSettings {
  /** Soll- oder Ist-Versteuerung */
  taxation: 'accrual' | 'cash';
  period: 'month' | 'quarter';
  /** Dauerfristverlängerung */
  extension: boolean;
}

/** Fälligkeit der Zahllast für einen Monat: 10. des Folgemonats bzw. nach dem Quartal, mit Dauerfristverlängerung + 1 Monat. */
export function vatDueMonth(month: IsoDate, s: VatSettings): IsoDate {
  const m = Number(month.slice(5, 7));
  const periodEnd = s.period === 'quarter' ? Math.ceil(m / 3) * 3 : m;
  const y = Number(month.slice(0, 4));
  const due = new Date(Date.UTC(y, periodEnd - 1 + 1 + (s.extension ? 1 : 0), 1)).toISOString().slice(0, 10) as IsoDate;
  return monthStart(due);
}

/** Brutto aus Netto und Satz. */
export function grossOf(netCents: number, vatRatePct: string | number): number {
  return netCents + roundToCents(new Decimal(netCents).times(vatRatePct).dividedBy(100));
}

/** Zahlungsmonat einer Rechnung zum Monatsende des Rechnungsmonats + Zahlungsziel (Forecast, 8.5/9.4). */
export function paymentMonth(invoiceMonth: IsoDate, termDays: number): IsoDate {
  return monthStart(addDays(monthEnd(invoiceMonth), termDays));
}

/** Beginn des Halbjahres (1.1. bzw. 1.7.), für das der Basiszinssatz gilt (§ 247 BGB). */
export function halfYearStart(date: IsoDate): IsoDate {
  return `${date.slice(0, 4)}-${Number(date.slice(5, 7)) <= 6 ? '01' : '07'}-01` as IsoDate;
}

/** Regel (Entscheidung Phase 7): Die Verwaltung pflegt den Basiszinssatz jedes Halbjahr – fehlt er für das laufende? */
export function baseRateMissing(rates: readonly { validFrom: string }[], today: IsoDate): boolean {
  const start = halfYearStart(today);
  return !rates.some((r) => r.validFrom.slice(0, 10) === start);
}

/* 4.2.3 Angebotsbelege (Spec-Update 25.11.2026, Stufe 3a) ------------------------------------------------------ */

export const OFFER_STATUSES = ['draft', 'sent', 'done', 'closed'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];
export const OFFER_STATUS_LABELS: Record<OfferStatus, string> = { draft: 'Entwurf', sent: 'versendet', done: 'erledigt', closed: 'abgeschlossen' };
export const OFFER_OUTCOMES = ['commissioned', 'rejected', 'correction'] as const;
export type OfferOutcome = (typeof OFFER_OUTCOMES)[number];
export const OFFER_OUTCOME_LABELS: Record<OfferOutcome, string> = { commissioned: 'beauftragt', rejected: 'abgelehnt', correction: 'Korrekturauftrag' };
export const DEFAULT_OFFER_NUMBER_PATTERN = 'AN-{JJJJ}-{NNNN}';

/** Datenfelder in Anrede- und Abschlusstexten: {Anrede}, {Bauvorhaben}, {Projekt}, {Bindefrist}, {Angebotsnummer}, {Ansprechpartner} */
export const OFFER_TEXT_FIELDS = ['Anrede', 'Bauvorhaben', 'Projekt', 'Bindefrist', 'Angebotsnummer', 'Ansprechpartner'] as const;
export function fillOfferText(text: string, values: Partial<Record<(typeof OFFER_TEXT_FIELDS)[number], string | null>>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? (values[k as (typeof OFFER_TEXT_FIELDS)[number]] ?? '') : m));
}

/* 7.1 Umsatzsteuer nach Leistungszeitraum (Spec-Update 25.11.2026, Stufe 3b) ----------------------------------- */

export const VAT_MODES = ['standard', 'reduced', 'reduced2', 'zero', 'manual'] as const;
export type VatMode = (typeof VAT_MODES)[number];
export const VAT_MODE_LABELS: Record<VatMode, string> = {
  standard: 'Regelsatz',
  reduced: 'ermäßigter Satz',
  reduced2: 'zweiter ermäßigter Satz',
  zero: '0 % (steuerfrei / Reverse Charge)',
  manual: 'fester Satz',
};
/** Satzarten der zentralen Tabelle (Stufe 4b: zweiter ermäßigter Satz z. B. für Polen) */
export const VAT_RATE_KINDS = ['standard', 'reduced', 'reduced2'] as const;
export type VatRateKind = (typeof VAT_RATE_KINDS)[number];
export const isRateKind = (mode: string): mode is VatRateKind => (VAT_RATE_KINDS as readonly string[]).includes(mode);

export interface VatRateRow {
  country: string;
  kind: VatRateKind;
  validFrom: IsoDate;
  ratePct: string;
  checked?: boolean;
}

/** Land der USt-Sätze: am Projekt gewählt, sonst Sitzland des Mandanten (Entscheidung Stufe 4b). */
export const vatCountryOf = (projectCountry: string | null | undefined, tenantCountry: string) => projectCountry || tenantCountry;

/** Wählbare Arten für ein Land: Satzarten mit Eintrag in der Tabelle, dazu 0 % und fester Satz. */
export function vatModesFor(rates: readonly VatRateRow[], country: string): VatMode[] {
  return VAT_MODES.filter((m) => !isRateKind(m) || rates.some((r) => r.country === country && r.kind === m));
}

/**
 * Satz am Ende des Leistungszeitraums (bzw. Rechnungsdatum) aus der zentralen Tabelle; `manual` behält den festen Satz.
 * Fehlt ein Satz für das Datum, gilt der feste Satz.
 */
export function vatRateFor(rates: readonly VatRateRow[], mode: VatMode, date: IsoDate, manualPct: string, country = 'DE'): string {
  if (mode === 'zero') return '0';
  if (mode === 'manual') return manualPct;
  const row = rates.filter((r) => r.country === country && r.kind === mode && r.validFrom <= date).sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0];
  return row ? row.ratePct : manualPct;
}

/**
 * 7.1 Nachversteuerung bei kumulativer Abrechnung: ändert sich der Satz, wird die in Vorrechnungen derselben Folge
 * berechnete Leistung (netto je Satz) mit dem neuen Satz nachversteuert (positiv) bzw. gemindert (negativ).
 */
export function retaxationCents(previous: readonly { netCents: number; ratePct: string | number }[], ratePct: string | number): number {
  return previous.reduce((s, p) => s + roundToCents(new Decimal(p.netCents).times(new Decimal(ratePct).minus(p.ratePct)).dividedBy(100)), 0);
}

/** 7.1 Betrag zur Zahlung: Brutto − Einbehalt ± Brutto-Zu-/Abschläge + durchlaufende Posten (ohne USt) */
export function payableOf(i: { grossCents: number; retentionCents: number; grossAdjustmentCents?: number | null; passThroughCents?: number | null }): number {
  return i.grossCents - i.retentionCents + (i.grossAdjustmentCents ?? 0) + (i.passThroughCents ?? 0);
}

/* 7.3 Rechnungsstatus (Spec-Update 25.11.2026) ------------------------------------------------------------------- */

export const DOCUMENT_STATUSES = [
  'open',
  'partial',
  'overpaid',
  'paid',
  'paid_retention_open',
  'reminder',
  'dunning_1',
  'dunning_2',
  'dunning_final',
  'collection',
  'write_off_partial',
  'write_off',
  'cancelled',
  'settled',
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  open: 'offen',
  partial: 'Teilzahlung',
  overpaid: 'Überzahlung',
  paid: 'bezahlt',
  paid_retention_open: 'bezahlt (Einbehalt offen)',
  reminder: 'Zahlungserinnerung',
  dunning_1: '1. Mahnung',
  dunning_2: '2. Mahnung',
  dunning_final: 'letzte Mahnung',
  collection: 'Inkasso',
  write_off_partial: 'Zahlungsausfall (teilweise)',
  write_off: 'Zahlungsausfall (vollständig)',
  cancelled: 'storniert',
  settled: 'erledigt (Stornorechnung)',
};

/**
 * Status einer Rechnung: Storno vor Ausfall vor Inkasso vor Mahnstufe vor Zahlungsstand. `paymentStatus` = reiner
 * Zahlungsstand (offen, Teilzahlung, Überzahlung, bezahlt, bezahlt mit offenem Einbehalt).
 */
export function documentStatus(i: {
  kind: string;
  status: string;
  paymentStatus: 'open' | 'partial' | 'overpaid' | 'paid' | 'paid_retention_open' | null;
  openCents: number;
  writeOffCents: number;
  collection: boolean;
  dunningLevel: number;
}): DocumentStatus | null {
  if (isCancellationKind(i.kind)) return i.status === 'released' ? 'settled' : null;
  if (i.status === 'cancelled') return 'cancelled';
  if (i.status !== 'released' || !i.paymentStatus) return null;
  if (i.writeOffCents > 0) return i.openCents > 0 ? 'write_off_partial' : 'write_off';
  if (i.openCents > 0 && i.collection) return 'collection';
  if (i.openCents > 0 && i.dunningLevel > 0) return (['reminder', 'dunning_1', 'dunning_2', 'dunning_final'] as const)[Math.min(i.dunningLevel, 4) - 1]!;
  return i.paymentStatus;
}

/** Nettoanteil eines Bruttobetrags (Zahlungsausfall mindert den Erlös, Entscheidung 26.11.2026) */
export function netShareOf(grossCents: number, ratePct: string | number): number {
  return roundToCents(new Decimal(grossCents).times(100).dividedBy(new Decimal(100).plus(ratePct)));
}

/** 7.4 rechnungsspezifische Mahnfristen haben Vorrang: Abstand je Stufe überschreiben */
export function withDunningDays(levels: readonly DunningLevel[], days: number | null | undefined): DunningLevel[] {
  return days === null || days === undefined ? [...levels] : levels.map((l) => ({ ...l, daysAfterPrevious: days }));
}
