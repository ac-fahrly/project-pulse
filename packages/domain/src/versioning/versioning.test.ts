import { describe, expect, it } from 'vitest';
import { daysInclusive, isoDate, monthEnd, monthStart } from './dates';
import {
  assertCanAppendVersion,
  assertValidPeriods,
  assignmentAt,
  endBefore,
  periodAt,
  splitAssignments,
  VersioningError,
} from './versioning';

const d = isoDate;

describe('Grundregel 2: Versionierung „gültig ab“', () => {
  const teams = [
    { validFrom: d('2025-01-01'), teamId: 'A' },
    { validFrom: d('2026-07-01'), teamId: 'B' },
  ];

  it('liefert die am Datum gültige Zuordnung (2.1.1 Teamwechsel)', () => {
    expect(assignmentAt(teams, d('2024-12-31'))).toBeUndefined();
    expect(assignmentAt(teams, d('2026-06-30'))?.teamId).toBe('A');
    expect(assignmentAt(teams, d('2026-07-01'))?.teamId).toBe('B');
  });

  it('teilt einen Zeitraum taggenau nach Zuordnungen auf (3.1.1)', () => {
    const segs = splitAssignments(teams, d('2026-06-15'), d('2026-07-10'));
    expect(segs.map((s) => [s.from, s.to, s.value.teamId])).toEqual([
      ['2026-06-15', '2026-06-30', 'A'],
      ['2026-07-01', '2026-07-10', 'B'],
    ]);
    expect(segs.reduce((n, s) => n + daysInclusive(s.from, s.to), 0)).toBe(26);
  });

  it('findet den gültigen Zeitraum und erkennt Überschneidungen (2.1.2)', () => {
    const periods = [
      { validFrom: d('2025-01-01'), validTo: d('2025-12-31'), hours: 40 },
      { validFrom: d('2026-01-01'), validTo: null, hours: 32 },
    ];
    expect(periodAt(periods, d('2025-06-01'))?.hours).toBe(40);
    expect(periodAt(periods, d('2030-01-01'))?.hours).toBe(32);
    expect(() => assertValidPeriods(periods)).not.toThrow();
    expect(() =>
      assertValidPeriods([...periods, { validFrom: d('2025-12-01'), validTo: d('2026-01-31') }]),
    ).toThrow(VersioningError);
  });

  it('erlaubt neue Versionen nur nach der letzten und nicht in gesperrte Zeiträume (F8)', () => {
    expect(() => assertCanAppendVersion(teams, d('2026-12-01'), d('2026-10-31'))).not.toThrow();
    expect(() => assertCanAppendVersion(teams, d('2026-07-01'), null)).toThrow(/nach der letzten Version/);
    expect(() => assertCanAppendVersion(teams, d('2026-10-15'), d('2026-10-31'))).toThrow(/freigegeben/);
  });

  it('beendet den laufenden Zeitraum am Vortag des neuen', () => {
    expect(endBefore({ validFrom: d('2026-01-01'), validTo: null }, d('2026-08-01'))).toBe('2026-07-31');
  });

  it('Monatsgrenzen', () => {
    expect(monthStart(d('2026-02-17'))).toBe('2026-02-01');
    expect(monthEnd(d('2028-02-03'))).toBe('2028-02-29');
    expect(() => isoDate('2026-02-30')).toThrow(RangeError);
  });
});
