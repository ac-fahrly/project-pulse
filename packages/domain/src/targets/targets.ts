/**
 * 3.2 Monatsziele, 3.3 Akquisebedarf, 3.4 Protokoll automatischer Anpassungen, 5.6 Forecast (Quartale, Fassungen),
 * 8.5 Plan-Ist-Vergleiche, 9.2 Ampel, 8.4 Bürokennzahlen, 4.2.3 Angebotsverfolgung.
 */
import { Decimal, roundToCents, type DecimalValue } from '../money/money';
import { addDays, monthEnd, monthStart, type IsoDate } from '../versioning/dates';

export const TARGET_KPIS = ['revenue', 'payments', 'order_intake'] as const;
export type TargetKpi = (typeof TARGET_KPIS)[number];
export const TARGET_KPI_LABELS: Record<TargetKpi, string> = { revenue: 'Umsatz', payments: 'Zahlungseingang', order_intake: 'Auftragseingang' };

/* 3.2 Monatsziele ---------------------------------------------------------------------------------- */

/** 3.2 Nr. 2: Monatsziel = Ziel je FTE ÷ 12 × Ziel-FTE des Teams im Monat (Rundungspunkt: Monat, auf Cent). */
export function monthlyTargetCents(perFteCents: number, targetFte: DecimalValue): number {
  return roundToCents(new Decimal(perFteCents).dividedBy(12).times(targetFte));
}

export function monthsOfYear(year: number): IsoDate[] {
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}-01` as IsoDate);
}

export type AdjustmentCause = 'entry' | 'exit' | 'team_change' | 'work_time' | 'overhead' | 'target_version' | 'initial';

export const ADJUSTMENT_CAUSE_LABELS: Record<AdjustmentCause, string> = {
  entry: 'Eintritt',
  exit: 'Austritt',
  team_change: 'Teamwechsel',
  work_time: 'geänderte Arbeitszeit',
  overhead: 'Veränderung im Overhead',
  target_version: 'neue Zielversion',
  initial: 'Zielfreigabe',
};

/**
 * 3.4: Ursachen einer FTE-Änderung eines Teams aus der Zusammensetzung (FTE je Mitarbeiter) vor und nach der
 * Neuberechnung. `beforeAll`/`afterAll` = Mitarbeiter, die im Monat in irgendeinem Team zählen – so lassen sich
 * Ein-/Austritt und Teamwechsel unterscheiden. Ohne Unterschied in der Zusammensetzung kam die Änderung aus dem Overhead.
 */
export function adjustmentCauses(
  before: Record<string, string>,
  after: Record<string, string>,
  beforeAll: ReadonlySet<string>,
  afterAll: ReadonlySet<string>,
): { cause: AdjustmentCause; employeeId: string | null }[] {
  const out: { cause: AdjustmentCause; employeeId: string | null }[] = [];
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const b = before[id];
    const a = after[id];
    if (b === undefined && a !== undefined) out.push({ cause: beforeAll.has(id) ? 'team_change' : 'entry', employeeId: id });
    else if (b !== undefined && a === undefined) out.push({ cause: afterAll.has(id) ? 'team_change' : 'exit', employeeId: id });
    else if (b !== a) out.push({ cause: 'work_time', employeeId: id });
  }
  if (out.length === 0) out.push({ cause: 'overhead', employeeId: null });
  return out;
}

/* 3.3 Akquisebedarf --------------------------------------------------------------------------------- */

export interface PlannedFeeProject {
  /** Auftragsreserve = vereinbart − abgerechnet */
  reserveCents: number;
  /** Projektende (null = ganz im Jahr) */
  endDate: IsoDate | null;
  /** Forecast-Zeilen der letzten Fassung (Monat → Betrag) */
  forecast: Record<string, number>;
}

/**
 * 3.3 (Entscheidung Phase 6): für das Jahr geplanter Honoraranteil = Forecast-Monate des Jahres plus Rest der
 * Auftragsreserve, linear von `fromMonth` bis zum Projektende verteilt; ohne Projektende zählt der Rest ganz im Jahr.
 */
export function plannedFeeInYear(p: PlannedFeeProject, year: number, fromMonth: IsoDate): number {
  const yearStart = `${year}-01-01` as IsoDate;
  const yearEnd = `${year}-12-31` as IsoDate;
  const start = monthStart(fromMonth > yearStart ? fromMonth : yearStart);
  const fcMonths = Object.keys(p.forecast).filter((m) => m >= start).sort();
  const fcInYear = fcMonths.filter((m) => m <= yearEnd).reduce((s, m) => s + (p.forecast[m] ?? 0), 0);
  const rest = Math.max(0, p.reserveCents - fcMonths.reduce((s, m) => s + (p.forecast[m] ?? 0), 0));
  const restFrom = fcMonths.length ? monthStart(addDays(monthEnd(fcMonths.at(-1)! as IsoDate), 1)) : start;
  if (rest === 0) return fcInYear;
  if (!p.endDate) return fcInYear + (restFrom <= yearEnd ? rest : 0);
  const endMonth = monthStart(p.endDate);
  if (endMonth < restFrom) return fcInYear + (restFrom <= yearEnd ? rest : 0);
  const total = monthDiff(restFrom, endMonth) + 1;
  const lastInYear = endMonth <= yearEnd ? endMonth : (`${year}-12-01` as IsoDate);
  const inYear = restFrom > yearEnd ? 0 : monthDiff(restFrom, lastInYear) + 1;
  return fcInYear + roundToCents(new Decimal(rest).times(inYear).dividedBy(total));
}

export function monthDiff(a: IsoDate, b: IsoDate): number {
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
}

/** 3.3: Akquisebedarf = Umsatzziel des Jahres − geplanter Honoraranteil (nicht negativ); je FTE = ÷ Ziel-FTE (Jahresmittel). */
export function acquisitionNeed(revenueTargetCents: number, plannedCents: number, avgTargetFte: DecimalValue) {
  const need = Math.max(0, revenueTargetCents - plannedCents);
  return { needCents: need, perFteCents: avgTargetFte.isZero() ? null : roundToCents(new Decimal(need).dividedBy(avgTargetFte)) };
}

/* 5.6 Forecast ------------------------------------------------------------------------------------- */

export function quarterOf(month: IsoDate): { year: number; q: 1 | 2 | 3 | 4 } {
  return { year: Number(month.slice(0, 4)), q: (Math.floor((Number(month.slice(5, 7)) - 1) / 3) + 1) as 1 | 2 | 3 | 4 };
}

export function quarterStart(date: IsoDate): IsoDate {
  const { year, q } = quarterOf(date);
  return `${year}-${String((q - 1) * 3 + 1).padStart(2, '0')}-01` as IsoDate;
}

export function addMonths(month: IsoDate, n: number): IsoDate {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + n;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, '0')}-01` as IsoDate;
}

/** Monate des Folgequartals. */
export function nextQuarterMonths(date: IsoDate): IsoDate[] {
  const s = addMonths(quarterStart(date), 3);
  return [s, addMonths(s, 1), addMonths(s, 2)];
}

/** 5.6: bearbeitbare Forecast-Monate = laufender Monat bis Ende des Folgequartals (vergangene Monate fest). */
export function forecastHorizon(today: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  const last = nextQuarterMonths(today)[2]!;
  for (let m = monthStart(today); m <= last; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** 9.3/10.2 „Forecast fehlt“: ab n Tagen vor Quartalsende ohne Forecast für das nächste Quartal. */
export function forecastMissing(today: IsoDate, hasNextQuarter: boolean, daysBefore = 10): boolean {
  const qEnd = addDays(addMonths(quarterStart(today), 3), -1);
  return !hasNextQuarter && today >= addDays(qEnd, -daysBefore);
}

export interface ForecastVersion {
  createdOn: IsoDate;
  lines: Record<string, number>;
}

/** Fassung, die zu einem Stichtag galt (letzte vor oder an dem Tag). */
export function versionAt<T extends { createdOn: IsoDate }>(versions: readonly T[], date: IsoDate): T | null {
  let hit: T | null = null;
  for (const v of versions) if (v.createdOn <= date && (!hit || v.createdOn >= hit.createdOn)) hit = v;
  return hit;
}

/* 8.5 Plan-Ist-Vergleiche, 9.2 Ampel ---------------------------------------------------------------- */

export interface PlanActualMonth {
  month: IsoDate;
  targetCents: number;
  actualCents: number;
  /** aktuelle Forecast-Planung für den Monat (letzte Fassung), null = kein Forecast */
  forecastCents: number | null;
  /** Fassung zum Quartalsbeginn des Monats (Forecastabweichung) */
  forecastAtQuarterStartCents: number | null;
}

export interface Deviation {
  cents: number;
  pct: string | null;
}

export interface PlanActual {
  /** kumuliert vom Jahresbeginn bis zum Stichtagsmonat (einschließlich) */
  targetToDate: number;
  actualToDate: number;
  targetDeviation: Deviation;
  /** abgelaufene Monate mit Forecast-Fassung zum Quartalsbeginn */
  forecastToDate: number | null;
  forecastDeviation: Deviation | null;
  yearTarget: number;
  /** Hochrechnung: Ist bis Stichtag + Forecast der Folgemonate, sonst Monatsziel */
  projection: number;
  expectation: Deviation;
}

const dev = (cents: number, base: number): Deviation => ({ cents, pct: base === 0 ? null : new Decimal(cents).times(100).dividedBy(Math.abs(base)).toDecimalPlaces(1).toString() });

/**
 * 8.5: Zielabweichung (Ist − Ziel, kumuliert bis zum Stichtag), Forecastabweichung (Ist − Forecast, abgelaufene Monate,
 * gegen die Fassung zum Quartalsbeginn), Zielerwartung (Forecast zum Jahresende − Jahresziel). Positiv = besser.
 * Abgelaufen = Monate vor dem Stichtagsmonat; der Stichtagsmonat zählt mit seinem bisherigen Ist zum Ist bis Stichtag.
 */
export function planActual(months: readonly PlanActualMonth[], stichtag: IsoDate, opts: { withForecast: boolean } = { withForecast: true }): PlanActual {
  const cur = monthStart(stichtag);
  const toDate = months.filter((m) => m.month <= cur);
  const closed = months.filter((m) => m.month < cur);
  const targetToDate = toDate.reduce((s, m) => s + m.targetCents, 0);
  const actualToDate = toDate.reduce((s, m) => s + m.actualCents, 0);
  const yearTarget = months.reduce((s, m) => s + m.targetCents, 0);
  const withFc = opts.withForecast ? closed.filter((m) => m.forecastAtQuarterStartCents !== null) : [];
  const forecastToDate = withFc.length ? withFc.reduce((s, m) => s + m.forecastAtQuarterStartCents!, 0) : null;
  const actualForFc = withFc.reduce((s, m) => s + m.actualCents, 0);
  // Hochrechnung: abgelaufene Monate Ist; ab Stichtagsmonat Forecast (wenn vorhanden, mindestens das bisherige Ist), sonst Ziel
  const projection = months.reduce((s, m) => {
    if (m.month < cur) return s + m.actualCents;
    if (opts.withForecast && m.forecastCents !== null) return s + Math.max(m.forecastCents, m.month === cur ? m.actualCents : 0);
    return s + Math.max(m.targetCents, m.month === cur ? m.actualCents : 0);
  }, 0);
  return {
    targetToDate,
    actualToDate,
    targetDeviation: dev(actualToDate - targetToDate, targetToDate),
    forecastToDate,
    forecastDeviation: forecastToDate === null ? null : dev(actualForFc - forecastToDate, forecastToDate),
    yearTarget,
    projection,
    expectation: dev(projection - yearTarget, yearTarget),
  };
}

export type TargetLight = 'green' | 'yellow' | 'red' | 'none';

/** 9.2 Ampel (Entscheidung Phase 6): grün ab `greenPct` (0 %), rot unter `redPct` (−10 %), dazwischen gelb. */
export function targetLight(d: Deviation, greenPct = 0, redPct = -10): TargetLight {
  if (d.pct === null) return 'none';
  const p = Number(d.pct);
  if (p >= greenPct) return 'green';
  if (p < redPct) return 'red';
  return 'yellow';
}

/* 8.4 Bürokennzahlen -------------------------------------------------------------------------------- */

export interface OfficeBase {
  orderIntakeCents: number;
  /** null = noch nicht verfügbar (Rechnungen/Zahlungen ab Phase 7) */
  revenueCents: number | null;
  paymentsCents: number | null;
  payoutsCents: number | null;
  totalCostsCents: number | null;
  laborCostsCents: number | null;
  directCostsCents: number | null;
  subcontractorCostsCents: number | null;
  earnedValueChangeCents: number | null;
  projectMinutes: number;
  totalMinutes: number;
  fte: DecimalValue;
  decidedOffers: number;
  wonOffers: number;
}

export interface OfficeKpis {
  orderIntakePerFte: number | null;
  hitRatePct: string | null;
  revenuePerFte: number | null;
  officeResultCents: number | null;
  returnOnSalesPct: string | null;
  laborCostRatioPct: string | null;
  overheadFactor: string | null;
  avgOfficeRateCents: number | null;
  projectSharePct: string | null;
  paymentsPerFte: number | null;
  cashflowCents: number | null;
  cashflowPerFte: number | null;
}

const per = (v: number | null, fte: DecimalValue) => (v === null || fte.isZero() ? null : roundToCents(new Decimal(v).dividedBy(fte)));
const pct = (a: number | null, b: number | null) => (a === null || b === null || b === 0 ? null : new Decimal(a).times(100).dividedBy(b).toDecimalPlaces(1).toString());

/** 8.4: Kennzahlen aus den Basisgrößen (Kosten negativ in den Basisgrößen; Quoten mit Beträgen gerechnet). */
export function officeKpis(b: OfficeBase): OfficeKpis {
  const costs = b.totalCostsCents === null ? null : -b.totalCostsCents;
  const result = b.revenueCents === null || b.totalCostsCents === null ? null : b.revenueCents + b.totalCostsCents;
  const cashflow = b.paymentsCents === null || b.payoutsCents === null ? null : b.paymentsCents + b.payoutsCents;
  const direct = b.directCostsCents === null ? null : -b.directCostsCents;
  return {
    orderIntakePerFte: per(b.orderIntakeCents, b.fte),
    hitRatePct: b.decidedOffers === 0 ? null : new Decimal(b.wonOffers).times(100).dividedBy(b.decidedOffers).toDecimalPlaces(1).toString(),
    revenuePerFte: per(b.revenueCents, b.fte),
    officeResultCents: result,
    returnOnSalesPct: result === null ? null : pct(result, b.revenueCents),
    laborCostRatioPct: b.laborCostsCents === null ? null : pct(-b.laborCostsCents, costs),
    overheadFactor: costs === null || !direct ? null : new Decimal(costs).dividedBy(direct).toDecimalPlaces(2).toString(),
    avgOfficeRateCents:
      costs === null || b.projectMinutes === 0 ? null : roundToCents(new Decimal(costs + (b.subcontractorCostsCents ?? 0)).times(60).dividedBy(b.projectMinutes)),
    projectSharePct: b.totalMinutes === 0 ? null : new Decimal(b.projectMinutes).times(100).dividedBy(b.totalMinutes).toDecimalPlaces(1).toString(),
    paymentsPerFte: per(b.paymentsCents, b.fte),
    cashflowCents: cashflow,
    cashflowPerFte: per(cashflow, b.fte),
  };
}

/* 4.2.3 Angebotsverfolgung -------------------------------------------------------------------------- */

/** Vorschlag der Auftragswahrscheinlichkeit je Status (änderbar, Einrichtung). */
export function defaultProbability(status: string, opts: { preparation: number; submitted: number }): number {
  if (status === 'offer_preparation') return opts.preparation;
  if (status === 'offer_submitted') return opts.submitted;
  return 0;
}

/** Gewichtetes Angebotsvolumen = Σ Angebotssumme × Wahrscheinlichkeit. */
export function weightedOfferVolume(offers: readonly { amountCents: number; probabilityPct: string | number }[]): number {
  return offers.reduce((s, o) => s + roundToCents(new Decimal(o.amountCents).times(o.probabilityPct).dividedBy(100)), 0);
}
