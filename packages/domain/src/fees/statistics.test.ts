import { describe, expect, it } from 'vitest';
import type { CoreLine } from './hoai-core';
import { feeStatistics } from './statistics';

const line = (kind: CoreLine['kind'], lp: number | null, agreed: number, delivered: number, label = 'x'): CoreLine => ({
  key: `${kind}${lp}${label}`,
  serviceId: kind === 'item' && lp === null && label === 'Nebenkosten' ? null : 's',
  kind,
  label,
  lp,
  base: kind === 'phase',
  agreedCents: agreed,
  deliveredCents: delivered,
});

describe('9.5 Honorarstatistik', () => {
  it('summiert je Leistungsbild und Leistungsphase, vereinbart und erbracht, mit Summen je Projekt', () => {
    const st = feeStatistics([
      {
        projectId: 'A',
        services: [{ profileKey: 'gebaeude', profileName: 'Gebäude', lines: [line('phase', 2, 1_000, 1_000), line('phase', 3, 3_000, 1_500), line('surcharge', null, 400, 250, 'Umbauzuschlag')] }],
        otherLines: [line('item', null, 500, 100, 'Nebenkosten')],
      },
      {
        projectId: 'B',
        services: [
          { profileKey: 'gebaeude', profileName: 'Gebäude', lines: [line('phase', 3, 2_000, 0)] },
          { profileKey: 'tragwerk', profileName: 'Tragwerksplanung', lines: [line('phase', 1, 100, 100)] },
        ],
        otherLines: [],
      },
      // zweiter Ansatz desselben Projekts (z. B. beauftragter Nachtrag) zählt das Projekt nicht doppelt
      { projectId: 'A', services: [{ profileKey: 'gebaeude', profileName: 'Gebäude', lines: [line('phase', 3, 600, 0)] }], otherLines: [] },
    ]);
    expect(st.phaseNumbers).toEqual([1, 2, 3]);
    const geb = st.profiles[0]!;
    expect(geb).toMatchObject({ key: 'gebaeude', projectCount: 2, extra: { agreedCents: 400, deliveredCents: 250 }, total: { agreedCents: 7_000, deliveredCents: 2_750 } });
    expect(geb.phases[3]).toEqual({ agreedCents: 5_600, deliveredCents: 1_500 });
    expect(st.other).toEqual([{ label: 'Nebenkosten', amounts: { agreedCents: 500, deliveredCents: 100 } }]);
    expect(st.total).toEqual({ agreedCents: 7_600, deliveredCents: 2_950 });
    expect(st.projects.map((p) => [p.projectId, p.total.agreedCents])).toEqual([
      ['A', 5_500],
      ['B', 2_100],
    ]);
    expect(st.projects[0]!.byProfile.gebaeude).toEqual({ agreedCents: 5_000, deliveredCents: 2_750 });
    // Summe der Projekte = Gesamtsumme
    expect(st.projects.reduce((s, p) => s + p.total.agreedCents, 0)).toBe(st.total.agreedCents);
  });
});
