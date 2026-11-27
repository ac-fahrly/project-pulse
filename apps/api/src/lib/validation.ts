import { isoDate, isValidHolidayRegion } from '@pulse/domain';
import { z } from 'zod';
import { HttpError } from '../context';

/** 'YYYY-MM-DD' als gültiges Kalenderdatum */
export const zDate = z.string().refine((v) => {
  try {
    isoDate(v);
    return true;
  } catch {
    return false;
  }
}, 'Ungültiges Datum');

/** Freitext: leer → null */
export const zText = (max = 500) =>
  z
    .string()
    .max(max)
    .transform((v) => (v.trim() === '' ? null : v.trim()))
    .nullable()
    .optional();

/** Passwort im Betrieb (AUTH_MODE=password): mindestens 10 Zeichen */
export const zPassword = z.string().min(10, 'Das Passwort braucht mindestens 10 Zeichen.').max(200);

export const zName = (max = 200) => z.string().trim().min(1, 'Pflichtfeld').max(max);
export const zId = z.uuid();
export const zCents = z.number().int().min(0).max(1_000_000_000);

export const IdParams = z.object({ id: z.uuid() });

/**
 * Teil-Update: nur die im Body tatsächlich gesendeten Felder übernehmen. Zod 4 setzt bei `.partial()` sonst die
 * Vorgabewerte (`.default()`) fehlender Felder ein und würde gespeicherte Werte überschreiben.
 */
export function sentFields<T extends Record<string, unknown>>(parsed: T, raw: unknown): Partial<T> {
  return Object.fromEntries(Object.entries(parsed).filter(([k]) => raw !== null && typeof raw === 'object' && k in raw)) as Partial<T>;
}

export function assertHolidayRegion(country: string | null | undefined, region: string | null | undefined): void {
  if (!country) {
    if (region) throw new HttpError(400, 'validation', 'Region ohne Land ist nicht möglich.');
    return;
  }
  if (!isValidHolidayRegion(country, region ?? null)) {
    throw new HttpError(400, 'validation', `Unbekannte Feiertagsregion ${country}${region ? `-${region}` : ''}.`);
  }
}

/** PostgreSQL-Fehler (von Drizzle verpackt) in verständliche 409-Meldungen übersetzen. */
export function conflictFrom(error: unknown, messages: Record<string, string>): never {
  const cause = (error as { cause?: { constraint?: string; code?: string } }).cause;
  const constraint = cause?.constraint;
  if (constraint && messages[constraint]) throw new HttpError(409, 'conflict', messages[constraint]);
  if (cause?.code === '23503') throw new HttpError(409, 'in_use', 'Der Eintrag wird noch verwendet.');
  if (cause?.code === '23505') throw new HttpError(409, 'conflict', 'Ein Eintrag mit diesem Wert existiert bereits.');
  if (cause?.code === '23P01') throw new HttpError(409, 'overlap', 'Der Zeitraum überschneidet sich mit einem bestehenden.');
  throw error;
}
