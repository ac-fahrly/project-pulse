import { describe, expect, it } from 'vitest';
import { isoDate } from '../versioning/dates';
import { can, effectivePermissionCodes, expandRoleAssignments, hasAnywhere, type Subject } from './authz';
import { PERMISSION_CODES, SYSTEM_ROLES } from './permissions';

const today = isoDate('2026-11-24');
const role = (key: string) => SYSTEM_ROLES.find((r) => r.key === key)!;

function subject(
  userId: string,
  ...assignments: { key: string; scopeType: Subject['grants'][number]['scopeType']; scopeId: string | null; validTo?: string }[]
): Subject {
  return {
    userId,
    grants: expandRoleAssignments(
      assignments.map((a) => ({
        permissions: role(a.key).permissions,
        scopeType: a.scopeType,
        scopeId: a.scopeId,
        validFrom: isoDate('2020-01-01'),
        validTo: a.validTo ? isoDate(a.validTo) : null,
      })),
    ),
  };
}

const projectInTeamA = { orgUnitIds: ['ou-nl', 'ou-root'], teamId: 'team-a', projectId: 'p-1' };
const projectInTeamB = { orgUnitIds: ['ou-root'], teamId: 'team-b', projectId: 'p-2' };

describe('1.4 Rollenmodell mit Geltungsbereich', () => {
  it('Geschäftsführung (Mandant) sieht alle Teams und hat alle Rechte', () => {
    const gf = subject('u-gf', { key: 'management', scopeType: 'tenant', scopeId: null });
    expect(can(gf, 'timesheet.approve', projectInTeamB, today)).toBe(true);
    expect(can(gf, 'settings.edit', {}, today)).toBe(true);
    expect(effectivePermissionCodes(gf, today)).toHaveLength(PERMISSION_CODES.length);
  });

  it('Teamleiter (Team) korrigiert und gibt nur im eigenen Team frei', () => {
    const tl = subject('u-tl', { key: 'team_lead', scopeType: 'team', scopeId: 'team-a' });
    expect(can(tl, 'timesheet.approve', projectInTeamA, today)).toBe(true);
    expect(can(tl, 'timesheet.approve', projectInTeamB, today)).toBe(false);
    expect(can(tl, 'targets.view', { teamId: 'team-a' }, today)).toBe(true);
    expect(can(tl, 'settings.edit', {}, today)).toBe(false);
  });

  it('Projektleiter (Projekt) pflegt nur den Forecast seines Projekts', () => {
    const pl = subject('u-pl', { key: 'project_lead', scopeType: 'project', scopeId: 'p-1' });
    expect(can(pl, 'forecast.edit', projectInTeamA, today)).toBe(true);
    expect(can(pl, 'forecast.edit', projectInTeamB, today)).toBe(false);
  });

  it('Mitarbeiter (eigene Daten) sieht nur Eigenes', () => {
    const ma = subject('u-ma', { key: 'employee', scopeType: 'self', scopeId: null });
    expect(can(ma, 'time.view', { ownerUserId: 'u-ma' }, today)).toBe(true);
    expect(can(ma, 'time.view', { ownerUserId: 'u-other' }, today)).toBe(false);
    expect(can(ma, 'time.view', {}, today)).toBe(false);
  });

  it('Organisationseinheit umfasst untergeordnete Einheiten über den Pfad', () => {
    const ou = subject('u-ou', { key: 'team_lead', scopeType: 'org_unit', scopeId: 'ou-nl' });
    expect(can(ou, 'time.view', projectInTeamA, today)).toBe(true);
    expect(can(ou, 'time.view', projectInTeamB, today)).toBe(false);
  });

  it('abgelaufene Zuweisungen wirken nicht mehr', () => {
    const old = subject('u-x', { key: 'management', scopeType: 'tenant', scopeId: null, validTo: '2026-06-30' });
    expect(can(old, 'org.view', {}, today)).toBe(false);
    expect(hasAnywhere(old, 'org.view', today)).toBe(false);
    expect(hasAnywhere(old, 'org.view', isoDate('2026-06-30'))).toBe(true);
  });
});
