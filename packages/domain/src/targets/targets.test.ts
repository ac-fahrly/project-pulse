import { describe, expect, it } from 'vitest';
import { Decimal } from '../money/money';
import type { WeekMinutes } from '../master/employment';
import { isoDate } from '../versioning/dates';
import { monthFte, targetFte, type FteEmployee } from './fte';
import {
  acquisitionNeed,
  adjustmentCauses,
  forecastHorizon,
  forecastMissing,
  monthlyTargetCents,
  monthsOfYear,
  nextQuarterMonths,
  officeKpis,
  planActual,
  plannedFeeInYear,
  quarterStart,
  targetLight,
  versionAt,
  weightedOfferVolume,
  type PlanActualMonth,
} from './targets';

const d = isoDate;
const FULL: WeekMinutes = [480, 480, 480, 480, 480, 0, 0];
const HALF: WeekMinutes = [240, 240, 240, 240, 240, 0, 0];
const std = () => 2400;

describe('3.1.3 Ziel-FTE', () => {
  it('Beispiel: Team A 6, Team B 4 operative FTE, Verwaltung 2 Overhead-FTE → 7,2 und 4,8', () => {
    expect(targetFte(new Decimal(6), new Decimal(10), new Decimal(2)).toString()).toBe('7.2');
    expect(targetFte(new Decimal(4), new Decimal(10), new Decimal(2)).toString()).toBe('4.8');
  });

  it('Teamziele bei 160.000 € Umsatz je FTE: 1.152.000 € und 768.000 € (Summe der Monatsziele)', () => {
    const year = (fte: string) => monthsOfYear(2027).reduce((s) => s + monthlyTargetCents(16_000_000, new Decimal(fte)), 0);
    expect(year('7.2')).toBe(115_200_000);
    expect(year('4.8')).toBe(76_800_000);
  });

  it('ohne operative FTE in der OE kein Overhead-Anteil', () => {
    expect(targetFte(new Decimal(0), new Decimal(0), new Decimal(2)).toString()).toBe('0');
  });
});

describe('3.1.1/3.1.2 FTE je Team und Monat (taggenau)', () => {
  const teams = [
    { id: 'A', orgUnitId: 'M', isOverhead: false },
    { id: 'B', orgUnitId: 'M', isOverhead: false },
    { id: 'V', orgUnitId: 'M', isOverhead: true },
    { id: 'L', orgUnitId: 'L', isOverhead: false },
  ];
  const emp = (id: string, team: string, countsAs: 'operative' | 'overhead' | 'none' = 'operative', week = FULL, from = '2020-01-01', to: string | null = null): FteEmployee => ({
    employeeId: id,
    periods: [{ validFrom: d(from), validTo: to ? d(to) : null, weekMinutes: week, countsAs }],
    teams: [{ validFrom: d('2020-01-01'), teamId: team }],
  });

  it('Overhead der OE nur auf Teams derselben OE, im Verhältnis der operativen FTE', () => {
    const r = monthFte(d('2027-01-01'), [emp('a1', 'A'), emp('a2', 'A'), emp('a3', 'A'), emp('b1', 'B'), emp('b2', 'B', 'operative', FULL), emp('v1', 'V', 'overhead'), emp('l1', 'L')], teams, std);
    const t = (id: string) => r.teams.find((x) => x.teamId === id)!;
    expect(t('A').operativeFte.toString()).toBe('3');
    expect(t('A').targetFte.toString()).toBe('3.6');
    expect(t('B').targetFte.toString()).toBe('2.4');
    expect(t('V').targetFte.toString()).toBe('0');
    expect(t('L').targetFte.toString()).toBe('1');
  });

  it('Teilzeit anteilig, Eintritt taggenau (Monatsdurchschnitt), „zählt nicht“ ohne FTE', () => {
    const r = monthFte(d('2027-04-01'), [emp('h', 'A', 'operative', HALF), emp('n', 'A', 'operative', FULL, '2027-04-16'), emp('p', 'A', 'none')], teams, std);
    // 0,5 + 1 × 15/30
    expect(r.teams.find((x) => x.teamId === 'A')!.operativeFte.toString()).toBe('1');
    expect(r.teams.find((x) => x.teamId === 'A')!.composition).toEqual({ h: '0.5', n: '0.5' });
  });

  it('Teamwechsel zur Monatsmitte teilt die FTE auf beide Teams', () => {
    const e: FteEmployee = { employeeId: 'w', periods: [{ validFrom: d('2020-01-01'), validTo: null, weekMinutes: FULL, countsAs: 'operative' }], teams: [{ validFrom: d('2020-01-01'), teamId: 'A' }, { validFrom: d('2027-06-16'), teamId: 'B' }] };
    const r = monthFte(d('2027-06-01'), [e], teams, std);
    expect(r.teams.find((x) => x.teamId === 'A')!.operativeFte.toString()).toBe('0.5');
    expect(r.teams.find((x) => x.teamId === 'B')!.operativeFte.toString()).toBe('0.5');
  });
});

describe('3.4 Ursachen automatischer Anpassungen', () => {
  it('Eintritt, Austritt, Teamwechsel, Arbeitszeit, Overhead', () => {
    expect(adjustmentCauses({ a: '1' }, { a: '1', n: '0.5' }, new Set(['a']), new Set(['a', 'n']))).toEqual([{ cause: 'entry', employeeId: 'n' }]);
    expect(adjustmentCauses({ a: '1', x: '1' }, { a: '1' }, new Set(['a', 'x']), new Set(['a']))).toEqual([{ cause: 'exit', employeeId: 'x' }]);
    expect(adjustmentCauses({ a: '1' }, { a: '1', w: '1' }, new Set(['a', 'w']), new Set(['a', 'w']))).toEqual([{ cause: 'team_change', employeeId: 'w' }]);
    expect(adjustmentCauses({ a: '1' }, { a: '0.8' }, new Set(['a']), new Set(['a']))).toEqual([{ cause: 'work_time', employeeId: 'a' }]);
    expect(adjustmentCauses({ a: '1' }, { a: '1' }, new Set(['a']), new Set(['a']))).toEqual([{ cause: 'overhead', employeeId: null }]);
  });
});

describe('3.3 Akquisebedarf (Entscheidung Phase 6: Reserve zeitanteilig, Forecast geht vor)', () => {
  it('Reserve linear bis Projektende; ohne Ende ganz im Jahr', () => {
    // 24 Monate Jan 2027 – Dez 2028 → die Hälfte im Jahr 2027
    expect(plannedFeeInYear({ reserveCents: 2_400_000, endDate: d('2028-12-31'), forecast: {} }, 2027, d('2027-01-01'))).toBe(1_200_000);
    expect(plannedFeeInYear({ reserveCents: 2_400_000, endDate: null, forecast: {} }, 2027, d('2027-01-01'))).toBe(2_400_000);
  });

  it('Forecast-Monate zählen mit ihrem Betrag, der Rest verteilt sich danach', () => {
    // Q1 Forecast 300.000; Rest 2.100.000 über Apr 2027 – Dez 2028 (21 Monate) → 9 Monate in 2027
    expect(plannedFeeInYear({ reserveCents: 2_400_000, endDate: d('2028-12-31'), forecast: { '2027-01-01': 100_000, '2027-02-01': 100_000, '2027-03-01': 100_000 } }, 2027, d('2027-01-01'))).toBe(300_000 + 900_000);
  });

  it('Bedarf = Umsatzziel − geplant, je FTE über die Ziel-FTE', () => {
    expect(acquisitionNeed(115_200_000, 75_200_000, new Decimal('7.2'))).toEqual({ needCents: 40_000_000, perFteCents: 5_555_556 });
    expect(acquisitionNeed(1000, 5000, new Decimal(1)).needCents).toBe(0);
  });
});

describe('5.6 Forecast: Quartale und Fassungen', () => {
  it('Horizont: laufender Monat bis Ende des Folgequartals', () => {
    expect(quarterStart(d('2026-11-24'))).toBe('2026-10-01');
    expect(nextQuarterMonths(d('2026-11-24'))).toEqual(['2027-01-01', '2027-02-01', '2027-03-01']);
    expect(forecastHorizon(d('2026-11-24'))).toEqual(['2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01', '2027-03-01']);
  });

  it('„Forecast fehlt“ ab 10 Tagen vor Quartalsende', () => {
    expect(forecastMissing(d('2026-12-20'), false)).toBe(false);
    expect(forecastMissing(d('2026-12-21'), false)).toBe(true);
    expect(forecastMissing(d('2026-12-21'), true)).toBe(false);
  });

  it('Fassung zum Stichtag', () => {
    const v = [{ createdOn: d('2026-09-25'), lines: {} }, { createdOn: d('2026-10-20'), lines: {} }];
    expect(versionAt(v, d('2026-10-01'))!.createdOn).toBe('2026-09-25');
    expect(versionAt(v, d('2026-09-01'))).toBeNull();
  });
});

describe('8.5 Plan-Ist-Vergleiche', () => {
  const months: PlanActualMonth[] = monthsOfYear(2026).map((m, i) => ({
    month: m,
    targetCents: 100,
    actualCents: i < 10 ? 90 : i === 10 ? 50 : 0,
    forecastCents: i >= 10 ? 120 : null,
    forecastAtQuarterStartCents: i >= 6 && i < 10 ? 100 : null,
  }));

  it('Zielabweichung kumuliert, Forecastabweichung gegen Fassung zum Quartalsbeginn, Zielerwartung', () => {
    const r = planActual(months, d('2026-11-24'));
    expect(r.targetToDate).toBe(1100);
    expect(r.actualToDate).toBe(950);
    expect(r.targetDeviation).toEqual({ cents: -150, pct: '-13.6' });
    // Juli–Oktober: Ist 4 × 90 gegen Forecast 4 × 100
    expect(r.forecastDeviation).toEqual({ cents: -40, pct: '-10' });
    // Ist Jan–Okt 900 + Forecast Nov 120 + Dez 120
    expect(r.projection).toBe(1140);
    expect(r.expectation).toEqual({ cents: -60, pct: '-5' });
  });

  it('Auftragseingang nur gegen das Ziel (ohne Forecast)', () => {
    const r = planActual(months, d('2026-11-24'), { withForecast: false });
    expect(r.forecastDeviation).toBeNull();
    expect(r.projection).toBe(900 + 100 + 100);
  });

  it('Ampel: grün ab 0 %, rot unter −10 % (Entscheidung Phase 6)', () => {
    expect(targetLight({ cents: 0, pct: '0' })).toBe('green');
    expect(targetLight({ cents: -5, pct: '-10' })).toBe('yellow');
    expect(targetLight({ cents: -5, pct: '-10.1' })).toBe('red');
    expect(targetLight({ cents: 0, pct: null })).toBe('none');
  });
});

describe('8.4 Bürokennzahlen', () => {
  it('Quoten aus den Basisgrößen', () => {
    const k = officeKpis({
      orderIntakeCents: 1_000_000,
      revenueCents: 2_000_000,
      paymentsCents: 1_500_000,
      payoutsCents: -1_200_000,
      totalCostsCents: -1_800_000,
      laborCostsCents: -1_200_000,
      directCostsCents: -900_000,
      subcontractorCostsCents: -100_000,
      earnedValueChangeCents: 0,
      projectMinutes: 600 * 60,
      totalMinutes: 800 * 60,
      fte: new Decimal(4),
      decidedOffers: 4,
      wonOffers: 3,
    });
    expect(k).toMatchObject({
      orderIntakePerFte: 250_000,
      hitRatePct: '75',
      revenuePerFte: 500_000,
      officeResultCents: 200_000,
      returnOnSalesPct: '10',
      laborCostRatioPct: '66.7',
      overheadFactor: '2',
      avgOfficeRateCents: 2833,
      projectSharePct: '75',
      cashflowCents: 300_000,
      cashflowPerFte: 75_000,
    });
  });

  it('ohne Umsatz (bis Phase 7) keine umsatzbezogenen Kennzahlen', () => {
    const k = officeKpis({ orderIntakeCents: 0, revenueCents: null, paymentsCents: null, payoutsCents: null, totalCostsCents: -1, laborCostsCents: -1, directCostsCents: -1, subcontractorCostsCents: 0, earnedValueChangeCents: null, projectMinutes: 0, totalMinutes: 0, fte: new Decimal(0), decidedOffers: 0, wonOffers: 0 });
    expect(k.revenuePerFte).toBeNull();
    expect(k.officeResultCents).toBeNull();
    expect(k.hitRatePct).toBeNull();
  });
});

describe('4.2.3 Angebotsverfolgung', () => {
  it('gewichtetes Angebotsvolumen', () => {
    expect(weightedOfferVolume([{ amountCents: 10_000_000, probabilityPct: 30 }, { amountCents: 5_000_000, probabilityPct: '10' }])).toBe(3_500_000);
  });
});
