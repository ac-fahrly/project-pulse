/**
 * 8.3 Projektkennzahlen und Prognosen, 9.3 Ampel und aktive Warnungen.
 * Vorzeichen (2.2): Kosten negativ, Honorare und Ergebnisse positiv = Gewinn.
 */
import { Decimal, roundToCents, type DecimalValue } from '../money/money';
import { addDays, type IsoDate } from '../versioning/dates';

export interface KpiInputs {
  agreedFeeCents: number;
  /** Summe der Rechnungen der App, netto (ab Phase 7; bis dahin 0) */
  billedCents: number;
  planMinutes: number;
  actualMinutes: number;
  progressPct: DecimalValue | null;
  /** negativ */
  personnelCostCents: number;
  /** negativ */
  directCostCents: number;
}

export interface ProjectKpis {
  personnelCostCents: number;
  directCostCents: number;
  costSumCents: number;
  earnedValueCents: number | null;
  billedCents: number;
  billingPct: string | null;
  billableCents: number | null;
  orderReserveCents: number;
  hoursForecastMinutes: number | null;
  hoursReserveMinutes: number | null;
  costForecastCents: number | null;
  resultForecastCents: number | null;
  resultCurrentCents: number;
  costReserveCents: number;
  progressResultCents: number | null;
  /** Fortschritt % − Stunden % */
  progressResultPct: string | null;
  hoursPct: string | null;
  profitabilityCurrentPct: string | null;
  profitabilityForecastPct: string | null;
}

const pct = (num: DecimalValue, den: number) => (den === 0 ? null : num.times(100).dividedBy(den).toDecimalPlaces(1).toString());

/** 8.3 – Prognosen nur bei Fortschritt > 0 (sonst Division durch null). */
export function projectKpis(i: KpiInputs): ProjectKpis {
  const p = i.progressPct;
  const hasProgress = p !== null && p.greaterThan(0);
  const costSum = i.personnelCostCents + i.directCostCents;
  const earned = p === null ? null : roundToCents(p.times(i.agreedFeeCents).dividedBy(100));
  const hoursForecast = hasProgress ? new Decimal(i.actualMinutes).times(100).dividedBy(p).round().toNumber() : null;
  const costForecast = hasProgress ? roundToCents(new Decimal(costSum).times(100).dividedBy(p)) : null;
  const resultForecast = costForecast === null ? null : i.agreedFeeCents + costForecast;
  const resultCurrent = i.billedCents + costSum;
  const hoursPct = i.planMinutes > 0 ? new Decimal(i.actualMinutes).times(100).dividedBy(i.planMinutes) : null;
  return {
    personnelCostCents: i.personnelCostCents,
    directCostCents: i.directCostCents,
    costSumCents: costSum,
    earnedValueCents: earned,
    billedCents: i.billedCents,
    billingPct: pct(new Decimal(i.billedCents), i.agreedFeeCents),
    billableCents: earned === null ? null : earned - i.billedCents,
    orderReserveCents: i.agreedFeeCents - i.billedCents,
    hoursForecastMinutes: hoursForecast,
    hoursReserveMinutes: hoursForecast === null ? null : i.planMinutes - hoursForecast,
    costForecastCents: costForecast,
    resultForecastCents: resultForecast,
    resultCurrentCents: resultCurrent,
    costReserveCents: i.agreedFeeCents + costSum,
    progressResultCents: earned === null ? null : earned + costSum,
    progressResultPct: p === null || hoursPct === null ? null : p.minus(hoursPct).toDecimalPlaces(1).toString(),
    hoursPct: hoursPct === null ? null : hoursPct.toDecimalPlaces(1).toString(),
    profitabilityCurrentPct: pct(new Decimal(resultCurrent), i.billedCents),
    profitabilityForecastPct: resultForecast === null ? null : pct(new Decimal(resultForecast), i.agreedFeeCents),
  };
}

/* 9.3 Kalkulierte vs. geleistete Stunden: Ampel ----------------------------------------------------- */

export type TrafficLight = 'green' | 'yellow' | 'red' | 'none';

/** Gelb ab `yellowPct`, Rot ab `redPct` der kalkulierten Stunden (Standard 80/100, einstellbar). */
export function hoursTrafficLight(actualMinutes: number, planMinutes: number, yellowPct = 80, redPct = 100): TrafficLight {
  if (planMinutes <= 0) return actualMinutes > 0 ? 'red' : 'none';
  const share = new Decimal(actualMinutes).times(100).dividedBy(planMinutes);
  if (share.greaterThanOrEqualTo(redPct)) return 'red';
  if (share.greaterThanOrEqualTo(yellowPct)) return 'yellow';
  return 'green';
}

/* 9.3 Aktive Warnungen ---------------------------------------------------------------------------- */

export type WarningKind =
  | 'hours_reserve_negative'
  | 'budget_consumed'
  | 'hours_without_budget'
  | 'progress_stale'
  | 'forecast_missing'
  | 'billable_not_invoiced'
  | 'invoice_overdue'
  | 'performance_missing';

export const WARNING_LABELS: Record<WarningKind, string> = {
  hours_reserve_negative: 'Stundenreserve negativ',
  budget_consumed: 'Budget verbraucht',
  hours_without_budget: 'Stunden ohne Budget',
  progress_stale: 'Fortschritt veraltet',
  forecast_missing: 'Forecast fehlt',
  billable_not_invoiced: 'Leistung nicht abgerechnet',
  invoice_overdue: 'Rechnung überfällig',
  performance_missing: 'Leistungsstand fehlt',
};

export interface WarningOptions {
  /** Budget verbraucht: Ist ≥ x % der Planstunden … */
  budgetConsumedHoursPct: number;
  /** … bei Fortschritt unter y % */
  budgetConsumedProgressPct: number;
  /** Fortschritt älter als n Tage, obwohl seitdem gebucht wurde */
  progressStaleDays: number;
}

export const DEFAULT_WARNING_OPTIONS: WarningOptions = { budgetConsumedHoursPct: 80, budgetConsumedProgressPct: 80, progressStaleDays: 30 };

export interface PhaseWarningInput {
  planMinutes: number;
  actualMinutes: number;
  progressPct: DecimalValue | null;
  /** Datum der letzten Fortschrittsmeldung (null = nie) */
  progressDate: IsoDate | null;
  /** erster und letzter gebuchter Tag */
  firstEntryDate: IsoDate | null;
  lastEntryDate: IsoDate | null;
}

/** Ereignisse für eine Phase (Blatt) am Stichtag. „Forecast fehlt“ je Projekt (targets.ts); „Leistung nicht abgerechnet“ und „Rechnung überfällig“ folgen mit Phase 7. */
export function phaseWarnings(i: PhaseWarningInput, today: IsoDate, o: WarningOptions = DEFAULT_WARNING_OPTIONS): WarningKind[] {
  const out: WarningKind[] = [];
  const p = i.progressPct;
  if (i.planMinutes <= 0) {
    if (i.actualMinutes > 0) out.push('hours_without_budget');
  } else {
    if (p !== null && p.greaterThan(0) && new Decimal(i.actualMinutes).times(100).dividedBy(p).greaterThan(i.planMinutes)) {
      out.push('hours_reserve_negative');
    }
    const consumed = new Decimal(i.actualMinutes).times(100).dividedBy(i.planMinutes);
    if (consumed.greaterThanOrEqualTo(o.budgetConsumedHoursPct) && (p ?? new Decimal(0)).lessThan(o.budgetConsumedProgressPct)) {
      out.push('budget_consumed');
    }
  }
  // ohne Meldung zählt die erste Buchung als Bezug; gewarnt wird nur, wenn seit dem Bezug gebucht wurde
  if (i.lastEntryDate && (p === null || p.lessThan(100))) {
    const reference = i.progressDate ?? i.firstEntryDate;
    if (reference && reference < addDays(today, -o.progressStaleDays) && (i.progressDate === null || i.lastEntryDate > reference)) {
      out.push('progress_stale');
    }
  }
  return out;
}

/* 9.3 Projektabschluss-Prüfung -------------------------------------------------------------------- */

export interface ClosingCheckInput {
  finalInvoiceIssued: boolean | null;
  openItems: number | null;
  subcontractorsSettled: boolean | null;
  progressPct: DecimalValue | null;
  openTimesheets: number;
}

export interface ClosingCheck {
  key: 'final_invoice' | 'open_items' | 'subcontractors' | 'progress' | 'timesheets';
  label: string;
  /** null = noch nicht prüfbar (Modul folgt) */
  ok: boolean | null;
  detail?: string;
}

/** 9.3: Punkte vor „abgeschlossen“. Rechnungen/OP (Kap. 7) und Nachunternehmer (5.4) sind noch nicht prüfbar. */
export function closingChecks(i: ClosingCheckInput): ClosingCheck[] {
  return [
    { key: 'final_invoice', label: 'Schlussrechnung gestellt', ok: i.finalInvoiceIssued },
    { key: 'open_items', label: 'keine offenen Posten', ok: i.openItems === null ? null : i.openItems === 0 },
    { key: 'subcontractors', label: 'Nachunternehmer abgerechnet', ok: i.subcontractorsSettled },
    {
      key: 'progress',
      label: 'Fortschritt 100 %',
      ok: i.progressPct !== null && i.progressPct.greaterThanOrEqualTo(100),
      detail: i.progressPct === null ? 'kein Fortschritt erfasst' : `${i.progressPct.toDecimalPlaces(1).toString()} %`,
    },
    {
      key: 'timesheets',
      label: 'keine offenen Stundenzettel',
      ok: i.openTimesheets === 0,
      detail: i.openTimesheets > 0 ? `${i.openTimesheets} Monate mit Stunden auf dem Projekt nicht freigegeben` : undefined,
    },
  ];
}

/**
 * Leistungsstand monatlich (Entscheidung Phase 8 / Punkt 2): Der Projektleiter erfasst jeden Monat den Leistungsstand
 * (= Fortschritt je Phase, 5.5). Ab dem 6. eines Monats fehlt er, wenn seit Beginn des Vormonats keiner erfasst wurde.
 */
export function performanceMissing(lastEntry: IsoDate | null, today: IsoDate, dueDay = 5): boolean {
  if (Number(today.slice(8, 10)) <= dueDay) return false;
  const m = Number(today.slice(5, 7));
  const y = Number(today.slice(0, 4));
  const prev = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}-01`;
  return lastEntry === null || lastEntry < prev;
}
