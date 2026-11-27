import { describe, expect, it } from 'vitest';
import { asCost, asRevenue, cents, eurosToCents, formatEuro, formatHours, minutes, roundToCents, sumCents } from './money';

describe('Grundregel 3 / 2.2 Geld als Integer-Cent', () => {
  it('rundet kaufmännisch (half-up) auf Cent', () => {
    expect(roundToCents('1562.5')).toBe(1563);
    expect(roundToCents('-1562.5')).toBe(-1563);
    expect(roundToCents('1562.49')).toBe(1562);
  });

  it('wandelt deutsche Eurotexte exakt um, ohne Float-Fehler', () => {
    expect(eurosToCents('55,71')).toBe(5571);
    expect(eurosToCents('1.152.000,00')).toBe(115_200_000);
    expect(eurosToCents('0,1')).toBe(10);
  });

  it('lehnt Nicht-Ganzzahlen als Cent oder Minuten ab', () => {
    expect(() => cents(0.1 + 0.2)).toThrow(RangeError);
    expect(() => minutes(1.5)).toThrow(RangeError);
  });

  it('Kosten negativ, Erlöse positiv (2.2)', () => {
    expect(asCost(cents(500))).toBe(-500);
    expect(asCost(cents(-500))).toBe(-500);
    expect(asRevenue(cents(-500))).toBe(500);
    expect(sumCents([asRevenue(cents(1000)), asCost(cents(400))])).toBe(600);
  });

  it('formatiert deutsch', () => {
    expect(formatEuro(cents(115_200_000)).replace(/\s/g, ' ')).toBe('1.152.000,00 €');
    expect(formatHours(minutes(90))).toBe('1,50');
    expect(formatHours(minutes(90), 'hhmm')).toBe('1:30');
  });
});
