/**
 * 9.5 Honorarstatistik (Spec-Update 25.11.2026, Stufe 4b): projektübergreifend nach Leistungsbildern und Leistungsphasen,
 * vereinbart und erbracht, mit Honorarsumme je Projekt. Grundlage sind die Rechenergebnisse der Ansätze (`computeFees`);
 * welche Ansätze zählen, entscheidet die API (Hauptvertrag zugeordnet + beauftragte Nachträge).
 */
import type { CoreLine } from './hoai-core';

export interface Amounts {
  agreedCents: number;
  deliveredCents: number;
}

export interface FeeStatInput {
  projectId: string;
  services: { profileKey: string; profileName: string; lines: readonly CoreLine[] }[];
  /** Positionen außerhalb der Leistungsbilder (Besondere Leistungen, Nebenkosten, Pauschalen, Rundung …) */
  otherLines: readonly CoreLine[];
}

export interface FeeStatProfile {
  key: string;
  name: string;
  projectCount: number;
  /** je Leistungsphase (Nummer) */
  phases: Record<number, Amounts>;
  /** Zusatzphasen, Zuschläge (z. B. Umbau) und Positionen innerhalb des Leistungsbilds */
  extra: Amounts;
  total: Amounts;
}

export interface FeeStatistics {
  profiles: FeeStatProfile[];
  /** vorkommende Leistungsphasen (Spalten) */
  phaseNumbers: number[];
  /** weitere Positionen außerhalb der Leistungsbilder nach Bezeichnung */
  other: { label: string; amounts: Amounts }[];
  otherTotal: Amounts;
  projects: { projectId: string; byProfile: Record<string, Amounts>; other: Amounts; total: Amounts }[];
  total: Amounts;
}

const zero = (): Amounts => ({ agreedCents: 0, deliveredCents: 0 });
const add = (a: Amounts, l: Pick<CoreLine, 'agreedCents' | 'deliveredCents'>) => {
  a.agreedCents += l.agreedCents;
  a.deliveredCents += l.deliveredCents;
};

export function feeStatistics(inputs: readonly FeeStatInput[]): FeeStatistics {
  const profiles = new Map<string, FeeStatProfile & { projectIds: Set<string> }>();
  const other = new Map<string, Amounts>();
  const otherTotal = zero();
  const total = zero();
  const projects = new Map<string, FeeStatistics['projects'][number]>();
  const phaseNumbers = new Set<number>();

  for (const inp of inputs) {
    let pr = projects.get(inp.projectId);
    if (!pr) projects.set(inp.projectId, (pr = { projectId: inp.projectId, byProfile: {}, other: zero(), total: zero() }));
    for (const s of inp.services) {
      let p = profiles.get(s.profileKey);
      if (!p) profiles.set(s.profileKey, (p = { key: s.profileKey, name: s.profileName, projectCount: 0, phases: {}, extra: zero(), total: zero(), projectIds: new Set() }));
      p.projectIds.add(inp.projectId);
      const byProfile = (pr.byProfile[s.profileKey] ??= zero());
      for (const l of s.lines) {
        if (l.kind === 'phase' && l.lp !== null) {
          phaseNumbers.add(l.lp);
          add((p.phases[l.lp] ??= zero()), l);
        } else add(p.extra, l);
        add(p.total, l);
        add(byProfile, l);
        add(pr.total, l);
        add(total, l);
      }
    }
    for (const l of inp.otherLines) {
      add(other.get(l.label) ?? (other.set(l.label, zero()), other.get(l.label)!), l);
      add(otherTotal, l);
      add(pr.other, l);
      add(pr.total, l);
      add(total, l);
    }
  }
  return {
    profiles: [...profiles.values()]
      .map(({ projectIds, ...p }) => ({ ...p, projectCount: projectIds.size }))
      .sort((a, b) => b.total.agreedCents - a.total.agreedCents || a.name.localeCompare(b.name, 'de')),
    phaseNumbers: [...phaseNumbers].sort((a, b) => a - b),
    other: [...other.entries()].map(([label, amounts]) => ({ label, amounts })).sort((a, b) => b.amounts.agreedCents - a.amounts.agreedCents),
    otherTotal,
    projects: [...projects.values()].sort((a, b) => b.total.agreedCents - a.total.agreedCents),
    total,
  };
}
