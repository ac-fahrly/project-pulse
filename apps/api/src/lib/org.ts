/**
 * Organisationskontext zum Stichtag: OE-Pfade, Team und OE eines Mitarbeiters (Team bestimmt die OE,
 * Entscheidung Phase 2), Rechte-Ziele (1.4) und Sperrdatum für rückwirkende Versionen (F8).
 */
import { schema, type Tx } from '@pulse/db';
import { addDays, assignmentAt, isoDate, monthEnd, type IsoDate, type Target } from '@pulse/domain';
import { and, asc, eq, isNotNull } from 'drizzle-orm';

export interface OrgSnapshot {
  units: (typeof schema.orgUnit.$inferSelect)[];
  teams: (typeof schema.team.$inferSelect)[];
  /** OE und alle übergeordneten Einheiten, von unten nach oben */
  pathOf: (orgUnitId: string) => string[];
}

export async function loadOrg(tx: Tx): Promise<OrgSnapshot> {
  const units = await tx.select().from(schema.orgUnit).orderBy(asc(schema.orgUnit.name));
  const teams = await tx.select().from(schema.team).orderBy(asc(schema.team.name));
  const byId = new Map(units.map((u) => [u.id, u]));
  const pathOf = (id: string) => {
    const path: string[] = [];
    let cur = byId.get(id);
    while (cur && !path.includes(cur.id)) {
      path.push(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return path;
  };
  return { units, teams, pathOf };
}

export interface TeamAssignmentRow {
  employeeId: string;
  teamId: string;
  validFrom: IsoDate;
}

export async function loadTeamAssignments(tx: Tx): Promise<Map<string, TeamAssignmentRow[]>> {
  const rows = await tx
    .select({
      employeeId: schema.employeeTeamAssignment.employeeId,
      teamId: schema.employeeTeamAssignment.teamId,
      validFrom: schema.employeeTeamAssignment.validFrom,
    })
    .from(schema.employeeTeamAssignment);
  const map = new Map<string, TeamAssignmentRow[]>();
  for (const r of rows) {
    const list = map.get(r.employeeId) ?? [];
    list.push({ ...r, validFrom: isoDate(r.validFrom) });
    map.set(r.employeeId, list);
  }
  return map;
}

/** Team am Stichtag; vor dem ersten Eintritt die erste, sonst die gültige Zuordnung. */
export function teamAt(assignments: readonly TeamAssignmentRow[] | undefined, date: IsoDate): string | null {
  if (!assignments || assignments.length === 0) return null;
  const current = assignmentAt(assignments, date);
  if (current) return current.teamId;
  return [...assignments].sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1))[0]!.teamId;
}

/** Rechte-Ziel eines Mitarbeiters zum Stichtag (für employee.view / master.edit). */
export function employeeTarget(
  org: OrgSnapshot,
  emp: { id: string; userId: string | null },
  assignments: readonly TeamAssignmentRow[] | undefined,
  date: IsoDate,
): Target {
  const teamId = teamAt(assignments, date);
  const t = org.teams.find((x) => x.id === teamId);
  return { teamId, orgUnitIds: t ? org.pathOf(t.orgUnitId) : [], ownerUserId: emp.userId };
}

export function teamTarget(org: OrgSnapshot, teamId: string): Target {
  const t = org.teams.find((x) => x.id === teamId);
  return { teamId, orgUnitIds: t ? org.pathOf(t.orgUnitId) : [] };
}

export function orgUnitTarget(org: OrgSnapshot, orgUnitId: string): Target {
  return { orgUnitIds: org.pathOf(orgUnitId) };
}

/**
 * Bis zu welchem Tag ist die Vergangenheit gesperrt (F8)? Gesperrte Wirtschaftsjahre (10.3) und – je Mitarbeiter –
 * freigegebene Stundenzettel-Monate (6.1).
 */
export async function lockedThrough(tx: Tx, employeeId?: string): Promise<IsoDate | null> {
  const years = await tx
    .select({ year: schema.fiscalYear.year })
    .from(schema.fiscalYear)
    .where(isNotNull(schema.fiscalYear.lockedAt));
  let locked: IsoDate | null = years.length ? addDays(isoDate(`${Math.max(...years.map((y) => y.year)) + 1}-01-01`), -1) : null;
  if (employeeId) {
    const months = await tx
      .select({ month: schema.timesheetMonth.month })
      .from(schema.timesheetMonth)
      .where(and(eq(schema.timesheetMonth.employeeId, employeeId), eq(schema.timesheetMonth.status, 'approved')));
    for (const m of months) {
      const end = monthEnd(isoDate(m.month));
      if (locked === null || end > locked) locked = end;
    }
  }
  return locked;
}
