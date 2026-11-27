/**
 * Versionierte Zeiträume (Grundregel 2, F8): neue Version nur nach der letzten und nicht in gesperrte Zeiträume;
 * die laufende Version wird am Vortag beendet. Korrektur: nur noch nicht begonnene letzte Versionen löschen.
 */
import { addDays, assertCanAppendVersion, isoDate, VersioningError, type IsoDate } from '@pulse/domain';
import { HttpError } from '../context';

export interface PeriodRow {
  id: string;
  validFrom: string;
  validTo: string | null;
}

function sorted<T extends PeriodRow>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1));
}

/** Prüft die neue Version und liefert ggf. die zu beendende laufende Version mit neuem Ende. */
export function planAppend(
  rows: readonly PeriodRow[],
  validFrom: IsoDate,
  validTo: IsoDate | null,
  locked: IsoDate | null,
): { end?: { id: string; validTo: IsoDate } } {
  if (validTo !== null && validTo < validFrom) throw new HttpError(400, 'validation', 'Das Ende liegt vor dem Beginn.');
  try {
    assertCanAppendVersion(rows.map((r) => ({ validFrom: isoDate(r.validFrom) })), validFrom, locked);
  } catch (e) {
    if (e instanceof VersioningError) throw new HttpError(409, e.code, e.message);
    throw e;
  }
  const latest = sorted(rows).at(-1);
  if (latest && (latest.validTo === null || latest.validTo >= validFrom)) {
    return { end: { id: latest.id, validTo: addDays(validFrom, -1) } };
  }
  return {};
}

/** Ende eines Zeitraums setzen (z. B. Austritt) – nicht vor dem Beginn und nicht in gesperrte Zeiträume. */
export function planEnd(row: PeriodRow, validTo: IsoDate, locked: IsoDate | null, rows: readonly PeriodRow[]): void {
  if (validTo < row.validFrom) throw new HttpError(400, 'validation', 'Das Ende liegt vor dem Beginn.');
  const effectiveOld = row.validTo ?? '9999-12-31';
  const earliestChanged = validTo < effectiveOld ? addDays(validTo, 1) : effectiveOld;
  if (locked !== null && earliestChanged <= locked) {
    throw new HttpError(409, 'in_locked_period', `Der Zeitraum bis ${locked} ist gesperrt.`);
  }
  const next = sorted(rows).find((r) => r.validFrom > row.validFrom);
  if (next && validTo >= next.validFrom) throw new HttpError(409, 'overlap', 'Das Ende überschneidet den folgenden Zeitraum.');
}

/** Löschen nur für die letzte, noch nicht begonnene Version; die vorige wird wieder geöffnet, wenn sie direkt anschloss. */
export function planRemove(rows: readonly PeriodRow[], id: string, today: IsoDate): { reopenId?: string } {
  const list = sorted(rows);
  const idx = list.findIndex((r) => r.id === id);
  if (idx < 0) throw new HttpError(404, 'not_found', 'Eintrag nicht gefunden.');
  const row = list[idx]!;
  if (idx !== list.length - 1) throw new HttpError(409, 'not_latest', 'Nur die jüngste Version kann gelöscht werden.');
  if (row.validFrom <= today) throw new HttpError(409, 'in_past', 'Bereits begonnene Versionen bleiben erhalten (Grundregel 2).');
  const prev = list[idx - 1];
  if (prev && prev.validTo === addDays(isoDate(row.validFrom), -1)) return { reopenId: prev.id };
  return {};
}
