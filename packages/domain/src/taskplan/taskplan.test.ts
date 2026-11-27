import { describe, expect, it } from 'vitest';
import { isoDate } from '../versioning/dates';
import { absenceWeekdays, carryOver, cellTone, decideTask, isoWeek, quarterWeeks, setProgress, taskApprover, taskKind, weekMonday, type TaskState } from './taskplan';

const d = isoDate;

describe('Quartalsplan – Wochen und Quartale', () => {
  it('ISO-Kalenderwoche und Montag', () => {
    expect(isoWeek(d('2026-11-26'))).toEqual({ year: 2026, week: 48 });
    expect(weekMonday(d('2026-11-26'))).toBe('2026-11-23');
    expect(isoWeek(d('2026-12-31'))).toEqual({ year: 2026, week: 53 });
    expect(isoWeek(d('2027-01-01'))).toEqual({ year: 2026, week: 53 });
    expect(isoWeek(d('2027-01-04'))).toEqual({ year: 2027, week: 1 });
    expect(isoWeek(d('2025-12-29'))).toEqual({ year: 2026, week: 1 });
  });

  it('Q4 2026 hat 14 Wochen (KW 40–53), Monatsgruppen nach dem Donnerstag', () => {
    const w = quarterWeeks(2026, 4);
    expect(w).toHaveLength(14);
    expect(w[0]).toEqual({ monday: '2026-09-28', week: 40, month: '2026-10-01' });
    expect(w.at(-1)).toEqual({ monday: '2026-12-28', week: 53, month: '2026-12-01' });
    expect(w.filter((x) => x.month === '2026-11-01').map((x) => x.week)).toEqual([45, 46, 47, 48]);
  });

  it('Q1 2027 beginnt mit KW 1', () => {
    const w = quarterWeeks(2027, 1);
    expect(w[0]!.week).toBe(1);
    expect(w[0]!.monday).toBe('2027-01-04');
    expect(w).toHaveLength(12);
    expect(() => quarterWeeks(2026, 5)).toThrow();
  });
});

describe('Quartalsplan – Farbe nach dem Text', () => {
  it('Abgabe grün, Abstimmen gelb, Urlaub blau, sonst Aufgabe', () => {
    expect(taskKind('26D030 Lph03 Abgabe')).toBe('delivery');
    expect(taskKind('26D050 abstimmen')).toBe('coordination');
    expect(taskKind('Abstimmung Statik')).toBe('coordination');
    expect(taskKind('Urlaub Schule')).toBe('vacation');
    expect(taskKind('25D052 Kostenberechnung mit ErJ')).toBe('task');
    expect(taskKind('Abgabe abstimmen')).toBe('delivery');
  });
});

describe('Quartalsplan – Fortschritt, Freigabe, Übertrag', () => {
  const base: TaskState = { week: d('2026-11-23'), progressPct: 40, status: 'open', previousPct: null };

  it('100 % meldet fertig, darunter wieder offen', () => {
    const s = setProgress(base, 100);
    expect(s).toMatchObject({ status: 'submitted', progressPct: 100, previousPct: 40 });
    expect(setProgress(s, 100).previousPct).toBe(40);
    expect(setProgress(s, 80)).toMatchObject({ status: 'open', progressPct: 80, previousPct: null });
    expect(() => setProgress(base, 101)).toThrow();
    expect(() => setProgress({ ...s, status: 'approved' }, 50)).toThrow();
  });

  it('Freigabe schließt ab, Ablehnung setzt zurück und holt vergangene Wochen in die laufende', () => {
    const s = setProgress(base, 100);
    expect(decideTask(s, true, d('2026-11-26')).status).toBe('approved');
    expect(decideTask(s, false, d('2026-11-26'))).toEqual({ week: '2026-11-23', progressPct: 40, status: 'open', previousPct: null });
    expect(decideTask(s, false, d('2026-12-09')).week).toBe('2026-12-07');
    expect(() => decideTask(base, true, d('2026-11-26'))).toThrow();
  });

  it('offene Aufgaben wandern in die laufende Woche, je verfehlter Woche ein Vermerk', () => {
    expect(carryOver(base, d('2026-11-29'))).toEqual({ week: '2026-11-23', missedWeeks: [] });
    expect(carryOver(base, d('2026-11-30'))).toEqual({ week: '2026-11-30', missedWeeks: ['2026-11-23'] });
    expect(carryOver(base, d('2026-12-16'))).toEqual({ week: '2026-12-14', missedWeeks: ['2026-11-23', '2026-11-30', '2026-12-07'] });
  });

  it('fertig gemeldete und freigegebene Aufgaben bleiben in ihrer Woche', () => {
    expect(carryOver({ ...base, status: 'submitted' }, d('2026-12-16')).missedWeeks).toEqual([]);
    expect(carryOver({ ...base, status: 'approved' }, d('2026-12-16')).week).toBe('2026-11-23');
  });

  it('Freigabe: Projektleiter, ohne Projekt Teamleiter, nie die eigene Aufgabe', () => {
    expect(taskApprover({ projectId: 'p', assigneeId: 'a', projectLeadId: 'pl', teamLeadId: 'tl' })).toBe('project_lead');
    expect(taskApprover({ projectId: null, assigneeId: 'a', projectLeadId: null, teamLeadId: 'tl' })).toBe('team_lead');
    expect(taskApprover({ projectId: 'p', assigneeId: 'pl', projectLeadId: 'pl', teamLeadId: 'tl' })).toBe('team_lead');
    expect(taskApprover({ projectId: null, assigneeId: 'tl', projectLeadId: null, teamLeadId: 'tl' })).toBe('management');
  });
});

describe('Quartalsplan – Zellen', () => {
  it('leere Wochen ab der laufenden Woche rot, ganz abwesend blau, vergangene neutral', () => {
    const today = d('2026-11-26');
    expect(cellTone({ tasks: 0, absentWorkdays: 0, workdays: 5, monday: d('2026-11-23'), today })).toBe('empty_due');
    expect(cellTone({ tasks: 0, absentWorkdays: 0, workdays: 5, monday: d('2026-11-16'), today })).toBe('empty');
    expect(cellTone({ tasks: 0, absentWorkdays: 5, workdays: 5, monday: d('2026-12-07'), today })).toBe('absent');
    expect(cellTone({ tasks: 0, absentWorkdays: 2, workdays: 5, monday: d('2026-12-07'), today })).toBe('empty_due');
    expect(cellTone({ tasks: 2, absentWorkdays: 0, workdays: 5, monday: d('2026-12-07'), today })).toBe('planned');
  });

  it('Abwesenheitstage Mo–Fr einer Woche', () => {
    expect(absenceWeekdays(d('2026-11-23'), d('2026-11-20'), d('2026-11-24'))).toEqual([0, 1]);
    expect(absenceWeekdays(d('2026-11-23'), d('2026-11-26'), d('2026-12-04'))).toEqual([3, 4]);
    expect(absenceWeekdays(d('2026-11-23'), d('2026-11-28'), d('2026-11-29'))).toEqual([]);
  });
});
