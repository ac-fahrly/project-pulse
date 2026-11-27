import { describe, expect, it } from 'vitest';
import type { IsoDate } from '../versioning/dates';
import { datevBuchungsstapel, datevTaxKey, payrollCsv, taxSplit, toLatin1, travelExportErrors, type TravelExportSettings } from './export';

const s: TravelExportSettings = {
  consultantNo: '1234567',
  clientNo: '10001',
  accountLength: 4,
  accounts: { km: '1111', km_company: '2222', ticket: '3333', hotel: '4444', per_diem: '5555', flat: '6666', quantity: '7777' },
  offsetAccount: '8888',
  payrollTaxFree: '700',
  payrollTaxable: '701',
};

describe('6.4 Erstattung und Export (Punkt 5b)', () => {
  it('fehlende Angaben je Exportart (keine Vorbelegung der Konten)', () => {
    expect(travelExportErrors(null, 'payroll')).toHaveLength(2);
    expect(travelExportErrors({}, 'datev').length).toBeGreaterThanOrEqual(5);
    expect(travelExportErrors(s, 'datev')).toEqual([]);
    expect(travelExportErrors({ ...s, accounts: { km: '1111' } }, 'datev', ['km', 'ticket'])).toEqual(['Aufwandskonto für „Ticket“ fehlt.']);
  });

  it('steuerpflichtig nur der Kilometersatz über 0,30 €; Pauschalen und Belege steuerfrei', () => {
    expect(taxSplit({ kind: 'km', reimburseCents: 3000, km: 100 })).toEqual({ taxFreeCents: 3000, taxableCents: 0 });
    expect(taxSplit({ kind: 'km', reimburseCents: 3500, km: 100 })).toEqual({ taxFreeCents: 3000, taxableCents: 500 });
    expect(taxSplit({ kind: 'per_diem', reimburseCents: 2800 })).toEqual({ taxFreeCents: 2800, taxableCents: 0 });
    expect(taxSplit({ kind: 'km', reimburseCents: 0, km: 100 })).toEqual({ taxFreeCents: 0, taxableCents: 0 });
  });

  it('Lohn-CSV: je Mitarbeiter und Monat summiert, getrennt nach Lohnart', () => {
    const csv = payrollCsv(
      [
        { personnelNo: '42', name: 'Neumann, Jonas', month: '2026-03-01' as IsoDate, taxFreeCents: 5000, taxableCents: 0 },
        { personnelNo: '42', name: 'Neumann, Jonas', month: '2026-03-01' as IsoDate, taxFreeCents: 1000, taxableCents: 250 },
      ],
      s,
    );
    expect(csv.split('\r\n')).toEqual(['Personalnummer;Name;Monat;Lohnart;Betrag;steuerpflichtig', '42;"Neumann, Jonas";03/2026;700;60,00;nein', '42;"Neumann, Jonas";03/2026;701;2,50;ja', '']);
  });

  it('DATEV-Buchungsstapel: EXTF-Kopf, Spalten, Buchung Aufwand an Gegenkonto mit BU-Schlüssel', () => {
    const out = datevBuchungsstapel(
      [
        { date: '2026-03-04' as IsoDate, amountCents: 11_900, vatRatePct: '19', costKey: 'ticket', text: 'Bahn "zurück" Freising', receipt: 'RK-JN-20260304' },
        { date: '2026-03-03' as IsoDate, amountCents: 0, vatRatePct: 0, costKey: 'km_company', text: 'Firmenwagen', receipt: 'x' },
      ],
      s,
      { createdAt: new Date('2026-03-10T08:00:00Z'), from: '2026-03-01' as IsoDate, to: '2026-03-31' as IsoDate, title: 'Reisekosten 03/2026' },
    ).split('\r\n');
    expect(out[0]!.startsWith('"EXTF";700;21;"Buchungsstapel";13;20260310080000000;')).toBe(true);
    expect(out[0]).toContain(';1234567;10001;20260101;4;20260301;20260331;"Reisekosten 03/2026"');
    expect(out[1]!.split(';')[0]).toBe('Umsatz (ohne Soll/Haben-Kz)');
    expect(out[2]).toBe('119,00;"S";"EUR";;;;3333;8888;"9";0403;"RK-JN-20260304";;;"Bahn ""zurück"" Freising"');
    expect(out).toHaveLength(4);
    expect(datevTaxKey('7')).toBe('8');
    expect([...toLatin1('ä€✓')]).toEqual([0xe4, 0x80, 0x3f]);
  });
});
