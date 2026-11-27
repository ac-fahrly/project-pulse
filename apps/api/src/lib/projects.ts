/**
 * Projektkontext: Projektleiter „gültig ab“ → Team → OE (4.1), Rechte-Ziele (1.4), Phasen mit Summen (5.1),
 * Fortschritt (5.5) und Budgetbasis (5.2).
 */
import { schema, type Tx, inSeries } from '@pulse/db';
import {
  AFTER_COMMISSION,
  assignmentAt,
  earnedValueCents,
  isoDate,
  manualRateAt,
  monthStart,
  projectProgress,
  projectTeamAt,
  rollupPhases,
  type IsoDate,
  type ProgressMode,
  type ProjectStatus,
  type Target,
} from '@pulse/domain';
import { asc, desc, eq } from 'drizzle-orm';
import { HttpError } from '../context';
import { loadCore } from './core';
import { loadOrg, loadTeamAssignments, teamAt, type OrgSnapshot, type TeamAssignmentRow } from './org';

export interface ProjectScope {
  org: OrgSnapshot;
  teamAssignments: Map<string, TeamAssignmentRow[]>;
  managers: Map<string, { validFrom: IsoDate; employeeId: string; id: string }[]>;
}

export async function loadProjectScope(tx: Tx): Promise<ProjectScope> {
  const [org, teamAssignments, rows] = await inSeries(
    () => loadOrg(tx),
    () => loadTeamAssignments(tx),
    () => tx.select().from(schema.projectManagerAssignment).orderBy(asc(schema.projectManagerAssignment.validFrom)));
  const managers = new Map<string, { validFrom: IsoDate; employeeId: string; id: string }[]>();
  for (const r of rows) {
    const list = managers.get(r.projectId) ?? [];
    list.push({ id: r.id, validFrom: isoDate(r.validFrom), employeeId: r.employeeId });
    managers.set(r.projectId, list);
  }
  return { org, teamAssignments, managers };
}

/** Projektleiter, Team und OE des Projekts zum Datum (4.1). */
export function projectPlacement(scope: ProjectScope, projectId: string, date: IsoDate) {
  const { employeeId, teamId } = projectTeamAt(scope.managers.get(projectId) ?? [], (e, d) => teamAt(scope.teamAssignments.get(e), d), date);
  const team = scope.org.teams.find((t) => t.id === teamId) ?? null;
  const orgUnit = team ? (scope.org.units.find((u) => u.id === team.orgUnitId) ?? null) : null;
  return { managerId: employeeId, team, orgUnit, orgUnitPath: orgUnit ? scope.org.pathOf(orgUnit.id) : [] };
}

export function projectTarget(scope: ProjectScope, projectId: string, date: IsoDate): Target {
  const p = projectPlacement(scope, projectId, date);
  return { projectId, teamId: p.team?.id ?? null, orgUnitIds: p.orgUnitPath };
}

export function isCommissioned(history: readonly { status: string }[]): boolean {
  return history.some((h) => AFTER_COMMISSION.includes(h.status as ProjectStatus));
}

/** Teamleiter des Teams zum Datum (1.3). */
export async function teamLeaderAt(tx: Tx, teamId: string, date: IsoDate): Promise<string | null> {
  const rows = await tx.select().from(schema.teamLeaderAssignment).where(eq(schema.teamLeaderAssignment.teamId, teamId));
  return assignmentAt(rows.map((r) => ({ ...r, validFrom: isoDate(r.validFrom) })), date)?.employeeId ?? null;
}

/**
 * 5.2 Basis der Budgetierung: Projektstundensatz des Teamleiters des Projektteams. Von Hand hinterlegt
 * (OE des Projekts vor allgemein), sonst vom Rechenkern berechnet bzw. Durchschnitt der OE (8.1, F4/F5).
 */
export async function budgetBasis(tx: Tx, scope: ProjectScope, projectId: string, date: IsoDate) {
  const placement = projectPlacement(scope, projectId, date);
  if (!placement.team) return { leader: null, rateCents: null, rateSource: null, reason: 'Das Projekt hat keinen Projektleiter mit Team.' };
  const leaderId = await teamLeaderAt(tx, placement.team.id, date);
  if (!leaderId) return { leader: null, rateCents: null, rateSource: null, reason: `${placement.team.name} hat keinen Teamleiter.` };
  const [leader] = await tx.select().from(schema.employee).where(eq(schema.employee.id, leaderId));
  const rates = await tx.select().from(schema.hourlyRate).where(eq(schema.hourlyRate.employeeId, leaderId));
  const leaderView = { id: leaderId, name: `${leader!.shortcode} – ${leader!.firstName} ${leader!.lastName}` };
  const manual = manualRateAt(
    rates.map((r) => ({ ...r, validFrom: isoDate(r.validFrom), validTo: r.validTo ? isoDate(r.validTo) : null })),
    'project',
    date,
    placement.orgUnitPath,
  );
  if (manual !== null) return { leader: leaderView, rateCents: manual, rateSource: 'manual' as const, reason: null };
  const { book } = await loadCore(tx, { projectIds: [] });
  const eff = book.effective(leaderId, 'project', monthStart(date));
  if (eff.rateCents === null) {
    return {
      leader: leaderView,
      rateCents: null,
      rateSource: null,
      reason: `Für ${leaderView.name} lässt sich noch kein Projektstundensatz berechnen (frühestens ab dem 2. Beschäftigungsmonat, 8.1); bitte von Hand hinterlegen (Mitarbeiter → Lohnkosten und Sätze).`,
    };
  }
  return { leader: leaderView, rateCents: eff.rateCents, rateSource: eff.source, reason: null };
}

type PhaseRow = typeof schema.phase.$inferSelect;
type ProgressRow = { phaseId: string | null; progressPct: string; date: string };

/** Phasen mit Summen, letztem Fortschritt und Markern; Projektfortschritt nach Modus (5.1, 5.5). */
export async function loadPhases(tx: Tx, projectId: string, mode: ProgressMode) {
  const [phases, progress, markers] = await inSeries(
    () => tx.select().from(schema.phase).where(eq(schema.phase.projectId, projectId)),
    () => tx
      .select()
      .from(schema.progressEntry)
      .where(eq(schema.progressEntry.projectId, projectId))
      .orderBy(desc(schema.progressEntry.date), desc(schema.progressEntry.createdAt)),
    () => tx.select().from(schema.phaseMarker).innerJoin(schema.phase, eq(schema.phase.id, schema.phaseMarker.phaseId)).where(eq(schema.phase.projectId, projectId)));
  return buildPhaseView(phases, progress, markers.map((m) => m.phase_marker), mode);
}

/**
 * Reine Aufbereitung (auch für viele Projekte auf einmal, 9.3): `progress` absteigend nach Datum/Erfassung sortiert.
 */
export function buildPhaseView(
  phases: readonly PhaseRow[],
  progress: readonly ProgressRow[],
  markers: readonly { phaseId: string; markerId: string }[],
  mode: ProgressMode,
) {
  const { order, rollup } = rollupPhases(phases);
  const latest = new Map<string | null, { pct: string; date: string }>();
  for (const e of progress) if (!latest.has(e.phaseId)) latest.set(e.phaseId, { pct: e.progressPct, date: e.date });

  const byId = new Map(phases.map((p) => [p.id, p]));
  const leaves = phases.filter((p) => rollup.get(p.id)?.isLeaf);
  const leafInput = leaves.map((p) => ({ progressPct: latest.get(p.id)?.pct ?? null, agreedFeeCents: p.agreedFeeCents, weight: p.progressWeight }));
  const totalPct = projectProgress(mode, leafInput, latest.get(null)?.pct ?? null);
  // Fortschritt übergeordneter Phasen: nach Honorar der Unterphasen gewichtet (Anzeige)
  const parentPct = (id: string): string | null => {
    const kids = phases.filter((p) => p.parentId === id);
    const list = kids.flatMap((k) => (rollup.get(k.id)?.isLeaf ? [k] : []));
    const inner = kids.filter((k) => !rollup.get(k.id)?.isLeaf);
    const entries = [
      ...list.map((k) => ({ progressPct: latest.get(k.id)?.pct ?? null, agreedFeeCents: k.agreedFeeCents, weight: k.progressWeight })),
      ...inner.map((k) => ({ progressPct: parentPct(k.id), agreedFeeCents: rollup.get(k.id)!.agreedFeeCents, weight: null })),
    ];
    // ohne erfassten Fortschritt in den Unterphasen bleibt auch die übergeordnete Phase leer
    if (entries.every((e) => e.progressPct === null)) return null;
    return projectProgress('phase_fee_weighted', entries, null)?.toFixed(2) ?? null;
  };

  const totalFee = leaves.reduce((s, p) => s + p.agreedFeeCents, 0);
  const totalPlan = leaves.reduce((s, p) => s + p.planMinutes, 0);
  // Datum der letzten Fortschrittsmeldung im Projekt (Phase oder Gesamtwert)
  const lastProgressDate = progress[0]?.date ?? null;
  return {
    rows: order.map((id) => {
      const p = byId.get(id)!;
      const r = rollup.get(id)!;
      return {
        ...p,
        isLeaf: r.isLeaf,
        depth: r.depth,
        agreedFeeCents: r.agreedFeeCents,
        planMinutes: r.planMinutes,
        progressPct: r.isLeaf ? (latest.get(id)?.pct ?? null) : parentPct(id),
        progressDate: latest.get(id)?.date ?? null,
        markerIds: markers.filter((m) => m.phaseId === id).map((m) => m.markerId),
      };
    }),
    totals: {
      agreedFeeCents: totalFee,
      planMinutes: totalPlan,
      progressPct: totalPct?.toFixed(2) ?? null,
      earnedValueCents: earnedValueCents(totalPct, totalFee),
      totalProgress: latest.get(null) ?? null,
      lastProgressDate,
    },
  };
}

export async function loadProjectRow(tx: Tx, id: string) {
  const [p] = await tx.select().from(schema.project).where(eq(schema.project.id, id));
  if (!p) throw new HttpError(404, 'not_found', 'Projekt nicht gefunden.');
  return p;
}
