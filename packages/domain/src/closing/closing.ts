/**
 * Kap. 10 Periodenabschluss (Phase 8 / Punkt 7a): Überstundenkonto aus festgeschriebenen Monaten und manuellen Buchungen
 * (10.1), Abschlussbereitschaft je Mitarbeiter, Schnellcheck des Quartalszyklus (10.2). Reine Funktionen.
 */
import type { IsoDate } from '../versioning/dates';

export const OVERTIME_ADJUSTMENT_KINDS = ['opening', 'payout', 'correction'] as const;
export type OvertimeAdjustmentKind = (typeof OVERTIME_ADJUSTMENT_KINDS)[number];
export const OVERTIME_ADJUSTMENT_LABELS: Record<OvertimeAdjustmentKind, string> = { opening: 'Startsaldo', payout: 'Auszahlung', correction: 'Korrektur' };

export interface OvertimeLedgerEntry {
  date: IsoDate;
  kind: 'month' | OvertimeAdjustmentKind;
  minutes: number;
  text: string;
  balance: number;
}

/**
 * Überstundenkonto: festgeschriebene Monate (zum Monatsende) und manuelle Buchungen, chronologisch mit laufendem Saldo.
 * Auszahlungen mindern das Konto (negativ). Nicht festgeschriebene Monate zählen nicht (10.1).
 */
export function overtimeLedger(
  months: readonly { month: IsoDate; creditedMinutes: number }[],
  adjustments: readonly { date: IsoDate; kind: OvertimeAdjustmentKind; minutes: number; reason: string }[],
  until?: IsoDate,
): { entries: OvertimeLedgerEntry[]; balance: number } {
  const monthEnd = (m: IsoDate) => {
    const d = new Date(`${m}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + 1, 0);
    return d.toISOString().slice(0, 10) as IsoDate;
  };
  const rows = [
    ...months.map((m) => ({ date: monthEnd(m.month), kind: 'month' as const, minutes: m.creditedMinutes, text: `Monatsabschluss ${m.month.slice(5, 7)}/${m.month.slice(0, 4)}` })),
    ...adjustments.map((a) => ({ date: a.date, kind: a.kind, minutes: a.minutes, text: `${OVERTIME_ADJUSTMENT_LABELS[a.kind]}: ${a.reason}` })),
  ]
    .filter((r) => !until || r.date <= until)
    // Startsaldo vor allem anderen am selben Tag
    .sort((a, b) => (a.date === b.date ? (a.kind === 'opening' ? -1 : b.kind === 'opening' ? 1 : 0) : a.date < b.date ? -1 : 1));
  let balance = 0;
  const entries = rows.map((r) => ({ ...r, balance: (balance += r.minutes) }));
  return { entries, balance };
}

/** Vorzeichen manueller Buchungen: Auszahlung immer negativ, Startsaldo/Korrektur wie eingegeben. */
export function adjustmentMinutes(kind: OvertimeAdjustmentKind, minutes: number): number {
  return kind === 'payout' ? -Math.abs(minutes) : minutes;
}

export type CloseState = 'not_employed' | 'freelancer' | 'month_open' | 'timesheet_missing' | 'ready' | 'closed' | 'closed_changed';
export const CLOSE_STATE_LABELS: Record<CloseState, string> = {
  not_employed: 'nicht beschäftigt',
  freelancer: 'freier Mitarbeiter (ohne Überstunden)',
  month_open: 'Monat läuft noch',
  timesheet_missing: 'Stundenzettel nicht freigegeben',
  ready: 'bereit zum Abschluss',
  closed: 'abgeschlossen',
  closed_changed: 'abgeschlossen, Zeiten seitdem geändert',
};

/**
 * Abschlussstand eines Mitarbeiters im Monat (10.1): Voraussetzung ist der freigegebene Stundenzettel; nach Änderungen
 * an Zeiten wirkt der neue Wert erst mit einem erneuten Abschluss.
 */
export function closeState(x: {
  employed: boolean;
  freelancer: boolean;
  monthEnded: boolean;
  timesheetApproved: boolean;
  closed: { creditedMinutes: number; sollMinutes: number; istMinutes: number } | null;
  current: { creditedMinutes: number; sollMinutes: number; istMinutes: number } | null;
}): CloseState {
  if (!x.employed) return 'not_employed';
  if (x.freelancer) return 'freelancer';
  if (x.closed) {
    const c = x.current;
    return c && (c.creditedMinutes !== x.closed.creditedMinutes || c.sollMinutes !== x.closed.sollMinutes || c.istMinutes !== x.closed.istMinutes) ? 'closed_changed' : 'closed';
  }
  if (!x.monthEnded) return 'month_open';
  if (!x.timesheetApproved) return 'timesheet_missing';
  return 'ready';
}

/** abschließbar (erstmals oder erneut nach Änderungen) */
export const canClose = (s: CloseState) => s === 'ready' || s === 'closed_changed';

/**
 * 10.2 Schnellcheck: geplante Kostenbuchungen, deren Zeitraum abgelaufen ist (Planwerte, die durch Ist ersetzt oder
 * gelöscht werden sollten). Wiederkehrende ohne Ende laufen nicht ab.
 */
export function plannedBookingExpired(b: { mode: string; documentDate: IsoDate; periodTo: IsoDate | null; recurrenceUntil: IsoDate | null }, today: IsoDate): boolean {
  const end = b.mode === 'spread' ? (b.periodTo ?? b.documentDate) : b.mode === 'recurring' ? b.recurrenceUntil : b.documentDate;
  return !!end && end < today;
}

/* 10.3 Urlaubsabrechnung (Punkt 7b) --------------------------------------------------------------------------- */

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Verfallsdatum des Übertrags ins Folgejahr aus der Einstellung MM-TT (null = kein Verfall). */
export function carryExpiryDate(year: number, mmdd: string | null | undefined): IsoDate | null {
  if (!mmdd || !/^\d{2}-\d{2}$/.test(mmdd)) return null;
  return `${year + 1}-${mmdd}` as IsoDate;
}

export interface VacationYearInput {
  entitlement: number;
  /** Übertrag aus der Urlaubsabrechnung des Vorjahres */
  carriedIn: number;
  /** Verfall des Übertrags (null = kein Verfall) */
  carriedExpiresOn: IsoDate | null;
  /** genommene Urlaubstage im Jahr und davon bis zum Verfallsdatum */
  taken: number;
  takenUntilExpiry: number;
  specialDays: number;
  /** Stichtag (Jahresende für die Abrechnung, heute für das laufende Konto) */
  asOf: IsoDate;
}

/**
 * Urlaubsjahr: Urlaub bis zum Verfallsdatum verbraucht zuerst den Übertrag; nicht genutzter Übertrag verfällt nach dem
 * Verfallsdatum. Rest = Anspruch + Übertrag − verfallen − genommen. Vorschlag: Rest vollständig übertragen (Entscheidung
 * 26.11.2026), verfallen/vergütet je Mitarbeiter änderbar. Sonderurlaub mindert den Anspruch nicht.
 */
export function vacationYear(x: VacationYearInput) {
  const used = Math.min(x.carriedIn, x.takenUntilExpiry);
  const expiredCarry = x.carriedExpiresOn && x.asOf > x.carriedExpiresOn ? r2(Math.max(0, x.carriedIn - used)) : 0;
  const remaining = r2(x.entitlement + x.carriedIn - expiredCarry - x.taken);
  return { usedCarry: r2(used), expiredCarry, remaining, proposal: { carriedOut: remaining, expired: 0, paid: 0 } };
}

/** Prüfung der Aufteilung des Rests: Summe = Rest; verfallen/vergütet nicht negativ; negativer Rest wird vorgetragen. */
export function settlementErrors(remaining: number, split: { carriedOut: number; expired: number; paid: number }): string[] {
  const out: string[] = [];
  if (split.expired < 0 || split.paid < 0) out.push('Verfallene und vergütete Tage dürfen nicht negativ sein.');
  if (r2(split.carriedOut + split.expired + split.paid) !== r2(remaining)) out.push(`Übertrag, verfallen und vergütet müssen zusammen den Rest von ${r2(remaining).toLocaleString('de-DE')} Tagen ergeben.`);
  if (remaining < 0 && (split.expired !== 0 || split.paid !== 0)) out.push('Ein negativer Rest wird vollständig vorgetragen.');
  return out;
}

/** 10.3 offene Punkte vor dem Sperren eines Wirtschaftsjahres (Hinweise; Sperren mit Begründung möglich). */
export interface FiscalYearCheck {
  key: 'overtime_open' | 'timesheets_open' | 'vacation_open' | 'invoice_drafts' | 'travel_open' | 'incoming_open' | 'previous_unlocked';
  label: string;
  count: number;
}
export const FISCAL_CHECK_LABELS: Record<FiscalYearCheck['key'], string> = {
  previous_unlocked: 'Vorjahr noch nicht gesperrt',
  timesheets_open: 'Stundenzettel nicht freigegeben (Mitarbeiter × Monat)',
  overtime_open: 'Überstunden nicht festgeschrieben (Mitarbeiter × Monat)',
  vacation_open: 'Urlaubsabrechnung nicht festgeschrieben',
  invoice_drafts: 'Rechnungsentwürfe',
  travel_open: 'Reisekosten nicht freigegeben',
  incoming_open: 'Eingangsrechnungen nicht freigegeben',
};
