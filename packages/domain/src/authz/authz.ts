/**
 * Serverseitige Rechteprüfung (1.4, Grundregel 5).
 * Ein Recht gilt, wenn eine Zuweisung dieses Recht enthält, am Stichtag gültig ist und ihr Geltungsbereich
 * das Ziel umfasst: Mandant ⊇ Organisationseinheit ⊇ Team ⊇ Projekt; „self“ = eigene Daten.
 */
import type { IsoDate } from '../versioning/dates';
import type { PermissionCode, ScopeType } from './permissions';

export interface Grant {
  permission: PermissionCode;
  scopeType: ScopeType;
  scopeId: string | null;
  validFrom: IsoDate;
  validTo: IsoDate | null;
}

export interface Subject {
  userId: string;
  grants: readonly Grant[];
}

/**
 * Kontext des Datensatzes, auf den zugegriffen wird – von der API zum Stichtag aufgelöst.
 * Ein Projekt trägt Team und Organisationseinheiten seines Projektleiters (4.1).
 * Ein leeres Ziel steht für mandantenweite Daten (z. B. Einrichtung) und ist nur mit Mandanten-Geltung erreichbar.
 */
export interface Target {
  /** Organisationseinheit und alle übergeordneten Einheiten. */
  orgUnitIds?: readonly string[];
  teamId?: string | null;
  projectId?: string | null;
  /** Nutzer, dem die Daten gehören (z. B. eigene Zeiteinträge). */
  ownerUserId?: string | null;
}

function isActive(grant: Grant, today: IsoDate): boolean {
  return grant.validFrom <= today && (grant.validTo === null || today <= grant.validTo);
}

export function scopeCovers(grant: Grant, target: Target, subject: Subject): boolean {
  switch (grant.scopeType) {
    case 'tenant':
      return true;
    case 'org_unit':
      return grant.scopeId !== null && (target.orgUnitIds ?? []).includes(grant.scopeId);
    case 'team':
      return grant.scopeId !== null && target.teamId === grant.scopeId;
    case 'project':
      return grant.scopeId !== null && target.projectId === grant.scopeId;
    case 'self':
      return target.ownerUserId != null && target.ownerUserId === subject.userId;
  }
}

export function can(subject: Subject, permission: PermissionCode, target: Target, today: IsoDate): boolean {
  return subject.grants.some(
    (g) => g.permission === permission && isActive(g, today) && scopeCovers(g, target, subject),
  );
}

/** Hat der Nutzer das Recht in irgendeinem Geltungsbereich? Steuert die Sichtbarkeit von Menüpunkten (1.4). */
export function hasAnywhere(subject: Subject, permission: PermissionCode, today: IsoDate): boolean {
  return subject.grants.some((g) => g.permission === permission && isActive(g, today));
}

export function effectivePermissionCodes(subject: Subject, today: IsoDate): PermissionCode[] {
  const codes = new Set<PermissionCode>();
  for (const g of subject.grants) if (isActive(g, today)) codes.add(g.permission);
  return [...codes].sort();
}

/** Erweitert Rollen-Zuweisungen zu Einzelrechten. */
export function expandRoleAssignments(
  assignments: readonly {
    permissions: readonly PermissionCode[];
    scopeType: ScopeType;
    scopeId: string | null;
    validFrom: IsoDate;
    validTo: IsoDate | null;
  }[],
): Grant[] {
  return assignments.flatMap((a) =>
    a.permissions.map((permission) => ({
      permission,
      scopeType: a.scopeType,
      scopeId: a.scopeId,
      validFrom: a.validFrom,
      validTo: a.validTo,
    })),
  );
}

export class ForbiddenError extends Error {
  constructor(readonly permission: PermissionCode) {
    super(`Keine Berechtigung: ${permission}`);
    this.name = 'ForbiddenError';
  }
}

export function assertCan(subject: Subject, permission: PermissionCode, target: Target, today: IsoDate): void {
  if (!can(subject, permission, target, today)) throw new ForbiddenError(permission);
}
