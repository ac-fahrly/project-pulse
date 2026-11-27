/**
 * Anfragekontext: angemeldeter Nutzer, aktiver Mandant, Rechte (1.4) und DB-Zugriff mit gesetztem Mandanten (1.5.1).
 */
import { withContext, type Db, type Tx, schema, inSeries } from '@pulse/db';
import {
  addDays,
  assertCan,
  can as canDo,
  disabledPermissions,
  expandRoleAssignments,
  hasAnywhere,
  isoDate,
  isPermissionCode,
  resolveModules,
  ForbiddenError,
  type Grant,
  type IsoDate,
  type PermissionCode,
  type ScopeType,
  type Subject,
  type Target,
} from '@pulse/domain';
import { and, eq } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from './config';
import { readSession, writeSession } from './session';

export interface AuthContext {
  userId: string;
  tenantId: string;
  membershipId: string;
  subject: Subject;
  today: IsoDate;
  /** Führt `fn` in einer Transaktion mit gesetztem Mandanten aus. */
  db: <T>(fn: (tx: Tx) => Promise<T>, changeReason?: string) => Promise<T>;
  can: (permission: PermissionCode, target: Target) => boolean;
  require: (permission: PermissionCode, target: Target) => void;
  requireAnywhere: (permission: PermissionCode) => void;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext;
  }
}

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Heutiges Datum in deutscher Zeit (Stichtag für gültig-ab-Prüfungen). */
export function todayBerlin(now = new Date()): IsoDate {
  return isoDate(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(now));
}

/** Einzelrechte einer vorbelegten Rolle im Mandanten (1.4). */
async function systemRolePermissions(tx: Tx, key: 'team_lead' | 'project_lead'): Promise<PermissionCode[]> {
  const { role, rolePermission } = schema;
  const perms = await tx
    .select({ code: rolePermission.permissionCode })
    .from(rolePermission)
    .innerJoin(role, and(eq(role.id, rolePermission.roleId), eq(role.tenantId, rolePermission.tenantId)))
    .where(eq(role.systemKey, key));
  return perms.map((p) => p.code).filter(isPermissionCode);
}

/**
 * Zuordnungen „gültig ab“ (je Ziel sortiert) in Gültigkeitsfenster des Nutzers übersetzen:
 * eine Zuordnung gilt bis zum Vortag der nächsten Zuordnung desselben Ziels.
 */
function windowsOf(rows: { targetId: string; userId: string | null; validFrom: string }[], userId: string) {
  const sorted = [...rows].sort((a, b) => (a.targetId === b.targetId ? (a.validFrom < b.validFrom ? -1 : 1) : a.targetId < b.targetId ? -1 : 1));
  const windows: { targetId: string; from: IsoDate; to: IsoDate | null }[] = [];
  sorted.forEach((a, i) => {
    if (a.userId !== userId) return;
    const next = sorted[i + 1];
    const to = next && next.targetId === a.targetId ? addDays(isoDate(next.validFrom), -1) : null;
    windows.push({ targetId: a.targetId, from: isoDate(a.validFrom), to });
  });
  return windows;
}

/**
 * Abgeleitete Rollen (1.3, 1.4, 4.1): Teamleiter aus `team_leader_assignment` (Geltung Team),
 * Projektleiter aus `project_manager_assignment` (Geltung Projekt) – jeweils solange die Zuordnung gilt.
 */
async function derivedGrants(tx: Tx, userId: string): Promise<Grant[]> {
  const { employee, teamLeaderAssignment, projectManagerAssignment } = schema;
  const [leaders, managers] = await inSeries(
    () => tx
      .select({ targetId: teamLeaderAssignment.teamId, validFrom: teamLeaderAssignment.validFrom, userId: employee.userId })
      .from(teamLeaderAssignment)
      .leftJoin(employee, eq(employee.id, teamLeaderAssignment.employeeId)),
    () => tx
      .select({ targetId: projectManagerAssignment.projectId, validFrom: projectManagerAssignment.validFrom, userId: employee.userId })
      .from(projectManagerAssignment)
      .innerJoin(employee, eq(employee.id, projectManagerAssignment.employeeId)));
  const grants: Grant[] = [];
  const teamWindows = windowsOf(leaders, userId);
  if (teamWindows.length > 0) {
    const codes = await systemRolePermissions(tx, 'team_lead');
    for (const w of teamWindows) {
      for (const permission of codes) grants.push({ permission, scopeType: 'team', scopeId: w.targetId, validFrom: w.from, validTo: w.to });
    }
  }
  const projectWindows = windowsOf(managers, userId);
  if (projectWindows.length > 0) {
    const codes = await systemRolePermissions(tx, 'project_lead');
    for (const w of projectWindows) {
      for (const permission of codes) grants.push({ permission, scopeType: 'project', scopeId: w.targetId, validFrom: w.from, validTo: w.to });
    }
  }
  return grants;
}

/** Lädt die Rechte eines Nutzers im Mandanten (Rollenzuweisungen → Einzelrechte). */
export async function loadSubject(tx: Tx, userId: string): Promise<Subject> {
  const { roleAssignment, rolePermission, tenantMembership } = schema;
  const rows = await tx
    .select({
      permission: rolePermission.permissionCode,
      scopeType: roleAssignment.scopeType,
      scopeId: roleAssignment.scopeId,
      validFrom: roleAssignment.validFrom,
      validTo: roleAssignment.validTo,
    })
    .from(roleAssignment)
    .innerJoin(tenantMembership, eq(tenantMembership.id, roleAssignment.membershipId))
    .innerJoin(
      rolePermission,
      and(eq(rolePermission.roleId, roleAssignment.roleId), eq(rolePermission.tenantId, roleAssignment.tenantId)),
    )
    .where(and(eq(tenantMembership.userId, userId), eq(tenantMembership.active, true)));
  const grants = expandRoleAssignments(
    rows
      .filter((r) => isPermissionCode(r.permission))
      .map((r) => ({
        permissions: [r.permission as PermissionCode],
        scopeType: r.scopeType as ScopeType,
        scopeId: r.scopeId,
        validFrom: isoDate(r.validFrom),
        validTo: r.validTo ? isoDate(r.validTo) : null,
      })),
  );
  grants.push(...(await derivedGrants(tx, userId)));
  return { userId, grants };
}

/**
 * preHandler: prüft Sitzung und Mitgliedschaft im aktiven Mandanten und hängt `req.auth` an.
 * 401 ohne gültige Sitzung, 409 wenn kein Mandant gewählt ist oder die Mitgliedschaft fehlt.
 */
export function authenticate(db: Db, config: Config) {
  // MVP-Zuschnitt: Rechte abgeschalteter Module gelten nicht (auch nicht für Zähler und Freigabelisten)
  const offPermissions = disabledPermissions(resolveModules(config.PULSE_MODULES));
  return async function (req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const session = readSession(req);
    if (!session) throw new HttpError(401, 'unauthenticated', 'Bitte melden Sie sich an.');
    if (!session.tid) throw new HttpError(409, 'no_tenant', 'Bitte wählen Sie eine Firma.');
    const tenantId = session.tid;
    const userId = session.uid;

    const loaded = await withContext(db, { userId, tenantId }, async (tx) => {
      const [membership] = await tx
        .select({ id: schema.tenantMembership.id })
        .from(schema.tenantMembership)
        .innerJoin(schema.userAccount, eq(schema.userAccount.id, schema.tenantMembership.userId))
        .where(
          and(
            eq(schema.tenantMembership.userId, userId),
            eq(schema.tenantMembership.tenantId, tenantId),
            eq(schema.tenantMembership.active, true),
            eq(schema.userAccount.active, true),
          ),
        );
      if (!membership) return null;
      return { membershipId: membership.id, subject: await loadSubject(tx, userId) };
    });
    if (!loaded) throw new HttpError(401, 'no_membership', 'Kein Zugriff auf diese Firma.');

    const today = todayBerlin();
    const subject: Subject = offPermissions.size
      ? { ...loaded.subject, grants: loaded.subject.grants.filter((g) => !offPermissions.has(g.permission)) }
      : loaded.subject;
    req.auth = {
      userId,
      tenantId,
      membershipId: loaded.membershipId,
      subject,
      today,
      db: (fn, changeReason) => withContext(db, { userId, tenantId, changeReason: changeReason ?? null }, fn),
      can: (permission, target) => canDo(subject, permission, target, today),
      require: (permission, target) => assertCan(subject, permission, target, today),
      requireAnywhere: (permission) => {
        if (!hasAnywhere(subject, permission, today)) throw new ForbiddenError(permission);
      },
    };
    // Leerlauf-Abmeldung: Ablauf bei Aktivität verlängern (11.4)
    writeSession(reply, config, { uid: userId, tid: tenantId });
  };
}
