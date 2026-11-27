/**
 * Projekte (4.1, 4.3), Phasen (5.1), Budgetierung (5.2) und Fortschritt (5.5) – reine Rechenlogik.
 */
import { Decimal, roundToCents, type Cents, type DecimalValue } from '../money/money';
import type { IsoDate } from '../versioning/dates';
import { assignmentAt, periodAt } from '../versioning/versioning';

/* 4.1 Status ------------------------------------------------------------------------------------- */

export const PROJECT_STATUSES = [
  'offer_preparation',
  'offer_submitted',
  'rejected',
  'commissioned',
  'in_progress',
  'paused',
  'warranty',
  'completed',
  'other',
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  offer_preparation: 'Angebotserstellung',
  offer_submitted: 'Angebot abgegeben',
  rejected: 'abgelehnt',
  commissioned: 'beauftragt',
  in_progress: 'in Bearbeitung',
  paused: 'ruht',
  warranty: 'Gewährleistung',
  completed: 'abgeschlossen',
  other: 'sonstiges',
};

/** Status nach der Beauftragung */
export const AFTER_COMMISSION: readonly ProjectStatus[] = ['commissioned', 'in_progress', 'paused', 'warranty', 'completed'];

export const REJECTION_REASONS = { price: 'Preis', deadline: 'Termin', capacity: 'Kapazität', competitor: 'Mitbewerber', other: 'sonstiger Grund' } as const;
export type RejectionReason = keyof typeof REJECTION_REASONS;

export interface StatusChangeCheck {
  /** Beauftragung: Auftragseingang festschreiben, Gemeinkostenkennzeichen entfällt (4.3) */
  commissions: boolean;
  error: string | null;
}

/**
 * Prüft einen Statuswechsel (4.3). Beauftragt wird ausdrücklich über „beauftragt“; Kundenprojekte können
 * nicht ohne Beauftragung in die Bearbeitung gehen. Gemeinkostenprojekte (intern) dürfen das.
 */
export function checkStatusChange(input: {
  from: ProjectStatus;
  to: ProjectStatus;
  isOverheadProject: boolean;
  alreadyCommissioned: boolean;
  rejectionReason: RejectionReason | null;
}): StatusChangeCheck {
  const { from, to } = input;
  if (from === to) return { commissions: false, error: 'Der Status ist bereits gesetzt.' };
  if (to === 'rejected') {
    if (input.alreadyCommissioned) return { commissions: false, error: 'Ein beauftragtes Projekt kann nicht abgelehnt werden.' };
    if (!input.rejectionReason) return { commissions: false, error: 'Bei „abgelehnt“ ist ein Absagegrund nötig (4.2.3).' };
  }
  if (to === 'commissioned') {
    if (input.alreadyCommissioned) return { commissions: false, error: 'Das Projekt ist bereits beauftragt; Änderungen am Honorar laufen über Nachträge.' };
    return { commissions: true, error: null };
  }
  if (AFTER_COMMISSION.includes(to) && !input.alreadyCommissioned && !input.isOverheadProject) {
    return { commissions: false, error: 'Bitte das Projekt zuerst auf „beauftragt“ setzen, damit der Auftragseingang zählt (4.3).' };
  }
  if (!AFTER_COMMISSION.includes(to) && to !== 'other' && input.alreadyCommissioned) {
    return { commissions: false, error: 'Ein beauftragtes Projekt kann nicht in einen Angebotsstatus zurück.' };
  }
  return { commissions: false, error: null };
}

/* 4.1 Team des Projekts zum Datum: Projektleiter → dessen Team ------------------------------------ */

export function projectTeamAt(
  managers: readonly { validFrom: IsoDate; employeeId: string }[],
  teamOfEmployeeAt: (employeeId: string, date: IsoDate) => string | null,
  date: IsoDate,
): { employeeId: string | null; teamId: string | null } {
  const pm = assignmentAt(managers, date) ?? [...managers].sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1))[0];
  if (!pm) return { employeeId: null, teamId: null };
  return { employeeId: pm.employeeId, teamId: teamOfEmployeeAt(pm.employeeId, date) };
}

/* 5.1 Phasenbaum ---------------------------------------------------------------------------------- */

export interface PhaseNode {
  id: string;
  parentId: string | null;
  sort: number;
  agreedFeeCents: number;
  planMinutes: number;
}

export interface PhaseRollup {
  isLeaf: boolean;
  depth: number;
  /** Honorar bzw. Planstunden: Blatt = eigener Wert, übergeordnete Phase = Summe der Unterphasen (5.1.1) */
  agreedFeeCents: number;
  planMinutes: number;
}

/** Reihenfolge für Anzeige (Tiefensuche) und Summen der übergeordneten Phasen. */
export function rollupPhases(phases: readonly PhaseNode[]): { order: string[]; rollup: Map<string, PhaseRollup> } {
  const children = new Map<string | null, PhaseNode[]>();
  for (const p of phases) {
    const list = children.get(p.parentId) ?? [];
    list.push(p);
    children.set(p.parentId, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.sort - b.sort);
  const order: string[] = [];
  const rollup = new Map<string, PhaseRollup>();
  const visit = (p: PhaseNode, depth: number): PhaseRollup => {
    order.push(p.id);
    const kids = children.get(p.id) ?? [];
    let r: PhaseRollup;
    if (kids.length === 0) {
      r = { isLeaf: true, depth, agreedFeeCents: p.agreedFeeCents, planMinutes: p.planMinutes };
    } else {
      r = { isLeaf: false, depth, agreedFeeCents: 0, planMinutes: 0 };
      rollup.set(p.id, r);
      for (const k of kids) {
        const kr = visit(k, depth + 1);
        r.agreedFeeCents += kr.agreedFeeCents;
        r.planMinutes += kr.planMinutes;
      }
    }
    rollup.set(p.id, r);
    return r;
  };
  for (const root of children.get(null) ?? []) visit(root, 0);
  return { order, rollup };
}

export function projectTotals(phases: readonly PhaseNode[]): { agreedFeeCents: number; planMinutes: number } {
  const { rollup } = rollupPhases(phases);
  let fee = 0;
  let minutes = 0;
  for (const p of phases) {
    const r = rollup.get(p.id);
    if (r?.isLeaf) {
      fee += r.agreedFeeCents;
      minutes += r.planMinutes;
    }
  }
  return { agreedFeeCents: fee, planMinutes: minutes };
}

/** Darf `parentId` übergeordnete Phase von `id` werden (kein Kreis)? */
export function canReparent(phases: readonly { id: string; parentId: string | null }[], id: string, parentId: string | null): boolean {
  let cur: string | null = parentId;
  const byId = new Map(phases.map((p) => [p.id, p.parentId]));
  while (cur) {
    if (cur === id) return false;
    cur = byId.get(cur) ?? null;
  }
  return true;
}

/* 5.2 Budgetierung --------------------------------------------------------------------------------- */

export interface BudgetInput {
  agreedFeeCents: number;
  subcontractorCents: number;
  otherExternalCents: number;
  /** Gewinnmarge in Prozent des vereinbarten Honorars */
  marginPct: string;
  /** Projektstundensatz des Teamleiters in Cent je Stunde */
  rateCents: number;
}

export interface BudgetResult {
  marginCents: Cents;
  budgetCents: Cents;
  planMinutes: number;
  /** Budget negativ → keine Planstunden */
  negative: boolean;
}

/**
 * 5.2 Planstunden = (vereinbartes Honorar − Nachunternehmer − sonstige Fremdkosten − Gewinnmarge)
 *                   ÷ Projektstundensatz des Teamleiters. Auf ganze Stunden abgerundet (Entscheidung Phase 3).
 */
export function budgetPlanMinutes(input: BudgetInput): BudgetResult {
  if (input.rateCents <= 0) throw new RangeError('Projektstundensatz fehlt.');
  const marginCents = roundToCents(new Decimal(input.agreedFeeCents).times(input.marginPct).dividedBy(100));
  const budget = input.agreedFeeCents - input.subcontractorCents - input.otherExternalCents - marginCents;
  if (budget <= 0) return { marginCents, budgetCents: budget as Cents, planMinutes: 0, negative: budget < 0 };
  // Entscheidung Phase 3: Planstunden auf ganze Stunden abgerundet
  const hours = new Decimal(budget).dividedBy(input.rateCents).toDecimalPlaces(0, Decimal.ROUND_DOWN).toNumber();
  return { marginCents, budgetCents: budget as Cents, planMinutes: hours * 60, negative: false };
}

/** Manuell hinterlegter Satz zum Datum: OE-spezifisch (nächste OE im Pfad) vor allgemein (2.1.4). */
export function manualRateAt(
  rows: readonly { kind: string; orgUnitId: string | null; validFrom: IsoDate; validTo: IsoDate | null; rateCents: number }[],
  kind: 'project' | 'employee_cost',
  date: IsoDate,
  orgUnitPath: readonly string[],
): number | null {
  const ofKind = rows.filter((r) => r.kind === kind);
  for (const ou of orgUnitPath) {
    const hit = periodAt(ofKind.filter((r) => r.orgUnitId === ou), date);
    if (hit) return hit.rateCents;
  }
  return periodAt(ofKind.filter((r) => r.orgUnitId === null), date)?.rateCents ?? null;
}

/* 2.1.4 Externer Stundensatz: Phase → Projekt je Mitarbeiter → Projekt je Qualifikationsgruppe → Stamm --- */

export interface ExternalRateRow {
  scope: 'employee' | 'project_employee' | 'project_qualification' | 'phase';
  employeeId: string | null;
  qualificationGroupId: string | null;
  projectId: string | null;
  phaseId: string | null;
  validFrom: IsoDate;
  validTo: IsoDate | null;
  rateCents: number;
}

export function resolveExternalRate(
  rows: readonly ExternalRateRow[],
  q: { employeeId: string; qualificationGroupIds: readonly string[]; projectId: string; phaseId: string | null; date: IsoDate },
): { rateCents: number; source: ExternalRateRow['scope'] } | null {
  const at = (list: ExternalRateRow[]) => periodAt(list, q.date);
  const steps: [ExternalRateRow['scope'], (r: ExternalRateRow) => boolean][] = [
    ['phase', (r) => r.phaseId !== null && r.phaseId === q.phaseId && (r.employeeId === null || r.employeeId === q.employeeId)],
    ['project_employee', (r) => r.projectId === q.projectId && r.employeeId === q.employeeId],
    ['project_qualification', (r) => r.projectId === q.projectId && r.qualificationGroupId !== null && q.qualificationGroupIds.includes(r.qualificationGroupId)],
    ['employee', (r) => r.employeeId === q.employeeId],
  ];
  for (const [scope, match] of steps) {
    const hit = at(rows.filter((r) => r.scope === scope && match(r)));
    if (hit) return { rateCents: hit.rateCents, source: scope };
  }
  return null;
}

/* 5.5 Fortschritt ---------------------------------------------------------------------------------- */

export type ProgressMode = 'phase_fee_weighted' | 'phase_custom_weighted' | 'total';

export const PROGRESS_MODE_LABELS: Record<ProgressMode, string> = {
  phase_fee_weighted: 'je Phase, gewichtet nach Honorar',
  phase_custom_weighted: 'je Phase, eigene Gewichtung',
  total: 'Gesamtwert',
};

/**
 * Fortschritt des Projekts in Prozent (5.5) – Basis aller Prognosen (8.3).
 * Gewichtet werden nur Blatt-Phasen; ohne Gewicht (Summe 0) ist der Fortschritt unbestimmt (null).
 */
export function projectProgress(
  mode: ProgressMode,
  leaves: readonly { progressPct: string | null; agreedFeeCents: number; weight: string | null }[],
  totalPct: string | null,
): DecimalValue | null {
  if (mode === 'total') return totalPct === null ? null : new Decimal(totalPct);
  let weightSum = new Decimal(0);
  let acc = new Decimal(0);
  for (const l of leaves) {
    const w = mode === 'phase_fee_weighted' ? new Decimal(l.agreedFeeCents) : new Decimal(l.weight ?? 0);
    weightSum = weightSum.plus(w);
    acc = acc.plus(w.times(l.progressPct ?? 0));
  }
  if (weightSum.isZero()) return null;
  return acc.dividedBy(weightSum);
}

/** Erbrachte Leistung = Fortschritt % × vereinbartes Honorar (8.3) */
export function earnedValueCents(progressPct: DecimalValue | null, agreedFeeCents: number): Cents | null {
  if (progressPct === null) return null;
  return roundToCents(progressPct.times(agreedFeeCents).dividedBy(100));
}

/* Projektnummer ----------------------------------------------------------------------------------- */

/** Vorschlag „JJJJ-NNN“: nächste freie laufende Nummer im Jahr. */
export function suggestProjectNumber(existing: readonly string[], year: number): string {
  const prefix = `${year}-`;
  let max = 0;
  for (const n of existing) {
    if (n.startsWith(prefix)) {
      const v = Number(n.slice(prefix.length));
      if (Number.isInteger(v) && v > max) max = v;
    }
  }
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}
