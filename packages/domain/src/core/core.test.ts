import { describe, expect, it } from 'vitest';
import { Decimal } from '../money/money';
import { isoDate, type IsoDate } from '../versioning/dates';
import { closingChecks, hoursTrafficLight, phaseWarnings, projectKpis } from './kpis';
import { employeeCostRate, officeShareCents, projectHourlyRate, RateBook, valueEntry, windowMonths, type EmployeeProfile } from './rates';

const d = isoDate;
const d_ = isoDate;
const h = (hours: number) => hours * 60;

describe('8.1 Interner Projektstundensatz', () => {
  // Pflicht-Testfall aus der Spezifikation (3 Monate)
  const example = {
    grossCents: 750_000,
    socialCents: 210_000,
    projectMinutes: h(384),
    overheadMinutes: h(96),
    materialCents: 2_000_000,
    overheadSalaryCents: 2_006_400,
    totalProjectMinutes: h(1305),
  };

  it('Beispiel: 15,63 + 3,91 + 5,47 + 30,70 = 55,71 €/h (Terme einzeln gerundet, F1)', () => {
    const r = projectHourlyRate(example)!;
    expect(r.projectSharePct).toBe('80');
    expect(r.terms).toEqual({ grossProject: 1563, grossOverhead: 391, social: 547, office: 3070 });
    expect(r.projectRateCents).toBe(5571);
  });

  it('Mitarbeiterkostensatz (F3) = (G + S) / (P + Gemeinstunden) = 20,00 €/h', () => {
    expect(projectHourlyRate(example)!.employeeCostRateCents).toBe(2000);
    expect(employeeCostRate(750_000, 210_000, h(480))).toBe(2000);
    expect(employeeCostRate(1, 1, 0)).toBeNull();
  });

  it('ohne Projektstunden kein Projektstundensatz', () => {
    expect(projectHourlyRate({ ...example, projectMinutes: 0 })).toBeNull();
    expect(projectHourlyRate({ ...example, totalProjectMinutes: 0 })).toBeNull();
  });

  it('Sach- und Overhead-Anteil je Projektstunde (letzter Term, auch Zuschlag freier Mitarbeiter)', () => {
    expect(officeShareCents(2_000_000, 2_006_400, h(1305))).toBe(3070);
    expect(officeShareCents(1000, 0, 0)).toBe(0);
  });

  it('Fenster M−3 … M−1 (F4)', () => {
    expect(windowMonths(d('2026-03-15'), 3)).toEqual(['2025-12-01', '2026-01-01', '2026-02-01']);
  });
});

/* Satzbuch mit zwei Mitarbeitern, einer Overhead-Kraft und einem freien Mitarbeiter --------------- */

const months = ['2026-01-01', '2026-02-01', '2026-03-01'] as IsoDate[];
function profile(id: string, over: Partial<EmployeeProfile> = {}): EmployeeProfile {
  return {
    employeeId: id,
    firstMonth: d('2025-01-01'),
    kindAt: () => 'operative',
    orgUnitAt: () => 'oe1',
    manualRateAt: () => null,
    freelancerRateAt: () => null,
    ...over,
  };
}
function book() {
  const data = months.flatMap((m) => [
    { employeeId: 'A', month: m, projectMinutes: h(128), overheadMinutes: h(32), grossCents: 250_000, socialCents: 70_000 },
    { employeeId: 'B', month: m, projectMinutes: h(0), overheadMinutes: h(0), grossCents: 0, socialCents: 0 },
    { employeeId: 'NEW', month: m, projectMinutes: h(100), overheadMinutes: h(20), grossCents: 300_000, socialCents: 60_000 },
  ]);
  const office = months.map((m) => ({ month: m, materialCents: 666_667, overheadSalaryCents: 668_800, totalProjectMinutes: h(435) }));
  return new RateBook(data, office, [
    profile('A'),
    profile('B'),
    profile('NEW', { firstMonth: d('2026-03-01') }),
    profile('M', { manualRateAt: (kind) => (kind === 'project' ? 7000 : null) }),
    profile('OH', { kindAt: () => 'overhead' }),
    profile('FM', { kindAt: () => 'freelancer', freelancerRateAt: () => ({ rateCents: 4500, addOverheadShare: true }) }),
    profile('FM2', { kindAt: () => 'freelancer', freelancerRateAt: () => ({ rateCents: 4500, addOverheadShare: false }) }),
  ]);
}

describe('2.1.4/8.2 Wirksamer Satz und Bewertung der Stunden', () => {
  it('berechneter Satz aus den drei Vormonaten entspricht dem Pflichtbeispiel', () => {
    const b = book();
    expect(b.effective('A', 'project', d('2026-04-01'))).toEqual({ rateCents: 5571, source: 'calculated' });
    expect(b.effective('A', 'employee_cost', d('2026-04-01'))).toEqual({ rateCents: 2000, source: 'calculated' });
  });

  it('manueller Satz geht vor', () => {
    expect(book().effective('M', 'project', d('2026-04-01'))).toEqual({ rateCents: 7000, source: 'manual' });
  });

  it('frühestens ab dem 2. Beschäftigungsmonat; vorher Durchschnitt der OE', () => {
    const b = book();
    expect(b.derivation('NEW', d('2026-03-01'))).toBeNull();
    expect(b.effective('NEW', 'project', d('2026-03-01')).source).toBe('org_unit_average');
    expect(b.derivation('NEW', d('2026-04-01'))).not.toBeNull();
  });

  it('ohne eigene Stunden: Durchschnitt der OE (F4)', () => {
    const r = book().effective('B', 'project', d('2026-04-01'));
    expect(r.source).toBe('org_unit_average');
    expect(r.rateCents).toBeGreaterThan(0);
  });

  it('nur Monate mit erfassten Zeiten zählen im Fenster (Entscheidung Phase 5)', () => {
    const data = [
      ...months.map((m) => ({ employeeId: 'GAP', month: m, projectMinutes: 0, overheadMinutes: 0, grossCents: 250_000, socialCents: 70_000 })),
    ];
    data[1] = { ...data[1]!, projectMinutes: h(128), overheadMinutes: h(32) };
    const office = months.map((m) => ({ month: m, materialCents: 666_667, overheadSalaryCents: 668_800, totalProjectMinutes: h(435) }));
    const b = new RateBook(data, office, [profile('GAP')]);
    const d = b.derivation('GAP', d_('2026-04-01'))!;
    // nur Februar: 2.500 € Gehalt auf 128 Projekt- und 32 Gemeinstunden
    expect(d.inputs).toMatchObject({ grossCents: 250_000, projectMinutes: h(128), overheadMinutes: h(32), totalProjectMinutes: h(1305) });
    expect(d.projectRateCents).toBe(5571);
  });

  it('kein Satz bestimmbar: Stunden als „Satz fehlt“ markiert, nicht still mit 0 € bewertet', () => {
    const b = new RateBook([], [], [profile('X', { firstMonth: d_('2026-04-01') })]);
    expect(valueEntry(b, { employeeId: 'X', date: d_('2026-04-10'), minutes: h(8), projectId: 'p', projectKind: 'project' })).toMatchObject({ source: 'missing', amountCents: 0 });
  });

  it('Overhead-Mitarbeiter: kein Projektstundensatz, Projektstunden nicht bewertet (Entscheidung Phase 5)', () => {
    const b = book();
    expect(b.effective('OH', 'project', d('2026-04-01'))).toEqual({ rateCents: null, source: 'none' });
    expect(valueEntry(b, { employeeId: 'OH', date: d('2026-04-10'), minutes: h(8), projectId: 'p', projectKind: 'project' }).amountCents).toBe(0);
  });

  it('Projektstunde × Projektstundensatz, Gemeinzeit × Mitarbeiterkostensatz; Kosten negativ', () => {
    const b = book();
    expect(valueEntry(b, { employeeId: 'A', date: d('2026-04-10'), minutes: h(8), projectId: 'p', projectKind: 'project' })).toMatchObject({
      rateCents: 5571,
      rateKind: 'project',
      amountCents: -44568,
    });
    expect(valueEntry(b, { employeeId: 'A', date: d('2026-04-10'), minutes: 90, projectId: 'g', projectKind: 'overhead' })).toMatchObject({
      rateCents: 2000,
      rateKind: 'employee_cost',
      amountCents: -3000,
    });
  });

  it('Überstundenausgleich und „Kind krank“ kosten nichts', () => {
    expect(valueEntry(book(), { employeeId: 'A', date: d('2026-04-10'), minutes: h(8), projectId: 'u', projectKind: 'unvalued' }).amountCents).toBe(0);
  });

  it('freie Mitarbeiter: vereinbarter Satz + Sach-/Overhead-Anteil, Zuschlag abschaltbar (2.1.1)', () => {
    const b = book();
    expect(valueEntry(b, { employeeId: 'FM', date: d('2026-04-10'), minutes: h(1), projectId: 'p', projectKind: 'project' }).rateCents).toBe(4500 + 3070);
    expect(valueEntry(b, { employeeId: 'FM2', date: d('2026-04-10'), minutes: h(1), projectId: 'p', projectKind: 'project' }).rateCents).toBe(4500);
    expect(valueEntry(b, { employeeId: 'FM', date: d('2026-04-10'), minutes: h(1), projectId: 'g', projectKind: 'overhead' }).rateCents).toBe(4500);
  });

  it('freie Mitarbeiter: wirksamer Satz = vereinbarter Satz, keine Herleitung', () => {
    const b = book();
    expect(b.effective('FM', 'project', d('2026-04-01'))).toEqual({ rateCents: 4500 + 3070, source: 'freelancer' });
    expect(b.effective('FM', 'employee_cost', d('2026-04-01'))).toEqual({ rateCents: 4500, source: 'freelancer' });
    expect(b.derivation('FM', d('2026-04-01'))).toBeNull();
  });
});

describe('8.3 Projektkennzahlen und Prognosen', () => {
  const base = {
    agreedFeeCents: 10_000_000,
    billedCents: 3_000_000,
    planMinutes: h(1000),
    actualMinutes: h(500),
    progressPct: new Decimal(40),
    personnelCostCents: -2_500_000,
    directCostCents: -500_000,
  };

  it('rechnet alle Kennzahlen mit Vorzeichen (Kosten negativ)', () => {
    const k = projectKpis(base);
    expect(k.costSumCents).toBe(-3_000_000);
    expect(k.earnedValueCents).toBe(4_000_000);
    expect(k.billingPct).toBe('30');
    expect(k.billableCents).toBe(1_000_000);
    expect(k.orderReserveCents).toBe(7_000_000);
    expect(k.hoursForecastMinutes).toBe(h(1250));
    expect(k.hoursReserveMinutes).toBe(h(-250));
    expect(k.costForecastCents).toBe(-7_500_000);
    expect(k.resultForecastCents).toBe(2_500_000);
    expect(k.resultCurrentCents).toBe(0);
    expect(k.costReserveCents).toBe(7_000_000);
    expect(k.progressResultCents).toBe(1_000_000);
    expect(k.hoursPct).toBe('50');
    expect(k.progressResultPct).toBe('-10');
    expect(k.profitabilityCurrentPct).toBe('0');
    expect(k.profitabilityForecastPct).toBe('25');
  });

  it('ohne Fortschritt keine Prognosen, ohne Rechnungen keine Rentabilität aktuell', () => {
    const k = projectKpis({ ...base, progressPct: null, billedCents: 0 });
    expect(k.hoursForecastMinutes).toBeNull();
    expect(k.costForecastCents).toBeNull();
    expect(k.earnedValueCents).toBeNull();
    expect(k.profitabilityCurrentPct).toBeNull();
    expect(k.resultCurrentCents).toBe(-3_000_000);
  });
});

describe('9.3 Ampel und aktive Warnungen', () => {
  it('Ampel kalkulierte vs. geleistete Stunden (Standard 80/100 %)', () => {
    expect(hoursTrafficLight(h(70), h(100))).toBe('green');
    expect(hoursTrafficLight(h(80), h(100))).toBe('yellow');
    expect(hoursTrafficLight(h(100), h(100))).toBe('red');
    expect(hoursTrafficLight(h(5), 0)).toBe('red');
    expect(hoursTrafficLight(0, 0)).toBe('none');
    expect(hoursTrafficLight(h(85), h(100), 90, 110)).toBe('green');
  });

  const today = d('2026-11-24');
  const w = (over: Partial<Parameters<typeof phaseWarnings>[0]>) =>
    phaseWarnings({ planMinutes: h(100), actualMinutes: h(50), progressPct: new Decimal(50), progressDate: d('2026-11-20'), firstEntryDate: d('2026-10-01'), lastEntryDate: d('2026-11-23'), ...over }, today);

  it('keine Warnung im Plan', () => expect(w({})).toEqual([]));
  it('Stundenreserve negativ', () => expect(w({ actualMinutes: h(60) })).toEqual(['hours_reserve_negative']));
  it('Budget verbraucht: ≥ 80 % Stunden bei Fortschritt unter 80 %', () =>
    expect(w({ actualMinutes: h(80), progressPct: new Decimal(79) })).toEqual(['hours_reserve_negative', 'budget_consumed']));
  it('Stunden ohne Budget', () => expect(w({ planMinutes: 0 })).toEqual(['hours_without_budget']));
  it('Fortschritt veraltet nur, wenn seitdem gebucht wurde', () => {
    expect(w({ progressDate: d('2026-10-01') })).toEqual(['progress_stale']);
    expect(w({ progressDate: d('2026-10-01'), lastEntryDate: d('2026-09-30') })).toEqual([]);
    expect(w({ progressDate: null, progressPct: null, firstEntryDate: d('2026-11-01') })).toEqual([]);
    expect(w({ progressDate: null, progressPct: null, firstEntryDate: d('2026-10-01') })).toEqual(['progress_stale']);
  });

  it('Projektabschluss-Prüfung: offene Punkte; Rechnungen/NU noch nicht prüfbar', () => {
    const c = closingChecks({ finalInvoiceIssued: null, openItems: null, subcontractorsSettled: null, progressPct: new Decimal(90), openTimesheets: 2 });
    expect(c.filter((x) => x.ok === false).map((x) => x.key)).toEqual(['progress', 'timesheets']);
    expect(c.filter((x) => x.ok === null)).toHaveLength(3);
  });
});

describe('Leistungsstand monatlich (Phase 8 / Punkt 2)', () => {
  it('fehlt ab dem 6., wenn seit Beginn des Vormonats keiner erfasst wurde', async () => {
    const { performanceMissing } = await import('./kpis');
    expect(performanceMissing(d('2026-10-31'), d('2026-11-24'))).toBe(false);
    expect(performanceMissing(d('2026-09-30'), d('2026-11-24'))).toBe(true);
    expect(performanceMissing(d('2026-09-30'), d('2026-11-05'))).toBe(false);
    expect(performanceMissing(null, d('2026-01-06'))).toBe(true);
    expect(performanceMissing(d('2025-12-15'), d('2026-01-06'))).toBe(false);
  });
});
