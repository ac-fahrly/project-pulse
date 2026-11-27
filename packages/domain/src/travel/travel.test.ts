import { describe, expect, it } from 'vitest';
import type { IsoDate } from '../versioning/dates';
import {
  canChangeTravelStatus,
  DOMESTIC_TRAVEL_RATE,
  kmOf,
  parseTravelRateCsv,
  perDiemAmount,
  perDiemDays,
  travelItemAmounts,
  travelItemErrors,
  travelPostings,
  type TravelRateRow,
} from './travel';

const rates: TravelRateRow[] = [DOMESTIC_TRAVEL_RATE, { country: 'PL', validFrom: '2025-01-01' as IsoDate, fullDayCents: 3000, partialDayCents: 2000, overnightCents: 5000 }];
const d = (s: string) => s as IsoDate;
const none = { breakfast: false, lunch: false, dinner: false };

describe('6.4 Verpflegungspauschalen', () => {
  it('eintägig: nur bei mehr als 8 Stunden Abwesenheit (Teilpauschale)', () => {
    expect(perDiemDays({ departure: '2026-03-02T07:00', return: '2026-03-02T15:00', country: 'DE' }, rates).days).toEqual([]);
    expect(perDiemDays({ departure: '2026-03-02T07:00', return: '2026-03-02T15:01', country: 'DE' }, rates).days).toEqual([{ date: '2026-03-02', kind: 'partial', baseCents: 1400 }]);
  });

  it('mehrtägig: An- und Abreisetag Teilpauschale, dazwischen volle Pauschale; Satz des Ziellandes', () => {
    const r = perDiemDays({ departure: '2026-03-02T18:00', return: '2026-03-05T10:00', country: 'PL' }, rates);
    expect(r.missingRate).toBe(false);
    expect(r.days.map((x) => [x.date, x.kind, x.baseCents])).toEqual([
      ['2026-03-02', 'partial', 2000],
      ['2026-03-03', 'full', 3000],
      ['2026-03-04', 'full', 3000],
      ['2026-03-05', 'partial', 2000],
    ]);
    // Land ohne Satz: gemeldet, nicht stillschweigend mit Inland
    expect(perDiemDays({ departure: '2026-03-02T06:00', return: '2026-03-03T20:00', country: 'FR' }, rates).missingRate).toBe(true);
  });

  it('gestellte Mahlzeiten kürzen vom 24-Stunden-Satz: Frühstück 20 %, Mittag/Abend je 40 %, nie unter 0', () => {
    expect(perDiemAmount({ date: d('2026-03-03'), baseCents: 2800 }, { breakfast: true, lunch: false, dinner: false }, rates, 'DE')).toBe(2240);
    expect(perDiemAmount({ date: d('2026-03-03'), baseCents: 2800 }, { breakfast: true, lunch: true, dinner: false }, rates, 'DE')).toBe(1120);
    // Abreisetag 14 € mit Frühstück: 14 − 5,60
    expect(perDiemAmount({ date: d('2026-03-05'), baseCents: 1400 }, { breakfast: true, lunch: false, dinner: false }, rates, 'DE')).toBe(840);
    expect(perDiemAmount({ date: d('2026-03-05'), baseCents: 1400 }, { breakfast: true, lunch: true, dinner: true }, rates, 'DE')).toBe(0);
    expect(perDiemAmount({ date: d('2026-03-05'), baseCents: 1400 }, none, rates, 'DE')).toBe(1400);
  });
});

describe('6.4 Beträge je Position', () => {
  it('Kilometer: aus Kilometerstand oder Eingabe × Fahrzeugsatz (Vorgabe 0,30 €); Firmenwagen ohne Erstattung', () => {
    expect(kmOf({ kmStart: 10_000, kmEnd: 10_123, km: 5 })).toBe(123);
    expect(travelItemAmounts({ kind: 'km', date: d('2026-03-02'), km: 123 }, { vehicleKind: 'private' })).toEqual({ grossCents: 3690, netCents: 3690, reimburseCents: 3690 });
    expect(travelItemAmounts({ kind: 'km', date: d('2026-03-02'), km: 100 }, { vehicleKind: 'company', kmRateCents: 45 })).toEqual({ grossCents: 4500, netCents: 4500, reimburseCents: 0 });
    expect(travelItemErrors({ kind: 'km', date: d('2026-03-02'), kmStart: 200, kmEnd: 100 }, { vehicleKind: 'private' })[0]).toContain('Kilometerstand');
    expect(travelItemErrors({ kind: 'km', date: d('2026-03-02'), km: 10 }, {})).toEqual(['Bitte ein Fahrzeug wählen.']);
  });

  it('Ticket mit USt: Erstattung brutto, Kosten netto; mengenbezogen; Übernachtungspauschale', () => {
    expect(travelItemAmounts({ kind: 'ticket', date: d('2026-03-02'), amountCents: 11_900, vatRatePct: '19' })).toEqual({ grossCents: 11_900, netCents: 10_000, reimburseCents: 11_900 });
    expect(travelItemAmounts({ kind: 'quantity', date: d('2026-03-02'), quantity: '2.5', unitPriceCents: 399 }).grossCents).toBe(998);
    expect(travelItemAmounts({ kind: 'hotel', date: d('2026-03-02'), overnightFlat: true, amountCents: 99_999, vatRatePct: '7' }, { overnightCents: 2000 })).toEqual({ grossCents: 2000, netCents: 2000, reimburseCents: 2000 });
    expect(travelItemErrors({ kind: 'quantity', date: d('2026-03-02'), quantity: 0, unitPriceCents: 100 })).toHaveLength(1);
  });

  it('Buchungen: Kosten auf die Kostenstelle; Firmenwagen entlastet die OE in gleicher Höhe', () => {
    const p = travelPostings([
      { itemId: 'a', date: d('2026-03-02'), costKey: 'ticket', netCents: 10_000, center: { projectId: 'P', phaseId: 'X' }, employeeOrgUnitId: 'OE' },
      { itemId: 'b', date: d('2026-03-02'), costKey: 'km_company', netCents: 4_500, center: { projectId: 'P', phaseId: null }, employeeOrgUnitId: 'OE' },
      { itemId: 'c', date: d('2026-03-02'), costKey: 'per_diem', netCents: 0, center: { orgUnitId: 'OE' }, employeeOrgUnitId: 'OE' },
    ]);
    expect(p.map((x) => [x.itemId, x.amountCents, x.projectId ?? x.orgUnitId])).toEqual([
      ['a', -10_000, 'P'],
      ['b', -4_500, 'P'],
      ['b', 4_500, 'OE'],
    ]);
  });

  it('Ablauf: Entwurf → eingereicht → freigegeben → erstattet; Rückgabe nur aus „eingereicht“', () => {
    expect(canChangeTravelStatus('draft', 'submitted')).toBe(true);
    expect(canChangeTravelStatus('draft', 'approved')).toBe(false);
    expect(canChangeTravelStatus('submitted', 'returned')).toBe(true);
    expect(canChangeTravelStatus('approved', 'returned')).toBe(false);
    expect(canChangeTravelStatus('approved', 'reimbursed')).toBe(true);
  });

  it('Länderliste aus CSV (BMF-Tabelle): Kopfzeile, deutsches Datum und Beträge, Fehler je Zeile', () => {
    const r = parseTravelRateCsv([
      ['Land', 'gültig ab', '24 h', 'An/Ab', 'Übernachtung'],
      ['PL', '01.01.2026', '29,00', '20,00', '1.050,00'],
      ['at', '2026-01-01', '35', '23,00', ''],
      ['XYZ', '2026-01-01', '1', '1', '1'],
      ['FR', '2026-13-01x', '1', '1', '1'],
    ]);
    expect(r.rates).toEqual([
      { country: 'PL', validFrom: '2026-01-01', fullDayCents: 2900, partialDayCents: 2000, overnightCents: 105_000 },
      { country: 'AT', validFrom: '2026-01-01', fullDayCents: 3500, partialDayCents: 2300, overnightCents: 0 },
    ]);
    expect(r.errors.map((e) => e.line)).toEqual([4, 5]);
  });
});
