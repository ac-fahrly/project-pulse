import { describe, expect, it } from 'vitest';
import { catalogSnapshot, mergeCatalog, resolveProfile, RULE_SET_SCAFFOLD, tableRowErrors, teilleistungErrors, type CustomProfile, type FeeCatalog } from './catalog';
import { HOAI_SPECIAL_SERVICES } from './data/besondere-leistungen';
import { TEILLEISTUNGEN } from './data/teilleistungen';
import { tableByKey } from './fees';
import { computeFees, type ServiceInput } from './hoai-core';

const svc = (over: Partial<ServiceInput> = {}): ServiceInput => ({ id: 's1', profileKey: 'gebaeude', basisMode: 'manual', manualBasis: '400000', zone: 3, ratePct: '0', ...over });
const run = (s: ServiceInput, catalog?: FeeCatalog) => computeFees({ services: [s], items: [], vatRatePct: '19', mode: 'offer', catalog });

/** Bürotafel: alle Werte der HOAI-Tafel um 10 % erhöht */
const raised = (key: string) => tableByKey(key)!.rows.map((r) => r.map((v, i) => (i === 0 ? v : Math.round(v * 110) / 100)));

describe('2.4 Honorartafeln je Mandant (Stufe 2b)', () => {
  it('Bürotafel ersetzt die HOAI-Tafel und wird als Hinweis ausgewiesen; ohne Katalog gilt die HOAI', () => {
    const hoai = run(svc());
    expect(hoai.services[0]!.baseFeeCents).toBe(5_144_050);
    const office = run(svc(), { tables: { gebaeude: raised('gebaeude') } });
    expect(office.services[0]!.baseFeeCents).toBe(Math.round(5_144_050 * 1.1));
    expect(office.hints.map((h) => h.code)).toContain('BUEROTAFEL');
    // Innenräume nutzen dieselbe Tafel (§ 35)
    expect(resolveProfile('innenraeume', { tables: { gebaeude: raised('gebaeude') } })!.tableSource).toBe('office');
  });

  it('eigene RifT-Tafel oberhalb der Bürotafel', () => {
    const rift = [tableByKey('gebaeude')!.rows.at(-1)!, [50_000_000, ...tableByKey('gebaeude')!.rows.at(-1)!.slice(1).map((v) => v * 2)]];
    const r = run(svc({ manualBasis: '30000000' }), { rift: { gebaeude: rift } });
    expect(r.services[0]!.table.source).toBe('rift');
  });

  it('Tafelprüfung: Spalten, aufsteigend, von ≤ bis', () => {
    expect(tableRowErrors(tableByKey('gebaeude')!.rows, 5)).toEqual([]);
    expect(tableRowErrors([[100, 2, 1]], 1)).toHaveLength(1);
    expect(tableRowErrors([[100, 1, 2], [50, 1, 2]], 1)).toHaveLength(1);
    expect(tableRowErrors([[100, 1, 2, 3]], 1)).toHaveLength(1);
  });
});

describe('2.4 Teilleistungsbewertung je Büro und je Ansatz', () => {
  it('Büro-Teilleistungen ersetzen Siemon; Ansatz überschreibt einzelne Prozente', () => {
    const lp1 = TEILLEISTUNGEN.gebaeude!['1']!.map(([k, t]) => [k, t, 0.4] as const);
    const cat: FeeCatalog = { teilleistungen: { gebaeude: { ...TEILLEISTUNGEN.gebaeude!, '1': lp1 } } };
    const r = run(svc({ phases: [{ lp: 1, pct: '2', teilleistungen: ['a', 'b'] }] }), cat);
    expect(r.services[0]!.phases[0]!.agreedPct.toNumber()).toBe(0.8);
    const o = run(svc({ phases: [{ lp: 1, pct: '2', teilleistungen: ['a', 'b'], tlPct: { a: '1' } }] }), cat);
    expect(o.services[0]!.phases[0]!.agreedPct.toNumber()).toBe(1.4);
    expect(teilleistungErrors({ '1': [['a', 'x', 1], ['a', 'y', 1]] })).toHaveLength(1);
  });
});

describe('4.2.1 weitere Regelwerke (AHO, BDVI, VSB, AKBW)', () => {
  const ps: CustomProfile = { ...RULE_SET_SCAFFOLD.find((x) => x.key === 'aho9')!.profiles[0]!, ruleSet: 'aho9', rows: [], unchecked: true };

  it('Gerüst ohne Werte: keine Tafel → Fehlerhinweis, freies Grundhonorar möglich', () => {
    for (const rs of RULE_SET_SCAFFOLD) for (const p of rs.profiles) expect(p.phases.every((x) => x.pct === 0), p.key).toBe(true);
    const r = run(svc({ profileKey: ps.key, zone: 1 }), { profiles: [ps] });
    expect(r.services[0]!.baseFeeCents).toBe(0);
    expect(r.hints.map((h) => h.code)).toEqual(expect.arrayContaining(['TAFEL_FEHLT', 'REGELWERK_UNGEPRUEFT']));
    const f = run(svc({ profileKey: ps.key, zone: 1, fixedBaseFeeCents: 1_000_000, phases: [{ lp: 1, pct: '10' }] }), { profiles: [{ ...ps, unchecked: false }] });
    expect(f.services[0]!.phases[0]!.agreedCents).toBe(100_000);
  });

  it('vom Büro gepflegte Tafel und Kostengruppen: Interpolation wie § 13', () => {
    const p: CustomProfile = { ...ps, zones: 1, costKgs: ['300', '400', '700'], rows: [[100_000, 1_000, 2_000], [200_000, 1_500, 3_000]], phases: ps.phases.map((x) => ({ ...x, pct: 20 })), unchecked: false };
    const r = run(svc({ profileKey: p.key, zone: 1, basisMode: 'costs', costs: { kg: { '300': 10_000_000, '400': 2_000_000, '700': 3_000_000 } } }), { profiles: [p] });
    expect(r.services[0]!.basis.value.toNumber()).toBe(150_000);
    expect(r.services[0]!.baseFeeCents).toBe(125_000);
    expect(r.agreedNetCents).toBe(125_000);
  });

  it('Snapshot hält die wirksamen Werte fest; spätere Bürowerte ändern den beauftragten Ansatz nicht', () => {
    const snap = catalogSnapshot(['gebaeude'], { tables: { gebaeude: raised('gebaeude') } });
    const later: FeeCatalog = { tables: { gebaeude: tableByKey('gebaeude')!.rows } };
    expect(run(svc(), mergeCatalog(later, snap)).services[0]!.baseFeeCents).toBe(Math.round(5_144_050 * 1.1));
    const hoaiSnap = catalogSnapshot(['gebaeude'], null);
    expect(run(svc(), mergeCatalog({ tables: { gebaeude: raised('gebaeude') } }, hoaiSnap)).services[0]!.baseFeeCents).toBe(5_144_050);
  });
});

describe('2.4 Leistungstext-Vorlagen', () => {
  it('Besondere Leistungen der HOAI 2021 je Leistungsbild und LPH', () => {
    expect(HOAI_SPECIAL_SERVICES.length).toBeGreaterThan(250);
    expect(new Set(HOAI_SPECIAL_SERVICES.map((x) => x[0])).size).toBe(HOAI_SPECIAL_SERVICES.length);
    expect(HOAI_SPECIAL_SERVICES.some((x) => x[2].includes('gebaeude') && x[3] === 1 && x[5] === 'Machbarkeitsstudie')).toBe(true);
  });
});
