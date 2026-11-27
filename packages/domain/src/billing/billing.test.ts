import { describe, expect, it } from 'vitest';
import { isoDate } from '../versioning/dates';
import {
  baseRateMissing,
  billableNotInvoiced,
  cumulativeLines,
  defaultInterest,
  dueDate,
  addendumNumber,
  canChangeAddendumStatus,
  formatInvoiceNumber,
  invoiceNumberPatternError,
  invoiceNumberResetsYearly,
  retentionFor,
  grossOf,
  halfYearStart,
  invoiceTotals,
  isBlocked,
  nextDunningLevel,
  openAmount,
  paymentMonth,
  revenueByPhase,
  vatDueMonth,
  vatRateFor,
  vatModesFor,
  vatCountryOf,
  retaxationCents,
  payableOf,
  netShareOf,
  documentStatus,
  withDunningDays,
  DEFAULT_DUNNING_LEVELS,
} from './billing';
import type { IsoDate } from '../versioning/dates';

const d = isoDate;

describe('7.1 Rechnungsbeträge (kumulierte Abschläge, Entscheidung Phase 7)', () => {
  it('Abschlag = Leistungsstand kumuliert − bisher abgerechnet je Phase', () => {
    const r = cumulativeLines('progress', [
      { phaseId: 'LP2', agreedFeeCents: 2_940_000, previousCents: 2_940_000, cumulativeCents: 2_940_000 },
      { phaseId: 'LP3', agreedFeeCents: 6_300_000, previousCents: 3_000_000, cumulativeCents: 5_000_000 },
    ]);
    expect(r.errors).toEqual([]);
    expect(r.lines).toEqual([{ phaseId: 'LP3', cumulativeCents: 5_000_000, previousCents: 3_000_000, netCents: 2_000_000 }]);
  });

  it('Prüfungen: nicht über Honorar, nicht unter bisher abgerechnet', () => {
    expect(cumulativeLines('progress', [{ phaseId: 'x', agreedFeeCents: 100, previousCents: 0, cumulativeCents: 101 }]).errors).toHaveLength(1);
    expect(cumulativeLines('progress', [{ phaseId: 'x', agreedFeeCents: 100, previousCents: 50, cumulativeCents: 40 }]).errors).toHaveLength(1);
  });

  it('Schlussrechnung: vereinbartes Honorar − alle Abschläge', () => {
    const r = cumulativeLines('final', [{ phaseId: 'x', agreedFeeCents: 10_000, previousCents: 7_000, cumulativeCents: 0 }]);
    expect(r.lines[0]).toMatchObject({ cumulativeCents: 10_000, netCents: 3_000 });
  });

  it('USt je Rechnung kaufmännisch gerundet; Fälligkeit; Nummer', () => {
    expect(invoiceTotals([100_001, 50_000], '19')).toEqual({ netCents: 150_001, vatCents: 28_500, grossCents: 178_501 });
    expect(dueDate(d('2026-11-24'), 30)).toBe('2026-12-24');
    expect(formatInvoiceNumber('RE-{JJJJ}-{NNNN}', { year: 2026, month: 11, value: 7 })).toBe('RE-2026-0007');
  });
});

describe('7.2 Erlösbuchung auf Phasen (F6)', () => {
  it('Zeilen mit Phase direkt, ohne Phase anteilig nach vereinbartem Honorar', () => {
    const r = revenueByPhase(
      [
        { phaseId: 'A', netCents: 1000 },
        { phaseId: null, netCents: 300 },
      ],
      [
        { phaseId: 'A', agreedFeeCents: 2000 },
        { phaseId: 'B', agreedFeeCents: 1000 },
      ],
    );
    expect(r).toEqual([
      { phaseId: 'A', netCents: 1200 },
      { phaseId: 'B', netCents: 100 },
    ]);
  });

  it('ohne Phasen bleibt der Erlös auf dem Projekt', () => {
    expect(revenueByPhase([{ phaseId: null, netCents: 500 }], [])).toEqual([{ phaseId: null, netCents: 500 }]);
  });
});

describe('7.3 Offene Posten', () => {
  it('Teilzahlung bleibt offen, Skonto und Einbehalt werden ausgebucht', () => {
    expect(openAmount(119_000, [{ amountCents: 50_000, differenceCents: 0 }])).toBe(69_000);
    expect(openAmount(119_000, [{ amountCents: 116_620, differenceCents: 2_380 }])).toBe(0);
  });
});

describe('7.4 Mahnwesen', () => {
  it('Stufen nach Abstand (5 Tage Verzug – Entscheidung Phase 7 –, dann 14, 14, 10 Tage), nach der letzten keine weitere', () => {
    expect(nextDunningLevel(d('2026-11-01'), null, d('2026-11-05'))).toBeNull();
    expect(nextDunningLevel(d('2026-11-01'), null, d('2026-11-06'))!.level).toBe(1);
    expect(nextDunningLevel(d('2026-11-01'), { level: 1, date: d('2026-11-08') }, d('2026-11-21'))).toBeNull();
    expect(nextDunningLevel(d('2026-11-01'), { level: 1, date: d('2026-11-08') }, d('2026-11-22'))!.level).toBe(2);
    expect(nextDunningLevel(d('2026-11-01'), { level: 4, date: d('2026-11-08') }, d('2027-01-01'))).toBeNull();
  });

  it('Basiszinssatz: Halbjahr und Pflege-Regel (Verwaltung jedes Halbjahr)', () => {
    expect(halfYearStart(d('2026-11-24'))).toBe('2026-07-01');
    expect(halfYearStart(d('2026-06-30'))).toBe('2026-01-01');
    expect(baseRateMissing([{ validFrom: '2026-01-01' }], d('2026-11-24'))).toBe(true);
    expect(baseRateMissing([{ validFrom: '2026-07-01' }], d('2026-11-24'))).toBe(false);
  });

  it('Mahnsperre je Rechnung oder Auftraggeber, mit Ablaufdatum', () => {
    const blocks = [{ invoiceId: null, addressId: 'K', until: d('2026-12-31') }];
    expect(isBlocked(blocks, 'R', 'K', d('2026-11-24'))).toBe(true);
    expect(isBlocked(blocks, 'R', 'K', d('2027-01-01'))).toBe(false);
    expect(isBlocked(blocks, 'R', 'X', d('2026-11-24'))).toBe(false);
  });

  it('§ 288 BGB: 10.000 € offen, 30 Tage, Basiszins 1,27 % + 9 Punkte = 84,41 €', () => {
    const r = defaultInterest(1_000_000, d('2026-10-01'), d('2026-10-31'), [{ validFrom: d('2025-07-01'), ratePct: '1.27' }], 9);
    expect(r).toMatchObject({ interestCents: 8441, days: 30 });
  });

  it('Wechsel des Basiszinssatzes im Zeitraum', () => {
    const r = defaultInterest(1_000_000, d('2025-06-20'), d('2025-07-10'), [{ validFrom: d('2025-01-01'), ratePct: '2.27' }, { validFrom: d('2025-07-01'), ratePct: '1.27' }], 5);
    expect(r.periods.map((p) => [p.ratePct, p.days])).toEqual([['7.27', 10], ['6.27', 10]]);
  });
});

describe('9.3 Warnung „Leistung nicht abgerechnet“', () => {
  it('über 10.000 € oder länger als 30 Tage', () => {
    expect(billableNotInvoiced(1_000_001, d('2026-11-20'), d('2026-11-24'))).toBe(true);
    expect(billableNotInvoiced(500_000, d('2026-10-20'), d('2026-11-24'))).toBe(true);
    expect(billableNotInvoiced(500_000, d('2026-11-01'), d('2026-11-24'))).toBe(false);
    expect(billableNotInvoiced(0, d('2026-01-01'), d('2026-11-24'))).toBe(false);
  });
});

describe('9.4 Liquidität: Umsatzsteuer und Zahlungen', () => {
  it('Zahllast fällig am 10. des Folgemonats bzw. nach dem Quartal; Dauerfristverlängerung + 1 Monat', () => {
    expect(vatDueMonth(d('2026-11-01'), { taxation: 'accrual', period: 'month', extension: false })).toBe('2026-12-01');
    expect(vatDueMonth(d('2026-11-01'), { taxation: 'accrual', period: 'month', extension: true })).toBe('2027-01-01');
    expect(vatDueMonth(d('2026-11-01'), { taxation: 'accrual', period: 'quarter', extension: false })).toBe('2027-01-01');
  });

  it('Brutto und Zahlungsmonat', () => {
    expect(grossOf(10_000, '19')).toBe(11_900);
    expect(paymentMonth(d('2026-11-01'), 30)).toBe('2026-12-01');
    expect(paymentMonth(d('2026-11-01'), 45)).toBe('2027-01-01');
  });
});

describe('7.1 Rechnungsnummer aus Muster (Präfix + Nummer + Suffix)', () => {
  it('Variablen Jahr, Monat, OE; Stellen der laufenden Nummer', () => {
    expect(formatInvoiceNumber('AR{JJ}{MM}-{NNNNN}/{OE}', { year: 2026, month: 3, value: 42, unitCode: 'LE' })).toBe('AR2603-00042/LE');
    expect(invoiceNumberPatternError('RE-{JJJJ}')).toMatch(/laufende Nummer/);
    expect(invoiceNumberPatternError('RE-{XY}-{NNN}')).toMatch(/Unbekannte/);
    expect(invoiceNumberPatternError('RE-{JJJJ}-{NNNN}')).toBeNull();
    expect(invoiceNumberResetsYearly('RE-{NNNN}')).toBe(false);
    expect(invoiceNumberResetsYearly('RE-{JJ}-{NNNN}')).toBe(true);
  });
});

describe('7.1 Sicherheitseinbehalt mit Auflösung in der Schlussrechnung (Beispiel der Funktionsbeschreibung)', () => {
  it('10 % der Leistung brutto kumuliert: TR1 18.000, TR2 9.000, TR3 4.500, SR 3.500 Zahlbetrag', () => {
    const steps = [
      { cum: 2_000_000, gross: 2_000_000, final: false },
      { cum: 3_000_000, gross: 1_000_000, final: false },
      { cum: 3_500_000, gross: 500_000, final: false },
      { cum: 3_500_000, gross: 0, final: true },
    ];
    let prev = 0;
    const pay: number[] = [];
    for (const st of steps) {
      const r = retentionFor({ mode: 'cumulative', pct: '10', flatCents: 0, final: st.final, cumulativeGrossCents: st.cum, invoiceGrossCents: st.gross, previousRetentionCents: prev });
      prev += r;
      pay.push(st.gross - r);
    }
    expect(pay).toEqual([1_800_000, 900_000, 450_000, 350_000]);
    expect(prev).toBe(0);
  });

  it('vom Rechnungsbetrag, pauschal, kein Einbehalt', () => {
    expect(retentionFor({ mode: 'invoice', pct: '5', flatCents: 0, final: false, cumulativeGrossCents: 0, invoiceGrossCents: 100_000, previousRetentionCents: 0 })).toBe(5_000);
    expect(retentionFor({ mode: 'flat', pct: '0', flatCents: 500_000, final: false, cumulativeGrossCents: 300_000, invoiceGrossCents: 300_000, previousRetentionCents: 0 })).toBe(300_000);
    expect(retentionFor({ mode: 'flat', pct: '0', flatCents: 500_000, final: false, cumulativeGrossCents: 900_000, invoiceGrossCents: 600_000, previousRetentionCents: 300_000 })).toBe(200_000);
    expect(retentionFor({ mode: 'none', pct: '0', flatCents: 0, final: false, cumulativeGrossCents: 1, invoiceGrossCents: 1, previousRetentionCents: 0 })).toBe(0);
  });
});

describe('4.3 Nachträge: Nummer und Status', () => {
  it('fortlaufend je Projekt, Status endgültig nach Beauftragung', () => {
    expect(addendumNumber('2026-002', 1)).toBe('2026-002-N01');
    expect(canChangeAddendumStatus('draft', 'sent')).toBe(true);
    expect(canChangeAddendumStatus('sent', 'commissioned')).toBe(true);
    expect(canChangeAddendumStatus('commissioned', 'withdrawn')).toBe(false);
    expect(canChangeAddendumStatus('rejected', 'draft')).toBe(true);
  });
});

describe('7.1/7.3 Spec-Update 25.11.2026, Stufe 3b', () => {
  const rates = [
    { country: 'DE', kind: 'standard' as const, validFrom: '2007-01-01' as IsoDate, ratePct: '19' },
    { country: 'DE', kind: 'standard' as const, validFrom: '2020-07-01' as IsoDate, ratePct: '16' },
    { country: 'DE', kind: 'standard' as const, validFrom: '2021-01-01' as IsoDate, ratePct: '19' },
    { country: 'DE', kind: 'reduced' as const, validFrom: '2020-07-01' as IsoDate, ratePct: '5' },
  ];
  it('USt-Satz nach Leistungszeitraum (Ende), 0 % und fester Satz', () => {
    expect(vatRateFor(rates, 'standard', '2020-12-31' as IsoDate, '19')).toBe('16');
    expect(vatRateFor(rates, 'standard', '2021-01-01' as IsoDate, '19')).toBe('19');
    expect(vatRateFor(rates, 'reduced', '2020-08-01' as IsoDate, '7')).toBe('5');
    expect(vatRateFor(rates, 'zero', '2026-01-01' as IsoDate, '19')).toBe('0');
    expect(vatRateFor(rates, 'manual', '2026-01-01' as IsoDate, '10.7')).toBe('10.7');
  });

  it('Stufe 4b: Sätze je Land (Sitz des Mandanten, am Projekt umstellbar), zweiter ermäßigter Satz', () => {
    const all = [
      ...rates,
      { country: 'PL', kind: 'standard' as const, validFrom: '2011-01-01' as IsoDate, ratePct: '23' },
      { country: 'PL', kind: 'reduced' as const, validFrom: '2011-01-01' as IsoDate, ratePct: '8' },
      { country: 'PL', kind: 'reduced2' as const, validFrom: '2011-01-01' as IsoDate, ratePct: '5' },
    ];
    expect(vatCountryOf(null, 'PL')).toBe('PL');
    expect(vatCountryOf('DE', 'PL')).toBe('DE');
    expect(vatRateFor(all, 'standard', '2026-01-01' as IsoDate, '19', 'PL')).toBe('23');
    expect(vatRateFor(all, 'reduced2', '2026-01-01' as IsoDate, '19', 'PL')).toBe('5');
    // ohne Satz für das Land gilt der feste Satz
    expect(vatRateFor(all, 'reduced2', '2026-01-01' as IsoDate, '7', 'DE')).toBe('7');
    expect(vatModesFor(all, 'DE')).toEqual(['standard', 'reduced', 'zero', 'manual']);
    expect(vatModesFor(all, 'PL')).toEqual(['standard', 'reduced', 'reduced2', 'zero', 'manual']);
  });

  it('Nachversteuerung bei Satzänderung: Vorrechnungen mit dem neuen Satz', () => {
    expect(retaxationCents([{ netCents: 100_000, ratePct: '16' }], '19')).toBe(3_000);
    expect(retaxationCents([{ netCents: 100_000, ratePct: '19' }], '16')).toBe(-3_000);
    expect(retaxationCents([{ netCents: 100_000, ratePct: '19' }], '19')).toBe(0);
  });

  it('Zahlbetrag mit Einbehalt, Brutto-Zu-/Abschlägen und durchlaufenden Posten; Nettoanteil eines Ausfalls', () => {
    expect(payableOf({ grossCents: 119_000, retentionCents: 11_900, grossAdjustmentCents: -10_000, passThroughCents: 2_500 })).toBe(99_600);
    expect(netShareOf(119_000, '19')).toBe(100_000);
  });

  it('Rechnungsstatus: Storno vor Ausfall vor Inkasso vor Mahnstufe vor Zahlungsstand', () => {
    const base = { kind: 'progress', status: 'released', paymentStatus: 'open' as const, openCents: 100, writeOffCents: 0, collection: false, dunningLevel: 0 };
    expect(documentStatus(base)).toBe('open');
    expect(documentStatus({ ...base, dunningLevel: 2 })).toBe('dunning_1');
    expect(documentStatus({ ...base, dunningLevel: 2, collection: true })).toBe('collection');
    expect(documentStatus({ ...base, writeOffCents: 50 })).toBe('write_off_partial');
    expect(documentStatus({ ...base, writeOffCents: 100, openCents: 0 })).toBe('write_off');
    expect(documentStatus({ ...base, status: 'cancelled' })).toBe('cancelled');
    expect(documentStatus({ ...base, kind: 'partial_cancellation' })).toBe('settled');
    expect(withDunningDays(DEFAULT_DUNNING_LEVELS, 3).every((l) => l.daysAfterPrevious === 3)).toBe(true);
  });
});
