/**
 * Geld und Zahlen (Grundregel 3, Kap. 2.2).
 * Beträge sind ganzzahlige Cent. Kosten sind negativ, Erlöse positiv.
 * Zwischenrechnungen laufen über Decimal; gerundet wird kaufmännisch (half-up) erst am Rundungspunkt.
 */
import Decimal from 'decimal.js';

export type Cents = number & { readonly __brand: 'Cents' };
export type Minutes = number & { readonly __brand: 'Minutes' };

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export { D as Decimal };
export type DecimalValue = Decimal;

function assertSafeInteger(value: number, what: string): void {
  if (!Number.isSafeInteger(value)) throw new RangeError(`${what} muss eine ganze Zahl sein: ${value}`);
}

export function cents(value: number): Cents {
  assertSafeInteger(value, 'Centbetrag');
  return value as Cents;
}

export function minutes(value: number): Minutes {
  assertSafeInteger(value, 'Minutenwert');
  return value as Minutes;
}

/** Rundet einen Euro- oder Centwert kaufmännisch auf ganze Cent. */
export function roundToCents(valueInCents: Decimal.Value): Cents {
  return cents(new D(valueInCents).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber());
}

/** Wandelt einen Euro-Text oder -Decimal („55,71“, „1.152.000,00“, 55.71) exakt in Cent. */
export function eurosToCents(euros: string | Decimal): Cents {
  const normalized = typeof euros === 'string' ? euros.trim().replace(/\./g, '').replace(',', '.') : euros;
  return roundToCents(new D(normalized).times(100));
}

export function centsToDecimalEuros(value: Cents): Decimal {
  return new D(value).dividedBy(100);
}

export function sumCents(values: readonly Cents[]): Cents {
  let total = 0;
  for (const v of values) total += v;
  return cents(total);
}

export const isCost = (value: Cents): boolean => value < 0;
export const isRevenue = (value: Cents): boolean => value > 0;

/** Kosten werden immer negativ gespeichert (2.2). */
export function asCost(amountAbs: Cents): Cents {
  return cents(-Math.abs(amountAbs));
}

/** Erlöse werden immer positiv gespeichert (2.2). */
export function asRevenue(amountAbs: Cents): Cents {
  return cents(Math.abs(amountAbs));
}

const eurFormatter = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
export function formatEuro(value: Cents): string {
  return eurFormatter.format(centsToDecimalEuros(value).toNumber());
}

export function formatHours(value: Minutes, mode: 'decimal' | 'hhmm' = 'decimal'): string {
  if (mode === 'hhmm') {
    const sign = value < 0 ? '−' : '';
    const abs = Math.abs(value);
    return `${sign}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, '0')}`;
  }
  return new D(value).dividedBy(60).toDecimalPlaces(2).toNumber().toLocaleString('de-DE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
