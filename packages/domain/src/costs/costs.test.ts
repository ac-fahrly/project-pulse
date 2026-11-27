import { describe, expect, it } from 'vitest';
import { isoDate } from '../versioning/dates';
import { allocate, recurrenceDates, salaryPostings, splitByPercent, spreadOverPeriod } from './costs';

const d = isoDate;

describe('6.3 Kostenbuchung: Verteilung ohne Rundungsverlust', () => {
  it('Rest geht an den letzten Teil', () => {
    expect(allocate(1000, [1, 1, 1])).toEqual([333, 333, 334]);
    expect(splitByPercent(10_000, ['33.33', '33.33', '33.34'])).toEqual([3333, 3333, 3334]);
    expect(() => splitByPercent(10_000, ['50', '40'])).toThrow(/100 %/);
  });

  it('Bezugszeitraum: Jahresmiete monatlich, täglich anteilig, vierteljährlich (2.2)', () => {
    const monthly = spreadOverPeriod(-1_200_000, d('2026-01-01'), d('2026-12-31'), 'monthly');
    expect(monthly).toHaveLength(12);
    expect(monthly.every((m) => m.amountCents === -100_000)).toBe(true);
    expect(spreadOverPeriod(-3100, d('2026-01-15'), d('2026-02-14'), 'daily')).toEqual([
      { month: '2026-01-01', amountCents: -1700 },
      { month: '2026-02-01', amountCents: -1400 },
    ]);
    expect(spreadOverPeriod(-400, d('2026-01-01'), d('2026-12-31'), 'quarterly').map((m) => m.month)).toEqual([
      '2026-01-01',
      '2026-04-01',
      '2026-07-01',
      '2026-10-01',
    ]);
  });

  it('Wiederholung bleibt am Monatsende', () => {
    expect(recurrenceDates(d('2026-01-31'), 'monthly', d('2026-04-30'))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
    expect(recurrenceDates(d('2026-01-15'), 'quarterly', d('2026-12-31'))).toHaveLength(4);
  });
});

describe('2.1.3 Lohnkosten als Buchung je Monat', () => {
  it('angebrochene Monate anteilig nach Kalendertagen, Kosten negativ', () => {
    const p = salaryPostings(
      [{ validFrom: d('2026-01-15'), validTo: null, grossMonthlyCents: 310_000, employerSocialMonthlyCents: 62_000 }],
      d('2026-02-01'),
    );
    expect(p).toEqual([
      { month: '2026-01-01', component: 'gross', amountCents: -170_000 },
      { month: '2026-01-01', component: 'employer_social', amountCents: -34_000 },
      { month: '2026-02-01', component: 'gross', amountCents: -310_000 },
      { month: '2026-02-01', component: 'employer_social', amountCents: -62_000 },
    ]);
  });
});
