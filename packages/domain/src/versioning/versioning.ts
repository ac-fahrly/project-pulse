/**
 * Versionierung „gültig ab“ (Grundregel 2, Zuordnungsregeln im Überblick, 2.1.1, 2.1.2, 4.1).
 * Zwei Muster (docs/datamodel.md §0.2):
 *  - Zuordnung: nur validFrom; die nächste Zeile beendet die vorige (Team, Projektleiter, Teamleiter).
 *  - Zeitraum: validFrom + validTo (inklusive, null = offen) (Beschäftigungszeitraum, Gehalt, Stundensätze).
 * Änderungen erzeugen neue Versionen; die Vergangenheit bleibt unverändert.
 */
import { addDays, type IsoDate } from './dates';

export interface Assignment {
  validFrom: IsoDate;
}

export interface Period {
  validFrom: IsoDate;
  validTo: IsoDate | null;
}

export interface Segment<T> {
  from: IsoDate;
  to: IsoDate;
  value: T;
}

function byValidFrom<T extends Assignment>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a.validFrom < b.validFrom ? -1 : a.validFrom > b.validFrom ? 1 : 0));
}

/** Die am Datum gültige Zuordnung (größtes validFrom ≤ date). */
export function assignmentAt<T extends Assignment>(rows: readonly T[], date: IsoDate): T | undefined {
  let found: T | undefined;
  for (const row of byValidFrom(rows)) {
    if (row.validFrom <= date) found = row;
    else break;
  }
  return found;
}

/** Der am Datum gültige Zeitraum. */
export function periodAt<T extends Period>(rows: readonly T[], date: IsoDate): T | undefined {
  return rows.find((p) => p.validFrom <= date && (p.validTo === null || date <= p.validTo));
}

export function periodsOverlap(a: Period, b: Period): boolean {
  const aEnd = a.validTo ?? '9999-12-31';
  const bEnd = b.validTo ?? '9999-12-31';
  return a.validFrom <= bEnd && b.validFrom <= aEnd;
}

export function assertValidPeriods(rows: readonly Period[]): void {
  for (const p of rows) {
    if (p.validTo !== null && p.validTo < p.validFrom) {
      throw new VersioningError('period_end_before_start', `Zeitraum endet vor seinem Beginn (${p.validFrom} – ${p.validTo}).`);
    }
  }
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      if (periodsOverlap(rows[i]!, rows[j]!)) {
        throw new VersioningError('period_overlap', 'Zeiträume dürfen sich nicht überschneiden.');
      }
    }
  }
}

/**
 * Zerlegt [from, to] in Abschnitte gleicher Zuordnung (z. B. für taggenaue FTE, 3.1.1).
 * Tage ohne gültige Zuordnung fehlen im Ergebnis.
 */
export function splitAssignments<T extends Assignment>(
  rows: readonly T[],
  from: IsoDate,
  to: IsoDate,
): Segment<T>[] {
  const sorted = byValidFrom(rows);
  const segments: Segment<T>[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const row = sorted[i]!;
    const next = sorted[i + 1];
    const segFrom = row.validFrom > from ? row.validFrom : from;
    const rowEnd = next ? addDays(next.validFrom, -1) : to;
    const segTo = rowEnd < to ? rowEnd : to;
    if (segFrom <= segTo) segments.push({ from: segFrom, to: segTo, value: row });
  }
  return segments;
}

export class VersioningError extends Error {
  constructor(
    readonly code:
      | 'period_end_before_start'
      | 'period_overlap'
      | 'not_after_latest_version'
      | 'in_locked_period',
    message: string,
  ) {
    super(message);
    this.name = 'VersioningError';
  }
}

/**
 * Prüft, ob eine neue Version ab `validFrom` angelegt werden darf (Grundregel 2, Entscheidung F8):
 *  - sie muss nach der jüngsten bestehenden Version beginnen (bestehende Versionen werden nicht umgeschrieben),
 *  - sie darf nicht in einen freigegebenen oder abgeschlossenen Zeitraum fallen (`lockedThrough` inklusive).
 */
export function assertCanAppendVersion(
  existing: readonly Assignment[],
  validFrom: IsoDate,
  lockedThrough: IsoDate | null,
): void {
  const latest = byValidFrom(existing).at(-1);
  if (latest && validFrom <= latest.validFrom) {
    throw new VersioningError(
      'not_after_latest_version',
      `Neue Version muss nach der letzten Version (gültig ab ${latest.validFrom}) beginnen.`,
    );
  }
  if (lockedThrough !== null && validFrom <= lockedThrough) {
    throw new VersioningError(
      'in_locked_period',
      `Der Zeitraum bis ${lockedThrough} ist freigegeben oder abgeschlossen und kann nicht mehr geändert werden.`,
    );
  }
}

/**
 * Beendet den laufenden Zeitraum am Vortag von `newFrom` und gibt das neue Ende zurück (2.1.2:
 * „der laufende Zeitraum wird beendet und ein neuer angelegt“).
 */
export function endBefore(current: Period, newFrom: IsoDate): IsoDate {
  const end = addDays(newFrom, -1);
  if (end < current.validFrom) {
    throw new VersioningError('not_after_latest_version', 'Neuer Zeitraum muss nach dem Beginn des laufenden liegen.');
  }
  if (current.validTo !== null && current.validTo < end) {
    throw new VersioningError('period_overlap', 'Der laufende Zeitraum ist bereits beendet.');
  }
  return end;
}
