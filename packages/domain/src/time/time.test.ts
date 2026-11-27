import { describe, expect, it } from 'vitest';
import { holidaysFor } from '../holidays/holidays';
import type { WeekMinutes } from '../master/employment';
import { isoDate } from '../versioning/dates';
import { addDays } from '../versioning/dates';
import { checkBreaks, checkWorkTime, type TimedEntry } from './checks';
import { daysOfMonth, findGaps, generatedEntries, monthBalance, monthOvertime } from './schedule';
import { absenceDays, vacationEntitlement, type VacationPeriod } from './vacation';

const d = isoDate;
const FULL: WeekMinutes = [480, 480, 480, 480, 480, 0, 0];
const period = { validFrom: d('2020-01-01'), validTo: null, weekMinutes: FULL, isFreelancer: false };
const by2026 = holidaysFor('DE', 'BY', 2026, { halfDayDec24: true, halfDayDec31: true });

describe('2.4/6.2 Feiertage und Abwesenheiten werden mit den Soll-Stunden gebucht', () => {
  const days = Array.from({ length: 11 }, (_, i) => addDays(d('2026-12-21'), i));
  it('ganze und halbe Feiertage, genehmigter Urlaub nur an Soll-Tagen', () => {
    const g = generatedEntries({
      days,
      periods: [period],
      holidays: by2026,
      absences: [{ id: 'u1', kind: 'vacation', dateFrom: d('2026-12-26'), dateTo: d('2026-12-30'), halfDayStart: false, halfDayEnd: false }],
    });
    expect(g.map((e) => [e.date, e.source, e.minutes])).toEqual([
      ['2026-12-24', 'holiday', 240],
      ['2026-12-25', 'holiday', 480],
      ['2026-12-28', 'absence', 480],
      ['2026-12-29', 'absence', 480],
      ['2026-12-30', 'absence', 480],
      ['2026-12-31', 'holiday', 240],
    ]);
  });
  it('Urlaub an einem halben Feiertag füllt nur den Rest; freie Mitarbeiter bekommen nichts', () => {
    const absences = [{ id: 'u2', kind: 'vacation' as const, dateFrom: d('2026-12-24'), dateTo: d('2026-12-24'), halfDayStart: false, halfDayEnd: false }];
    const g = generatedEntries({ days: [d('2026-12-24')], periods: [period], holidays: by2026, absences });
    expect(g.map((e) => [e.source, e.minutes])).toEqual([['holiday', 240], ['absence', 240]]);
    expect(generatedEntries({ days, periods: [{ ...period, isFreelancer: true }], holidays: by2026, absences })).toEqual([]);
  });
});

describe('6.1 Soll/Ist, Lücken und Überstundenmodell', () => {
  it('Bilanz und Lücken; Überstundenausgleich zählt nicht als Ist', () => {
    const days = daysOfMonth(d('2026-11-01')).slice(0, 6); // So 1. … Fr 6.
    const bal = monthBalance(days, [period], [
      { date: d('2026-11-02'), minutes: 480, countsAsIst: true },
      { date: d('2026-11-03'), minutes: 300, countsAsIst: true },
      { date: d('2026-11-04'), minutes: 480, countsAsIst: false },
    ]);
    expect(bal.map((b) => b.diff)).toEqual([0, 0, -180, -480, -480, -480]);
    expect(findGaps(bal, d('2026-11-05'))).toEqual({ missing: ['2026-11-04', '2026-11-05'], short: ['2026-11-03'] });
  });
  it('Inklusivstunden fest oder prozentual, Deckelung (2.1.2)', () => {
    expect(monthOvertime(9600, 10800, { overtimeModel: 'fixed_inclusive', overtimeInclusiveValue: '10', overtimeCapMinutes: null })).toEqual({ raw: 1200, inclusive: 600, credited: 600 });
    expect(monthOvertime(9600, 10800, { overtimeModel: 'fixed_inclusive', overtimeInclusiveValue: '10', overtimeCapMinutes: 300 }).credited).toBe(300);
    expect(monthOvertime(9600, 10800, { overtimeModel: 'percent_inclusive', overtimeInclusiveValue: '5', overtimeCapMinutes: null }).credited).toBe(720);
    expect(monthOvertime(9600, 9000, { overtimeModel: 'fixed_inclusive', overtimeInclusiveValue: '10', overtimeCapMinutes: null }).credited).toBe(-600);
  });
});

const e = (date: string, start: string, end: string, breakMinutes = 0): TimedEntry => {
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  return { date: d(date), start, end, breakMinutes, minutes: m(end) - m(start) - breakMinutes };
};

describe('6.1 Pausenprüfung (2.1.2)', () => {
  const model = { statutory: true, windows: [] };
  it('über 6 h: 30 min, Lücken zählen als Pause', () => {
    expect(checkBreaks(d('2026-11-02'), [e('2026-11-02', '08:00', '12:00'), e('2026-11-02', '12:20', '17:00')], model)).toHaveLength(1);
    expect(checkBreaks(d('2026-11-02'), [e('2026-11-02', '08:00', '12:00'), e('2026-11-02', '12:30', '17:00')], model)).toEqual([]);
  });
  it('über 9 h: 45 min; Pausen unter 15 min zählen nicht', () => {
    expect(checkBreaks(d('2026-11-02'), [e('2026-11-02', '07:00', '17:30', 40)], model)[0]!.rule).toBe('break_statutory');
    expect(checkBreaks(d('2026-11-02'), [e('2026-11-02', '07:00', '12:00'), e('2026-11-02', '12:10', '15:00', 10)], model)[0]!.message).toMatch(/gezählt 0 min/);
  });
  it('Pausenfenster mit Mindest- und Höchstdauer', () => {
    const w = { statutory: false, windows: [{ start: '12:00', end: '14:00', minMinutes: 30, maxMinutes: 60 }] };
    expect(checkBreaks(d('2026-11-02'), [e('2026-11-02', '08:00', '12:15'), e('2026-11-02', '12:45', '17:00')], w)).toEqual([]);
    expect(checkBreaks(d('2026-11-02'), [e('2026-11-02', '08:00', '12:15'), e('2026-11-02', '12:25', '17:00')], w)[0]!.rule).toBe('break_window');
  });
});

describe('6.1 Arbeitszeitgesetz', () => {
  it('Höchstarbeitszeit, Ruhezeit, Sonntag', () => {
    const entries = [e('2026-11-02', '07:00', '18:30', 30), e('2026-11-03', '08:00', '17:30', 30), e('2026-11-03', '18:00', '22:00'), e('2026-11-04', '07:00', '12:00'), e('2026-11-08', '10:00', '12:00')];
    const f = checkWorkTime({ from: d('2026-11-01'), to: d('2026-11-30'), entries, holidays: new Set() });
    expect(f.map((x) => [x.date, x.rule])).toEqual([
      ['2026-11-02', 'daily_max'],
      ['2026-11-03', 'daily_max'],
      ['2026-11-04', 'rest_period'],
      ['2026-11-08', 'sunday_holiday'],
    ]);
  });
  it('Durchschnitt über 24 Wochen: höchstens 8 h je Werktag', () => {
    const entries: TimedEntry[] = [];
    for (let i = 0; i < 24 * 7; i++) {
      const day = addDays(d('2026-06-01'), i);
      if (new Date(`${day}T00:00:00Z`).getUTCDay() !== 0) entries.push(e(day, '08:00', '17:30', 30));
    }
    const f = checkWorkTime({ from: d('2026-11-01'), to: d('2026-11-15'), entries, holidays: new Set() }).filter((x) => x.rule === 'avg_6_months');
    expect(f).toHaveLength(1);
  });
});

describe('6.2 Urlaubsanspruch und Urlaubstage', () => {
  const vp: VacationPeriod = { ...period, vacationDaysPerYear: '30', vacationDaysFirstYear: null, vacationDaysLastYear: null, shortDayMode: 'full_day' };
  it('anteilig im Eintrittsjahr, auf halbe Tage aufgerundet; Sonderwert im ersten Jahr', () => {
    expect(vacationEntitlement([vp], 2026)).toBe('30');
    expect(vacationEntitlement([{ ...vp, validFrom: d('2026-07-01') }], 2026)).toBe('15.5');
    expect(vacationEntitlement([{ ...vp, validFrom: d('2026-07-01'), vacationDaysFirstYear: '12' }], 2026)).toBe('12');
  });
  it('nur Soll-Tage ohne Feiertag; halber Feiertag halber Urlaubstag; kurze Tage stundenbasiert', () => {
    const a = { dateFrom: d('2026-12-21'), dateTo: d('2026-12-25'), halfDayStart: false, halfDayEnd: false };
    expect(absenceDays(a, [vp], by2026)).toBe('3.5');
    const part: VacationPeriod = { ...vp, weekMinutes: [480, 480, 480, 480, 240, 0, 0], shortDayMode: 'hours' };
    const fri = { dateFrom: d('2026-11-06'), dateTo: d('2026-11-06'), halfDayStart: false, halfDayEnd: false };
    expect(absenceDays(fri, [part], [])).toBe('0.56');
    expect(absenceDays(fri, [{ ...part, shortDayMode: 'full_day' }], [])).toBe('1');
  });
});
