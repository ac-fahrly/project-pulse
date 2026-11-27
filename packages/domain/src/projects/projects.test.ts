import { describe, expect, it } from 'vitest';
import { isoDate } from '../versioning/dates';
import {
  budgetPlanMinutes,
  canReparent,
  checkStatusChange,
  earnedValueCents,
  manualRateAt,
  projectProgress,
  projectTeamAt,
  projectTotals,
  resolveExternalRate,
  rollupPhases,
  suggestProjectNumber,
  type ExternalRateRow,
} from './projects';

const d = isoDate;

describe('5.2 Budgetierung', () => {
  it('Planstunden = (Honorar − NU − Fremdkosten − Marge) ÷ Projektstundensatz des Teamleiters', () => {
    // 100.000 € Honorar, 10.000 € NU, 2.000 € Fremdkosten, 20 % Marge, Satz 55,71 €/h
    const r = budgetPlanMinutes({ agreedFeeCents: 10_000_000, subcontractorCents: 1_000_000, otherExternalCents: 200_000, marginPct: '20', rateCents: 5571 });
    expect(r.marginCents).toBe(2_000_000);
    expect(r.budgetCents).toBe(6_800_000);
    // 68.000 € ÷ 55,71 €/h = 1.220,61 h → abgerundet 1.220 h
    expect(r.planMinutes).toBe(1220 * 60);
  });

  it('negatives Budget ergibt keine Planstunden', () => {
    const r = budgetPlanMinutes({ agreedFeeCents: 100_000, subcontractorCents: 90_000, otherExternalCents: 0, marginPct: '20', rateCents: 5000 });
    expect(r).toMatchObject({ planMinutes: 0, negative: true, budgetCents: -10_000 });
  });

  it('ohne Satz keine Budgetierung', () => {
    expect(() => budgetPlanMinutes({ agreedFeeCents: 1, subcontractorCents: 0, otherExternalCents: 0, marginPct: '0', rateCents: 0 })).toThrow();
  });

  it('manueller Satz: OE-spezifisch vor allgemein, gültig zum Datum (2.1.4)', () => {
    const rows = [
      { kind: 'project', orgUnitId: null, validFrom: d('2026-01-01'), validTo: null, rateCents: 5800 },
      { kind: 'project', orgUnitId: 'ou-leipzig', validFrom: d('2026-01-01'), validTo: d('2026-06-30'), rateCents: 5200 },
      { kind: 'employee_cost', orgUnitId: null, validFrom: d('2026-01-01'), validTo: null, rateCents: 3100 },
    ];
    expect(manualRateAt(rows, 'project', d('2026-03-01'), ['ou-leipzig', 'ou-root'])).toBe(5200);
    expect(manualRateAt(rows, 'project', d('2026-08-01'), ['ou-leipzig', 'ou-root'])).toBe(5800);
    expect(manualRateAt(rows, 'project', d('2025-08-01'), ['ou-root'])).toBeNull();
  });
});

describe('5.1 Phasenbaum: übergeordnete Phasen sind die Summe der Unterphasen', () => {
  const phases = [
    { id: 'lp', parentId: null, sort: 1, agreedFeeCents: 999, planMinutes: 999 },
    { id: 'lp1', parentId: 'lp', sort: 1, agreedFeeCents: 2000, planMinutes: 60 },
    { id: 'lp2', parentId: 'lp', sort: 2, agreedFeeCents: 7000, planMinutes: 120 },
    { id: 'lp2a', parentId: 'lp2', sort: 1, agreedFeeCents: 3000, planMinutes: 30 },
    { id: 'lp2b', parentId: 'lp2', sort: 2, agreedFeeCents: 1000, planMinutes: 15 },
    { id: 'bl', parentId: null, sort: 2, agreedFeeCents: 500, planMinutes: 10 },
  ];
  it('rechnet Summen und Reihenfolge', () => {
    const { order, rollup } = rollupPhases(phases);
    expect(order).toEqual(['lp', 'lp1', 'lp2', 'lp2a', 'lp2b', 'bl']);
    expect(rollup.get('lp2')).toMatchObject({ isLeaf: false, agreedFeeCents: 4000, planMinutes: 45, depth: 1 });
    expect(rollup.get('lp')).toMatchObject({ agreedFeeCents: 6000, planMinutes: 105 });
    expect(projectTotals(phases)).toEqual({ agreedFeeCents: 6500, planMinutes: 115 });
  });
  it('verhindert Kreise beim Umhängen', () => {
    expect(canReparent(phases, 'lp', 'lp2a')).toBe(false);
    expect(canReparent(phases, 'lp2b', 'lp1')).toBe(true);
  });
});

describe('5.5 Fortschritt', () => {
  const leaves = [
    { progressPct: '100', agreedFeeCents: 2000, weight: '1' },
    { progressPct: '50', agreedFeeCents: 6000, weight: '1' },
    { progressPct: null, agreedFeeCents: 2000, weight: '2' },
  ];
  it('gewichtet nach Honorar', () => {
    expect(projectProgress('phase_fee_weighted', leaves, null)!.toString()).toBe('50');
  });
  it('eigene Gewichtung', () => {
    expect(projectProgress('phase_custom_weighted', leaves, null)!.toString()).toBe('37.5');
  });
  it('Gesamtwert und erbrachte Leistung (8.3)', () => {
    const p = projectProgress('total', leaves, '40')!;
    expect(earnedValueCents(p, 10_000_000)).toBe(4_000_000);
    expect(projectProgress('phase_fee_weighted', [], null)).toBeNull();
  });
});

describe('4.3 Statuswechsel und Beauftragung', () => {
  const base = { isOverheadProject: false, alreadyCommissioned: false, rejectionReason: null };
  it('Beauftragung schreibt den Auftragseingang fest', () => {
    expect(checkStatusChange({ ...base, from: 'offer_submitted', to: 'commissioned' })).toEqual({ commissions: true, error: null });
  });
  it('Kundenprojekte gehen nicht ohne Beauftragung in Bearbeitung; interne Projekte schon', () => {
    expect(checkStatusChange({ ...base, from: 'offer_submitted', to: 'in_progress' }).error).toMatch(/beauftragt/);
    expect(checkStatusChange({ ...base, isOverheadProject: true, from: 'offer_preparation', to: 'in_progress' }).error).toBeNull();
  });
  it('Absage braucht einen Grund; beauftragte Projekte nicht zurück ins Angebot', () => {
    expect(checkStatusChange({ ...base, from: 'offer_submitted', to: 'rejected' }).error).toMatch(/Absagegrund/);
    expect(checkStatusChange({ ...base, from: 'offer_submitted', to: 'rejected', rejectionReason: 'price' }).error).toBeNull();
    expect(checkStatusChange({ ...base, alreadyCommissioned: true, from: 'in_progress', to: 'offer_submitted' }).error).toMatch(/zurück/);
    expect(checkStatusChange({ ...base, alreadyCommissioned: true, from: 'paused', to: 'commissioned' }).error).toMatch(/Nachträge/);
  });
});

describe('4.1 Team des Projekts über den Projektleiter', () => {
  it('wechselt mit Projektleiter und dessen Team zum Datum', () => {
    const managers = [
      { validFrom: d('2026-01-01'), employeeId: 'tw' },
      { validFrom: d('2026-09-01'), employeeId: 'as' },
    ];
    const teamOf = (e: string) => (e === 'tw' ? 'hochbau' : 'staedtebau');
    expect(projectTeamAt(managers, teamOf, d('2026-08-31'))).toEqual({ employeeId: 'tw', teamId: 'hochbau' });
    expect(projectTeamAt(managers, teamOf, d('2026-09-01'))).toEqual({ employeeId: 'as', teamId: 'staedtebau' });
  });
});

describe('2.1.4 Externer Stundensatz: Phase → Projekt/MA → Projekt/Qualifikation → Stamm', () => {
  const row = (r: Partial<ExternalRateRow> & Pick<ExternalRateRow, 'scope' | 'rateCents'>): ExternalRateRow => ({
    employeeId: null,
    qualificationGroupId: null,
    projectId: null,
    phaseId: null,
    validFrom: d('2026-01-01'),
    validTo: null,
    ...r,
  });
  const rows = [
    row({ scope: 'employee', employeeId: 'e1', rateCents: 9000 }),
    row({ scope: 'project_qualification', projectId: 'p1', qualificationGroupId: 'arch', rateCents: 9500 }),
    row({ scope: 'project_employee', projectId: 'p1', employeeId: 'e1', rateCents: 9800 }),
    row({ scope: 'phase', phaseId: 'ph1', rateCents: 11000 }),
  ];
  const q = { employeeId: 'e1', qualificationGroupIds: ['arch'], projectId: 'p1', phaseId: null, date: d('2026-05-01') };
  it('wählt die spezifischste Ebene', () => {
    expect(resolveExternalRate(rows, { ...q, phaseId: 'ph1' })).toEqual({ rateCents: 11000, source: 'phase' });
    expect(resolveExternalRate(rows, q)).toEqual({ rateCents: 9800, source: 'project_employee' });
    expect(resolveExternalRate(rows, { ...q, employeeId: 'e2' })).toEqual({ rateCents: 9500, source: 'project_qualification' });
    expect(resolveExternalRate(rows, { ...q, projectId: 'p2' })).toEqual({ rateCents: 9000, source: 'employee' });
    expect(resolveExternalRate(rows, { ...q, projectId: 'p2', employeeId: 'e2' })).toBeNull();
  });
});

describe('Projektnummer', () => {
  it('schlägt die nächste freie Nummer im Jahr vor', () => {
    expect(suggestProjectNumber(['2026-001', '2026-007', '2025-030', 'X'], 2026)).toBe('2026-008');
    expect(suggestProjectNumber([], 2027)).toBe('2027-001');
  });
});
