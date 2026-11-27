import { describe, expect, it } from 'vitest';
import { anrechenbareKostenGebaeude, interpolateFee, tableByKey } from './fees';
import { HOAI2021_PROFILES, HOAI2021_TABLES } from './hoai2021-data';

describe('4.2.1 HOAI 2021: Honorartafeln und Leistungsbilder (Datenprüfung)', () => {
  it.each(HOAI2021_TABLES.map((t) => [t.name, t] as const))('%s: Zeilen vollständig, steigend, von ≤ bis, Zonen schließen aneinander an', (_n, t) => {
    for (const [i, r] of t.rows.entries()) {
      expect(r).toHaveLength(1 + t.zones * 2);
      if (i > 0) expect(r[0]!).toBeGreaterThan(t.rows[i - 1]![0]!);
      for (let z = 0; z < t.zones; z++) {
        expect(r[1 + z * 2]!).toBeLessThanOrEqual(r[2 + z * 2]!);
        if (z > 0) expect(r[1 + z * 2]).toBe(r[z * 2]);
        if (i > 0) expect(r[1 + z * 2]!).toBeGreaterThanOrEqual(t.rows[i - 1]![1 + z * 2]!);
      }
    }
  });

  it('alle Leistungsbilder ergeben 100 % und verweisen auf eine Tafel', () => {
    for (const p of HOAI2021_PROFILES) {
      expect(p.phases.reduce((s, x) => s + x.pct, 0), p.name).toBe(100);
      expect(tableByKey(p.table), p.name).toBeDefined();
    }
    expect(HOAI2021_PROFILES).toHaveLength(21);
  });
});

describe('§ 13 Interpolation', () => {
  const geb = tableByKey('gebaeude')!;

  it('Tafelwert exakt (Gebäude, 300.000 €, Zone III)', () => {
    expect(interpolateFee(geb, 300000, 3)).toMatchObject({ feeCents: 3_998_100, vonCents: 3_998_100, bisCents: 4_986_400 });
  });

  it('linear zwischen den Tafelwerten; Honorarsatz in der Spanne', () => {
    // 400.000 € zwischen 300.000 und 500.000: von 39.981 + (62.900 − 39.981) / 2 = 51.440,50 €
    expect(interpolateFee(geb, 400000, 3).feeCents).toBe(5_144_050);
    // Mittelsatz: bis = 49.864 + (78.449 − 49.864) / 2 = 64.156,50 → (51.440,50 + 64.156,50) / 2
    expect(interpolateFee(geb, 400000, 3, 50).feeCents).toBe(5_779_850);
    expect(interpolateFee(geb, 400000, 3, 100).feeCents).toBe(6_415_650);
  });

  it('außerhalb der Tafel frei vereinbar; Flächen in ha', () => {
    expect(interpolateFee(geb, 20000, 3)).toMatchObject({ feeCents: null, outOfRange: 'below' });
    expect(interpolateFee(geb, 30_000_000, 3)).toMatchObject({ feeCents: null, outOfRange: 'above' });
    expect(interpolateFee(tableByKey('bplan')!, '0.75', 2).feeCents).toBe(Math.round(((5335 + 8799) / 2) * 100));
    expect(() => interpolateFee(tableByKey('tga')!, 100000, 4)).toThrow(/Honorarzone 4/);
  });
});

describe('§ 33 Abs. 2 anrechenbare Kosten Gebäude', () => {
  it('Technische Anlagen voll bis 25 % der sonstigen Kosten, darüber zur Hälfte', () => {
    expect(anrechenbareKostenGebaeude(100_000_000, 40_000_000)).toBe(132_500_000);
    expect(anrechenbareKostenGebaeude(100_000_000, 20_000_000)).toBe(120_000_000);
  });


});



describe('Testvektoren der Anleitung Honorarmodul (docs/honorar, Kap. 11)', () => {
  const geb = tableByKey('gebaeude')!;

  it('T1–T5 Interpolation § 13, T6 außerhalb der Tafel', () => {
    expect(interpolateFee(geb, 400000, 3, 0).feeCents).toBe(5_144_050);
    expect(interpolateFee(geb, 400000, 3, 50).feeCents).toBe(5_779_850);
    expect(interpolateFee(geb, 400000, 3, 100).feeCents).toBe(6_415_650);
    expect(interpolateFee(geb, 100000, 1, 0).feeCents).toBe(1_079_000);
    expect(interpolateFee(geb, 25_000_000, 5, 100).feeCents).toBe(305_335_800);
    expect(interpolateFee(geb, 20000, 3, 0)).toMatchObject({ feeCents: null, outOfRange: 'below' });
  });

  it('T8/T9 § 33 Abs. 2 anrechenbare Technik', () => {
    expect(anrechenbareKostenGebaeude(100_000_000, 40_000_000) - 100_000_000).toBe(32_500_000);
    expect(anrechenbareKostenGebaeude(100_000_000, 20_000_000) - 100_000_000).toBe(20_000_000);
  });



  it('T12 Tragwerksplanung § 52, T14 Bebauungsplan § 21', () => {
    expect(interpolateFee(tableByKey('tragwerk')!, 590000, 3, 0).feeCents).toBe(5_066_948);
    expect(interpolateFee(tableByKey('bplan')!, 12, 2, 0).feeCents).toBe(5_185_480);
  });
});
