import { describe, expect, it } from 'vitest';
import type { IsoDate } from '../versioning/dates';
import { adjustmentMinutes, canClose, carryExpiryDate, closeState, overtimeLedger, plannedBookingExpired, settlementErrors, vacationYear } from './closing';

const d = (s: string) => s as IsoDate;

describe('10.1 Überstundenkonto', () => {
  it('Saldo aus festgeschriebenen Monaten (zum Monatsende) und manuellen Buchungen; Startsaldo zuerst', () => {
    const { entries, balance } = overtimeLedger(
      [
        { month: d('2026-01-01'), creditedMinutes: 300 },
        { month: d('2026-02-01'), creditedMinutes: -120 },
      ],
      [
        { date: d('2026-01-31'), kind: 'opening', minutes: 600, reason: 'Übernahme aus Excel' },
        { date: d('2026-02-15'), kind: 'payout', minutes: adjustmentMinutes('payout', 240), reason: 'Auszahlung Februar' },
      ],
    );
    expect(entries.map((e) => [e.date, e.kind, e.minutes, e.balance])).toEqual([
      ['2026-01-31', 'opening', 600, 600],
      ['2026-01-31', 'month', 300, 900],
      ['2026-02-15', 'payout', -240, 660],
      ['2026-02-28', 'month', -120, 540],
    ]);
    expect(balance).toBe(540);
    expect(overtimeLedger([{ month: d('2026-02-01'), creditedMinutes: 60 }], [], d('2026-02-27')).balance).toBe(0);
    expect(adjustmentMinutes('payout', -30)).toBe(-30);
    expect(adjustmentMinutes('correction', -30)).toBe(-30);
  });

  it('Abschlussstand: Voraussetzung freigegebener Stundenzettel; Änderungen erst mit erneutem Abschluss', () => {
    const v = { creditedMinutes: 60, sollMinutes: 9600, istMinutes: 9660 };
    const base = { employed: true, freelancer: false, monthEnded: true, timesheetApproved: true, closed: null, current: v };
    expect(closeState(base)).toBe('ready');
    expect(closeState({ ...base, timesheetApproved: false })).toBe('timesheet_missing');
    expect(closeState({ ...base, monthEnded: false })).toBe('month_open');
    expect(closeState({ ...base, freelancer: true })).toBe('freelancer');
    expect(closeState({ ...base, closed: v })).toBe('closed');
    expect(closeState({ ...base, closed: v, current: { ...v, istMinutes: 9700, creditedMinutes: 100 } })).toBe('closed_changed');
    expect(canClose('closed_changed')).toBe(true);
    expect(canClose('closed')).toBe(false);
  });
});

describe('10.2 Schnellcheck', () => {
  it('abgelaufene Planbuchungen: Datum, Bezugszeitraum oder Wiederholungsende vor heute', () => {
    const today = d('2026-11-26');
    expect(plannedBookingExpired({ mode: 'once', documentDate: d('2026-10-01'), periodTo: null, recurrenceUntil: null }, today)).toBe(true);
    expect(plannedBookingExpired({ mode: 'spread', documentDate: d('2026-01-01'), periodTo: d('2026-12-31'), recurrenceUntil: null }, today)).toBe(false);
    expect(plannedBookingExpired({ mode: 'recurring', documentDate: d('2025-01-01'), periodTo: null, recurrenceUntil: null }, today)).toBe(false);
    expect(plannedBookingExpired({ mode: 'recurring', documentDate: d('2025-01-01'), periodTo: null, recurrenceUntil: d('2026-06-30') }, today)).toBe(true);
  });
});

describe('10.3 Urlaubsabrechnung', () => {
  it('Übertrag wird bis zum Verfall zuerst verbraucht; Rest verfällt danach; Vorschlag voller Übertrag', () => {
    const base = { entitlement: 30, carriedIn: 5, carriedExpiresOn: d('2026-03-31'), taken: 28, takenUntilExpiry: 3, specialDays: 2, asOf: d('2026-12-31') };
    expect(vacationYear(base)).toEqual({ usedCarry: 3, expiredCarry: 2, remaining: 5, proposal: { carriedOut: 5, expired: 0, paid: 0 } });
    // vor dem Verfallsdatum verfällt nichts
    expect(vacationYear({ ...base, asOf: d('2026-03-15') }).expiredCarry).toBe(0);
    // ohne Verfall
    expect(vacationYear({ ...base, carriedExpiresOn: null }).remaining).toBe(7);
    expect(vacationYear({ ...base, takenUntilExpiry: 10 }).expiredCarry).toBe(0);
    expect(carryExpiryDate(2026, '03-31')).toBe('2027-03-31');
    expect(carryExpiryDate(2026, null)).toBeNull();
  });

  it('Aufteilung des Rests: Summe muss stimmen; negativer Rest wird vorgetragen', () => {
    expect(settlementErrors(5, { carriedOut: 3, expired: 1, paid: 1 })).toEqual([]);
    expect(settlementErrors(5, { carriedOut: 3, expired: 1, paid: 0 })[0]).toContain('Rest von 5');
    expect(settlementErrors(-2, { carriedOut: -2, expired: 0, paid: 0 })).toEqual([]);
    expect(settlementErrors(-2, { carriedOut: -3, expired: 0, paid: 1 }).length).toBeGreaterThan(0);
    expect(settlementErrors(2, { carriedOut: 3, expired: -1, paid: 0 })[0]).toContain('nicht negativ');
  });
});
