import { describe, expect, it } from 'vitest';
import { centsToInput, fmtDate, fmtHours, parseEuro, parseHours } from './format';

describe('Eingaben und Anzeige (11.1, Grundregel 3)', () => {
  it('Eurobeträge exakt in Cent', () => {
    expect(parseEuro('55,71')).toBe(5571);
    expect(parseEuro('1.152.000,00')).toBe(115_200_000);
    expect(parseEuro('6200')).toBe(620_000);
    expect(parseEuro('12,345')).toBeNull();
    expect(parseEuro('abc')).toBeNull();
    expect(centsToInput(5571)).toBe('55,71');
  });

  it('Stunden als Dezimal oder hh:mm', () => {
    expect(parseHours('7,5')).toBe(450);
    expect(parseHours('7:30')).toBe(450);
    expect(parseHours('')).toBe(0);
    expect(parseHours('25')).toBeNull();
    expect(fmtHours(450)).toBe('7,5');
  });

  it('Datum deutsch', () => {
    expect(fmtDate('2026-07-01')).toBe('01.07.2026');
    expect(fmtDate(null)).toBe('—');
  });
});
