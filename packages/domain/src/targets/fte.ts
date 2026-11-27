/**
 * 3.1 FTE-Basis: operative FTE je Team (3.1.1), Overhead-Verteilung je Organisationseinheit (3.1.2), Ziel-FTE (3.1.3).
 * Taggenau aus Beschäftigungszeiträumen, Kategorie und Teamzuordnung; Monatswert = Durchschnitt über die Kalendertage.
 */
import { Decimal, type DecimalValue } from '../money/money';
import { periodFte, type WeekMinutes } from '../master/employment';
import { addDays, monthEnd, monthStart, type IsoDate } from '../versioning/dates';

export type CountsAs = 'operative' | 'overhead' | 'none';

export interface FteEmployee {
  employeeId: string;
  periods: readonly { validFrom: IsoDate; validTo: IsoDate | null; weekMinutes: WeekMinutes; countsAs: CountsAs }[];
  /** Teamzuordnung „gültig ab“ */
  teams: readonly { validFrom: IsoDate; teamId: string }[];
}

export interface FteTeam {
  id: string;
  orgUnitId: string;
  /** Overhead-Team: trägt keine eigenen Ziele (1.3) */
  isOverhead: boolean;
}

export interface TeamMonthFte {
  teamId: string;
  orgUnitId: string;
  /** operative FTE des Teams (Monatsdurchschnitt) */
  operativeFte: DecimalValue;
  /** Anteil am Overhead der OE */
  overheadShare: DecimalValue;
  /** Ziel-FTE = operative FTE + Overhead-Anteil (3.1.3); Overhead-Teams 0 */
  targetFte: DecimalValue;
  /** FTE je Mitarbeiter im Team (für das Protokoll der Anpassungen, 3.4) */
  composition: Record<string, string>;
}

export interface MonthFte {
  month: IsoDate;
  teams: TeamMonthFte[];
  /** je OE: Overhead-FTE und Summe der operativen FTE */
  orgUnits: { orgUnitId: string; overheadFte: DecimalValue; operativeFte: DecimalValue }[];
  /** alle zählenden FTE je Mitarbeiter (operativ + Overhead) für Bürokennzahlen (8.4) */
  employees: Record<string, string>;
}

const teamAt = (teams: FteEmployee['teams'], d: IsoDate) => {
  let hit: string | null = null;
  let from = '';
  for (const t of teams) if (t.validFrom <= d && t.validFrom >= from) {
    hit = t.teamId;
    from = t.validFrom;
  }
  return hit;
};

/** Firmenstandard (Wochenminuten) am Tag. */
export type StandardAt = (d: IsoDate) => number;

/** 3.1: FTE je Team und OE im Monat (taggenau, Durchschnitt über die Kalendertage). */
export function monthFte(month: IsoDate, employees: readonly FteEmployee[], teams: readonly FteTeam[], standardAt: StandardAt): MonthFte {
  const start = monthStart(month);
  const end = monthEnd(month);
  const days = Number(end.slice(8, 10));
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const op = new Map<string, DecimalValue>();
  const comp = new Map<string, Map<string, DecimalValue>>();
  const oh = new Map<string, DecimalValue>();
  const perEmployee = new Map<string, DecimalValue>();
  const add = (map: Map<string, DecimalValue>, key: string, v: DecimalValue) => map.set(key, (map.get(key) ?? new Decimal(0)).plus(v));

  for (const e of employees) {
    for (let d = start; d <= end; d = addDays(d, 1)) {
      const p = e.periods.find((x) => x.validFrom <= d && (x.validTo === null || d <= x.validTo));
      if (!p || p.countsAs === 'none') continue;
      const teamId = teamAt(e.teams, d);
      const team = teamId ? teamById.get(teamId) : undefined;
      if (!team) continue;
      // Tageswerte summieren, am Ende einmal durch die Kalendertage teilen (Monatsdurchschnitt)
      const fte = periodFte(p.weekMinutes, standardAt(d));
      add(perEmployee, e.employeeId, fte);
      if (p.countsAs === 'overhead') add(oh, team.orgUnitId, fte);
      else if (!team.isOverhead) {
        add(op, team.id, fte);
        const c = comp.get(team.id) ?? new Map<string, DecimalValue>();
        add(c, e.employeeId, fte);
        comp.set(team.id, c);
      }
    }
  }

  // Monatsdurchschnitt; auf 6 Nachkommastellen (Ziel-FTE werden mit 4 Stellen gespeichert)
  const avg = (v: DecimalValue) => v.dividedBy(days).toDecimalPlaces(6);
  for (const m of [op, oh, perEmployee]) for (const [k, v] of m) m.set(k, avg(v));
  for (const c of comp.values()) for (const [k, v] of c) c.set(k, avg(v));

  const ouIds = [...new Set(teams.map((t) => t.orgUnitId))];
  const orgUnits = ouIds.map((orgUnitId) => {
    const operativeFte = teams.filter((t) => t.orgUnitId === orgUnitId).reduce((s, t) => s.plus(op.get(t.id) ?? 0), new Decimal(0));
    return { orgUnitId, overheadFte: oh.get(orgUnitId) ?? new Decimal(0), operativeFte };
  });
  return {
    month: start,
    orgUnits,
    employees: Object.fromEntries([...perEmployee].map(([k, v]) => [k, v.toDecimalPlaces(4).toString()])),
    teams: teams.map((t) => {
      const ou = orgUnits.find((o) => o.orgUnitId === t.orgUnitId)!;
      const operativeFte = t.isOverhead ? new Decimal(0) : (op.get(t.id) ?? new Decimal(0));
      const overheadShare = targetOverheadShare(operativeFte, ou.operativeFte, ou.overheadFte).toDecimalPlaces(6);
      return {
        teamId: t.id,
        orgUnitId: t.orgUnitId,
        operativeFte,
        overheadShare,
        targetFte: operativeFte.plus(overheadShare),
        composition: Object.fromEntries([...(comp.get(t.id) ?? new Map())].map(([k, v]) => [k, (v as DecimalValue).toDecimalPlaces(4).toString()])),
      };
    }),
  };
}

/** 3.1.2: Overhead-FTE × FTE_op,Team / Σ FTE_op der OE (ohne operative FTE in der OE kein Anteil). */
export function targetOverheadShare(teamOperative: DecimalValue, ouOperative: DecimalValue, ouOverhead: DecimalValue): DecimalValue {
  if (ouOperative.isZero()) return new Decimal(0);
  return ouOverhead.times(teamOperative).dividedBy(ouOperative);
}

/** 3.1.3 Ziel-FTE = FTE_op,Team + FTE_Overhead × FTE_op,Team / Σ FTE_op */
export function targetFte(teamOperative: DecimalValue, ouOperative: DecimalValue, ouOverhead: DecimalValue): DecimalValue {
  return teamOperative.plus(targetOverheadShare(teamOperative, ouOperative, ouOverhead));
}
