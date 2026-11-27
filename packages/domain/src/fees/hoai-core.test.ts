import { describe, expect, it } from 'vitest';
import { RIFT_TABLES } from './data/rift';
import { TEILLEISTUNGEN } from './data/teilleistungen';
import { tableByKey } from './fees';
import { HOAI2021_PROFILES } from './hoai2021-data';
import { basisFromCosts, computeFees, mapCoreLines, mvbAssistant, repetitionFactor, tableFee, zoneFromPoints, ZONE_SCHEMES, type ServiceInput } from './hoai-core';

const geb = tableByKey('gebaeude')!;
const svc = (over: Partial<ServiceInput> = {}): ServiceInput => ({ id: 's1', profileKey: 'gebaeude', basisMode: 'manual', manualBasis: '400000', zone: 3, ratePct: '0', ...over });
const one = (over: Partial<ServiceInput> = {}) => computeFees({ services: [svc(over)], items: [], vatRatePct: '19', mode: 'offer' });

describe('Anleitung Kap. 11: Testvektoren T1–T16', () => {
  it('T1–T5 Interpolation, T6 außerhalb der Tafel', () => {
    expect(tableFee(geb, 'gebaeude', 400000, 3, 0, 'free').feeCents).toBe(5_144_050);
    expect(tableFee(geb, 'gebaeude', 400000, 3, 50, 'free').feeCents).toBe(5_779_850);
    expect(tableFee(geb, 'gebaeude', 400000, 3, 100, 'free').feeCents).toBe(6_415_650);
    expect(tableFee(geb, 'gebaeude', 100000, 1, 0, 'free').feeCents).toBe(1_079_000);
    expect(tableFee(geb, 'gebaeude', 25_000_000, 5, 100, 'free').feeCents).toBe(305_335_800);
    expect(tableFee(geb, 'gebaeude', 20000, 3, 0, 'free')).toMatchObject({ feeCents: null, source: 'none', outOfRange: 'below' });
    expect(one({ manualBasis: '20000', outside: 'free' }).hints.map((h) => h.code)).toContain('AUSSERHALB_TAFEL');
  });

  it('T7 Fortschreibung der Tafel nur als gekennzeichneter Vorschlag', () => {
    expect(tableFee(geb, 'gebaeude', 30_000_000, 3, 0, 'extrapolate')).toMatchObject({ feeCents: 235_479_300, source: 'extrapolated', outOfRange: 'above' });
    expect(one({ manualBasis: '30000000', outside: 'extrapolate' }).hints.map((h) => h.code)).toContain('EXTRAPOLATION');
  });

  it('T8/T9 § 33 Abs. 2 Technik; T12 § 50 Tragwerk 590.000 € → 50.669,48 €', () => {
    expect(basisFromCosts('gebaeude', { kg: { '300': 100_000_000, '400': 40_000_000 } }).value.toNumber()).toBe(1_325_000);
    expect(basisFromCosts('gebaeude', { kg: { '300': 100_000_000, '400': 20_000_000 } }).value.toNumber()).toBe(1_200_000);
    const tw = basisFromCosts('tragwerk', { kg: { '300': 100_000_000, '400': 40_000_000 } });
    expect(tw.value.toNumber()).toBe(590_000);
    expect(tableFee(tableByKey('tragwerk')!, 'tragwerk', tw.value, 3, 0, 'free').feeCents).toBe(5_066_948);
  });

  it('T10 Phasen, Summe aus gerundeten Positionen; T11 Umbauzuschlag 20 % als eigene Zeile', () => {
    const r = one();
    expect(r.services[0]!.phases.map((p) => p.agreedCents)).toEqual([102_881, 360_084, 771_608, 154_322, 1_286_013, 514_405, 205_762, 1_646_096, 102_881]);
    expect(r.netCents).toBe(5_144_052);
    const u = one({ umbauPct: '20', textForm: true });
    expect(u.lines.find((l) => l.key === 's1:umbau')!.agreedCents).toBe(1_028_810);
  });

  it('T13 § 56 Abs. 4 TGA in zwei Zonen: 83.615,70 €', () => {
    const r = computeFees({
      services: [{ id: 't', profileKey: 'tga', basisMode: 'manual', manualBasis: '400000', zone: 2, ratePct: '0', tgaZones: [{ zone: 2, costsCents: 30_000_000 }, { zone: 3, costsCents: 10_000_000 }] }],
      items: [],
      vatRatePct: '19',
      mode: 'offer',
    });
    expect(r.services[0]!.baseFeeCents).toBe(8_361_570);
  });

  it('T14 Bebauungsplan 12 ha, T15 Wiederholungsfaktor, T16 Punkte → Zone', () => {
    expect(tableFee(tableByKey('bplan')!, 'bplan', 12, 2, 0, 'free').feeCents).toBe(5_185_480);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(repetitionFactor)).toEqual([1, 0.5, 0.5, 0.5, 0.5, 0.4, 0.4, 0.4, 0.1, 0.1]);
    expect(zoneFromPoints(ZONE_SCHEMES.gebaeude!, { 1: 4, 2: 5, 3: 5, 4: 4, 5: 3, 6: 3 })).toMatchObject({ zone: 3, total: 24, errors: [] });
    expect(zoneFromPoints(ZONE_SCHEMES.gebaeude!, { 1: 7 }).errors).toHaveLength(1);
  });
});

describe('Daten: RifT, Teilleistungen', () => {
  it('RifT schließt an das Ende jeder HOAI-Tafel an', () => {
    for (const [key, rows] of Object.entries(RIFT_TABLES)) expect(rows[0], key).toEqual(tableByKey(key)!.rows.at(-1));
    // 30 Mio. € Gebäude Zone III Basis aus der RifT-Stufe
    expect(tableFee(geb, 'gebaeude', 30_000_000, 3, 0, 'rift')).toMatchObject({ feeCents: 234_470_500, source: 'rift' });
  });

  it('Teilleistungen je LPH = HOAI-Bewertung', () => {
    for (const [key, lps] of Object.entries(TEILLEISTUNGEN)) {
      const p = HOAI2021_PROFILES.find((x) => x.key === key)!;
      for (const ph of p.phases) expect(Math.round(lps[String(ph.lp)]!.reduce((s, i) => s + i[2], 0) * 100) / 100, `${key} LPH ${ph.lp}`).toBe(ph.pct);
    }
  });
});

describe('Rubriken eines Leistungsbilds', () => {
  it('§ 8 Abs. 2 Teilleistungen: Anteil = Summe der beauftragten Grundleistungen', () => {
    const r = one({ phases: [{ lp: 1, pct: '2', teilleistungen: ['a', 'c'] }] });
    expect(r.services[0]!.phases[0]!.agreedPct.toNumber()).toBe(1.5);
  });

  it('§ 12 Instandsetzung erhöht LPH 8; § 11 Wiederholung mindert LPH 1–6; Spannen werden geprüft', () => {
    const r = one({ phases: [{ lp: 8, pct: '32' }], repairLph8Pct: '50' });
    expect(r.services[0]!.phases[0]!.agreedPct.toNumber()).toBe(48);
    const w = one({ repetition: 1 });
    expect(w.services[0]!.phases[0]!.agreedCents).toBe(Math.round(102_881 / 2));
    expect(w.services[0]!.phases[7]!.agreedCents).toBe(1_646_096);
    const ibw = computeFees({ services: [{ id: 'i', profileKey: 'ingenieurbau', basisMode: 'manual', manualBasis: '500000', zone: 3, ratePct: '0', phases: [{ lp: 4, pct: '9' }] }], items: [], vatRatePct: '19', mode: 'offer' });
    expect(ibw.hints.map((h) => h.code)).toContain('SPANNE_VERLETZT');
  });

  it('Positionen prozentual, Menge × Einheitspreis, pauschal; optional nicht summiert; Nebenkosten zuletzt', () => {
    const r = computeFees({
      services: [svc()],
      items: [
        { id: 'b', serviceId: 's1', kind: 'special', label: 'Bestandsaufnahme', calc: 'qty', qty: '10', unitPriceCents: 9_500 },
        { id: 'o', serviceId: 's1', kind: 'special', label: 'Option', calc: 'flat', amountCents: 100_000, optional: true },
        { id: 'n', serviceId: 's1', kind: 'additional', label: 'Nebenkosten', calc: 'pct', pct: '5', pctBasis: 'service_total' },
        { id: 'r', serviceId: null, kind: 'special_total', label: 'Nachlass', calc: 'pct', pct: '-3', pctBasis: 'net_total' },
      ],
      vatRatePct: '19',
      mode: 'offer',
      rounding: { stepCents: 1000 },
    });
    const s = 5_144_052 + 95_000;
    const nk = Math.round(s * 0.05);
    const nachlass = Math.round((s + nk) * -0.03);
    const net = s + nk + nachlass;
    expect(r.lines.find((l) => l.key === 'item:o')!.agreedCents).toBe(0);
    expect(r.lines.find((l) => l.key === 'item:n')!.agreedCents).toBe(nk);
    expect(r.lines.find((l) => l.key === 'item:r')!.agreedCents).toBe(nachlass);
    expect(r.netCents).toBe(Math.round(net / 1000) * 1000);
  });

  it('Modus Rechnung: erbracht aus dem Leistungsstand, je Teilleistung gewichtet; Zuschläge anteilig', () => {
    const r = computeFees({
      services: [svc({ umbauPct: '20', textForm: true })],
      items: [],
      vatRatePct: '19',
      mode: 'invoice',
      delivered: { 's1:LP1': 100, 's1:LP2': 50 },
      deliveredItems: { 's1:LP3:a': 100 },
    });
    const ph = r.services[0]!.phases;
    expect(ph[0]!.deliveredCents).toBe(102_881);
    expect(ph[1]!.deliveredCents).toBe(Math.round(360_084 / 2));
    // LPH 3: Teilleistung a (11 % von 15 %) erledigt
    const a = TEILLEISTUNGEN.gebaeude!['3']!.find((i) => i[0] === 'a')![2];
    expect(ph[2]!.deliveredCents).toBe(Math.round(771_608 * (a / 15)));
    expect(r.netCents).toBe(r.deliveredNetCents);
    expect(r.deliveredNetCents).toBeLessThan(r.agreedNetCents);
  });

  it('Verkehrsanlagen: eigener Bezugswert für LPH 8 (§ 46 Abs. 4/5)', () => {
    const b = basisFromCosts('verkehr', { kg: { '300': 100_000_000 }, earthworksCents: 60_000_000, laneFactor: 0.85 });
    expect(b.value.toNumber()).toBe((1_000_000 + 400_000) * 0.85);
    expect(b.lph8!.toNumber()).toBe(1_600_000);
  });

  it('mvB-Assistent: Wertfaktorenmodell mit Gesamtleistungsfaktor', () => {
    const m = mvbAssistant([{ qty: '100', unitValueCents: 50_000, valueFactor: '0.6' }], [{ pct: '15', factor: '1' }, { pct: '25', factor: '0.5' }]);
    expect(m.valueCents).toBe(3_000_000);
    expect(m.mvbCents).toBe(Math.round(3_000_000 * ((15 + 12.5) / 40)));
  });

  it('Zuordnung: Zuschläge verteilen hält die Summe; ohne Verteilung eigene Phase', () => {
    const r = computeFees({ services: [svc({ umbauPct: '20', textForm: true })], items: [{ id: 'f', serviceId: null, kind: 'flat', label: 'Wettbewerb', calc: 'flat', amountCents: 1_000_000 }], vatRatePct: '19', mode: 'offer' });
    const d = mapCoreLines(r, true);
    expect(d.reduce((s, x) => s + x.amountCents, 0)).toBe(r.agreedNetCents);
    expect(d).toHaveLength(9);
    const n = mapCoreLines(r, false);
    expect(n.map((x) => x.code ?? x.name)).toEqual(['LP1', 'LP2', 'LP3', 'LP4', 'LP5', 'LP6', 'LP7', 'LP8', 'LP9', 'Umbauzuschlag 20 %', 'Wettbewerb']);
  });
});
