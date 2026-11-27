/**
 * Organisation (1.2, 1.3) und Rollenmodell (1.4).
 * Organisationseinheiten tragen nur Abweichungen vom Mandanten; Teams gehören zu genau einer OE und können
 * nicht verschoben werden (sonst änderte sich die OE-Zuordnung der Vergangenheit). Teamleiter „gültig ab“.
 */
import { schema, type Db } from '@pulse/db';
import { assertCanAppendVersion, isoDate, PERMISSIONS, SCOPE_LABELS, type ScopeType, VersioningError } from '@pulse/domain';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { loadOrg, loadTeamAssignments, lockedThrough, orgUnitTarget, teamAt, teamTarget } from '../lib/org';
import { assertHolidayRegion, conflictFrom, IdParams, zDate, zName, zText } from '../lib/validation';

const OrgUnitBody = z
  .object({
    parentId: z.uuid(),
    name: zName(),
    /** Kürzel für Rechnungsnummern ({OE}, eigene Nummernkreise, 7.1) */
    shortCode: zText(10),
    street: zText(),
    postalCode: zText(20),
    city: zText(),
    country: zText(2),
    isProfitCenter: z.boolean().default(false),
    holidayCountry: zText(2),
    holidayRegion: zText(10),
    notes: zText(2000),
  })
  .strict();

const TeamBody = z.object({ orgUnitId: z.uuid(), name: zName(), isOverhead: z.boolean().default(false) }).strict();
const TeamPatch = z.object({ name: zName(), isOverhead: z.boolean(), active: z.boolean() }).partial().strict();
const LeaderBody = z.object({ employeeId: z.uuid().nullable(), validFrom: zDate }).strict();

export async function organizationRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /** Organisationsstruktur: Einheiten, Teams, Teamleiter (aktuell + Verlauf), Mitarbeiterzahl je Team. */
  app.get('/org/structure', async (req) => {
    req.auth.requireAnywhere('org.view');
    return req.auth.db(async (tx) => {
      const [t] = await tx
        .select({ id: schema.tenant.id, name: schema.tenant.name, country: schema.tenant.country, region: schema.tenant.region })
        .from(schema.tenant)
        .where(eq(schema.tenant.id, req.auth.tenantId));
      const org = await loadOrg(tx);
      const leaders = await tx
        .select({
          id: schema.teamLeaderAssignment.id,
          teamId: schema.teamLeaderAssignment.teamId,
          employeeId: schema.teamLeaderAssignment.employeeId,
          validFrom: schema.teamLeaderAssignment.validFrom,
          shortcode: schema.employee.shortcode,
          firstName: schema.employee.firstName,
          lastName: schema.employee.lastName,
        })
        .from(schema.teamLeaderAssignment)
        .leftJoin(schema.employee, eq(schema.employee.id, schema.teamLeaderAssignment.employeeId))
        .orderBy(asc(schema.teamLeaderAssignment.validFrom));
      const assignments = await loadTeamAssignments(tx);
      const today = req.auth.today;
      const memberCount = new Map<string, number>();
      for (const [, list] of assignments) {
        const tid = teamAt(list, today);
        if (tid) memberCount.set(tid, (memberCount.get(tid) ?? 0) + 1);
      }
      const leaderView = (teamId: string) => {
        const history = leaders
          .filter((l) => l.teamId === teamId)
          .map((l) => ({
            id: l.id,
            employeeId: l.employeeId,
            name: l.employeeId ? `${l.shortcode} – ${l.firstName} ${l.lastName}` : null,
            validFrom: l.validFrom,
          }));
        const current = [...history].reverse().find((h) => h.validFrom <= today) ?? null;
        return { current, history };
      };
      return {
        tenant: t,
        orgUnits: org.units.map((u) => ({
          id: u.id,
          parentId: u.parentId,
          name: u.name,
          street: u.street,
          postalCode: u.postalCode,
          city: u.city,
          country: u.country,
          isProfitCenter: u.isProfitCenter,
          holidayCountry: u.holidayCountry,
          holidayRegion: u.holidayRegion,
          notes: u.notes,
          canEdit: req.auth.can('org.edit', orgUnitTarget(org, u.id)),
          teams: org.teams
            .filter((tm) => tm.orgUnitId === u.id)
            .map((tm) => ({
              id: tm.id,
              name: tm.name,
              isOverhead: tm.isOverhead,
              active: tm.active,
              members: memberCount.get(tm.id) ?? 0,
              leader: leaderView(tm.id),
            })),
        })),
      };
    });
  });

  app.post('/org/units', async (req) => {
    const body = OrgUnitBody.parse(req.body);
    assertHolidayRegion(body.holidayCountry, body.holidayRegion);
    return req.auth.db(async (tx) => {
      const org = await loadOrg(tx);
      if (!org.units.some((u) => u.id === body.parentId)) throw new HttpError(400, 'validation', 'Übergeordnete Einheit fehlt.');
      req.auth.require('org.edit', orgUnitTarget(org, body.parentId));
      const [row] = await tx
        .insert(schema.orgUnit)
        .values({ ...body, tenantId: req.auth.tenantId })
        .returning({ id: schema.orgUnit.id });
      return row;
    });
  });

  app.patch('/org/units/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = OrgUnitBody.partial().strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const org = await loadOrg(tx);
      const unit = org.units.find((u) => u.id === id);
      if (!unit) throw new HttpError(404, 'not_found', 'Organisationseinheit nicht gefunden.');
      req.auth.require('org.edit', orgUnitTarget(org, id));
      if (body.parentId !== undefined) {
        if (unit.parentId === null) throw new HttpError(400, 'validation', 'Die oberste Einheit (Firma) hat keine übergeordnete Einheit.');
        if (org.pathOf(body.parentId).includes(id)) throw new HttpError(400, 'validation', 'Eine Einheit kann nicht unter sich selbst hängen.');
        req.auth.require('org.edit', orgUnitTarget(org, body.parentId));
      }
      const country = body.holidayCountry !== undefined ? body.holidayCountry : unit.holidayCountry;
      const region = body.holidayRegion !== undefined ? body.holidayRegion : unit.holidayRegion;
      assertHolidayRegion(country, region);
      await tx.update(schema.orgUnit).set(body).where(eq(schema.orgUnit.id, id));
      return { ok: true };
    });
  });

  app.delete('/org/units/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const org = await loadOrg(tx);
      const unit = org.units.find((u) => u.id === id);
      if (!unit) throw new HttpError(404, 'not_found', 'Organisationseinheit nicht gefunden.');
      req.auth.require('org.edit', orgUnitTarget(org, id));
      if (unit.parentId === null) throw new HttpError(409, 'conflict', 'Die oberste Einheit (Firma) kann nicht gelöscht werden.');
      if (org.units.some((u) => u.parentId === id) || org.teams.some((t) => t.orgUnitId === id)) {
        throw new HttpError(409, 'in_use', 'Die Einheit hat noch Teams oder untergeordnete Einheiten.');
      }
      try {
        await tx.delete(schema.orgUnit).where(eq(schema.orgUnit.id, id));
      } catch (e) {
        conflictFrom(e, {});
      }
      return { ok: true };
    });
  });

  app.post('/org/teams', async (req) => {
    const body = TeamBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const org = await loadOrg(tx);
      if (!org.units.some((u) => u.id === body.orgUnitId)) throw new HttpError(400, 'validation', 'Organisationseinheit fehlt.');
      req.auth.require('org.edit', orgUnitTarget(org, body.orgUnitId));
      try {
        const [row] = await tx.insert(schema.team).values({ ...body, tenantId: req.auth.tenantId }).returning({ id: schema.team.id });
        return row;
      } catch (e) {
        conflictFrom(e, { team_tenant_name_uq: 'Ein Team mit diesem Namen gibt es bereits.' });
      }
    });
  });

  app.patch('/org/teams/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = TeamPatch.parse(req.body);
    return req.auth.db(async (tx) => {
      const org = await loadOrg(tx);
      if (!org.teams.some((t) => t.id === id)) throw new HttpError(404, 'not_found', 'Team nicht gefunden.');
      req.auth.require('org.edit', teamTarget(org, id));
      try {
        await tx.update(schema.team).set(body).where(eq(schema.team.id, id));
      } catch (e) {
        conflictFrom(e, { team_tenant_name_uq: 'Ein Team mit diesem Namen gibt es bereits.' });
      }
      return { ok: true };
    });
  });

  /** 1.3 neuer Teamleiter ab Datum (oder „kein Teamleiter“ mit employeeId null). */
  app.post('/org/teams/:id/leaders', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = LeaderBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const org = await loadOrg(tx);
      const t = org.teams.find((x) => x.id === id);
      if (!t) throw new HttpError(404, 'not_found', 'Team nicht gefunden.');
      req.auth.require('org.edit', teamTarget(org, id));
      if (t.isOverhead && body.employeeId) throw new HttpError(400, 'validation', 'Overhead-Teams tragen keine Ziele und haben keinen Teamleiter.');
      const existing = await tx.select().from(schema.teamLeaderAssignment).where(eq(schema.teamLeaderAssignment.teamId, id));
      try {
        assertCanAppendVersion(existing.map((e) => ({ validFrom: isoDate(e.validFrom) })), isoDate(body.validFrom), await lockedThrough(tx));
      } catch (e) {
        if (e instanceof VersioningError) throw new HttpError(409, e.code, e.message);
        throw e;
      }
      if (body.employeeId) {
        const assignments = await loadTeamAssignments(tx);
        if (teamAt(assignments.get(body.employeeId), isoDate(body.validFrom)) !== id) {
          throw new HttpError(400, 'validation', 'Der Teamleiter muss zum Stichtag Mitglied des Teams sein.');
        }
      }
      const [row] = await tx
        .insert(schema.teamLeaderAssignment)
        .values({ tenantId: req.auth.tenantId, teamId: id, employeeId: body.employeeId, validFrom: body.validFrom })
        .returning({ id: schema.teamLeaderAssignment.id });
      return row;
    });
  });

  /** Korrektur: nur noch nicht begonnene Teamleiter-Zuordnungen lassen sich entfernen. */
  app.delete('/org/teams/:id/leaders/:leaderId', async (req) => {
    const { id, leaderId } = z.object({ id: z.uuid(), leaderId: z.uuid() }).parse(req.params);
    return req.auth.db(async (tx) => {
      const org = await loadOrg(tx);
      req.auth.require('org.edit', teamTarget(org, id));
      const [row] = await tx
        .select()
        .from(schema.teamLeaderAssignment)
        .where(and(eq(schema.teamLeaderAssignment.id, leaderId), eq(schema.teamLeaderAssignment.teamId, id)));
      if (!row) throw new HttpError(404, 'not_found', 'Zuordnung nicht gefunden.');
      if (row.validFrom <= req.auth.today) throw new HttpError(409, 'in_past', 'Bereits begonnene Zuordnungen bleiben erhalten (Grundregel 2).');
      await tx.delete(schema.teamLeaderAssignment).where(eq(schema.teamLeaderAssignment.id, leaderId));
      return { ok: true };
    });
  });

  /** 1.4 Rollen mit Einzelrechten und Zuweisungen (mandantenweit „Nutzer, Rollen und Rechte verwalten“). */
  app.get('/access/roles', async (req) => {
    req.auth.require('users.manage', {});
    return req.auth.db(async (tx) => {
      const roles = await tx.select().from(schema.role).orderBy(asc(schema.role.name));
      const perms = await tx.select().from(schema.rolePermission);
      const assignments = await tx
        .select({
          id: schema.roleAssignment.id,
          roleId: schema.roleAssignment.roleId,
          membershipId: schema.roleAssignment.membershipId,
          scopeType: schema.roleAssignment.scopeType,
          scopeId: schema.roleAssignment.scopeId,
          validFrom: schema.roleAssignment.validFrom,
          validTo: schema.roleAssignment.validTo,
          userName: schema.userAccount.displayName,
          shortcode: schema.userAccount.loginShortcode,
        })
        .from(schema.roleAssignment)
        .innerJoin(schema.tenantMembership, eq(schema.tenantMembership.id, schema.roleAssignment.membershipId))
        .innerJoin(schema.userAccount, eq(schema.userAccount.id, schema.tenantMembership.userId))
        .orderBy(asc(schema.userAccount.loginShortcode));
      const org = await loadOrg(tx);
      const scopeName = (id: string | null) =>
        id === null ? null : ([...org.units, ...org.teams].find((x) => x.id === id)?.name ?? id);

      return {
        roles: roles.map((r) => ({
          id: r.id,
          name: r.name,
          systemKey: r.systemKey,
          defaultScope: SCOPE_LABELS[r.defaultScopeType as ScopeType],
          permissions: perms
            .filter((p) => p.roleId === r.id)
            .map((p) => ({ code: p.permissionCode, label: PERMISSIONS[p.permissionCode as keyof typeof PERMISSIONS]?.label ?? p.permissionCode })),
          assignments: assignments
            .filter((a) => a.roleId === r.id)
            .map((a) => ({
              id: a.id,
              user: `${a.shortcode} – ${a.userName}`,
              scope: SCOPE_LABELS[a.scopeType as ScopeType],
              scopeName: scopeName(a.scopeId),
              validFrom: a.validFrom,
              validTo: a.validTo,
            })),
        })),
      };
    });
  });
  /* 1.4 Rollen zuweisen und beenden (Zugänge verwalten, Betrieb ohne Demodaten) -------------------------------- */

  /** Nutzer mit Zugang zu dieser Firma (Auswahl beim Zuweisen) */
  app.get('/access/members', async (req) => {
    req.auth.require('users.manage', {});
    return req.auth.db(async (tx) =>
      (
        await tx
          .select({ membershipId: schema.tenantMembership.id, shortcode: schema.userAccount.loginShortcode, name: schema.userAccount.displayName })
          .from(schema.tenantMembership)
          .innerJoin(schema.userAccount, eq(schema.userAccount.id, schema.tenantMembership.userId))
          .where(eq(schema.tenantMembership.active, true))
          .orderBy(asc(schema.userAccount.loginShortcode))
      ).map((m) => ({ membershipId: m.membershipId, label: `${m.shortcode} – ${m.name}` })),
    );
  });

  const AssignmentBody = z
    .object({
      roleId: z.uuid(),
      membershipId: z.uuid(),
      scopeType: z.enum(['tenant', 'org_unit', 'team', 'self']),
      scopeId: z.uuid().nullable(),
      validFrom: zDate,
    })
    .strict();

  app.post('/access/assignments', async (req) => {
    const body = AssignmentBody.parse(req.body);
    req.auth.require('users.manage', {});
    if ((body.scopeType === 'tenant' || body.scopeType === 'self') !== (body.scopeId === null)) {
      throw new HttpError(400, 'validation', 'Für Organisationseinheit oder Team bitte den Bereich wählen.');
    }
    return req.auth.db(async (tx) => {
      const [role] = await tx.select().from(schema.role).where(eq(schema.role.id, body.roleId));
      if (!role) throw new HttpError(404, 'not_found', 'Rolle nicht gefunden.');
      const [m] = await tx.select().from(schema.tenantMembership).where(eq(schema.tenantMembership.id, body.membershipId));
      if (!m || !m.active) throw new HttpError(404, 'not_found', 'Zugang nicht gefunden.');
      if (body.scopeId) {
        const org = await loadOrg(tx);
        const list = body.scopeType === 'org_unit' ? org.units : org.teams;
        if (!list.some((x) => x.id === body.scopeId)) throw new HttpError(400, 'validation', 'Unbekannter Bereich.');
      }
      const [row] = await tx
        .insert(schema.roleAssignment)
        .values({ tenantId: req.auth.tenantId, ...body })
        .returning({ id: schema.roleAssignment.id });
      return { id: row!.id };
    });
  });

  /** Zuweisung beenden („gültig bis“); eine noch nicht begonnene Zuweisung wird gelöscht. Vergangenes bleibt. */
  app.post('/access/assignments/:id/end', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { validTo } = z.object({ validTo: zDate }).strict().parse(req.body);
    req.auth.require('users.manage', {});
    return req.auth.db(async (tx) => {
      const [a] = await tx.select().from(schema.roleAssignment).where(eq(schema.roleAssignment.id, id));
      if (!a) throw new HttpError(404, 'not_found', 'Zuweisung nicht gefunden.');
      if (a.validTo !== null && a.validTo <= validTo) return { ok: true };
      // Nie ohne Verwaltung der Zugänge zurückbleiben: eine andere unbefristete Zuweisung mit „users.manage“ muss bleiben
      const managing = await tx
        .select({ id: schema.roleAssignment.id, validTo: schema.roleAssignment.validTo })
        .from(schema.roleAssignment)
        .innerJoin(schema.rolePermission, eq(schema.rolePermission.roleId, schema.roleAssignment.roleId))
        .innerJoin(schema.tenantMembership, eq(schema.tenantMembership.id, schema.roleAssignment.membershipId))
        .where(and(eq(schema.rolePermission.permissionCode, 'users.manage'), eq(schema.roleAssignment.scopeType, 'tenant'), eq(schema.tenantMembership.active, true)));
      if (managing.some((x) => x.id === id) && !managing.some((x) => x.id !== id && x.validTo === null)) {
        throw new HttpError(409, 'last_admin', 'Mindestens ein Zugang muss Nutzer, Rollen und Rechte verwalten können.');
      }
      if (validTo < a.validFrom) {
        await tx.delete(schema.roleAssignment).where(eq(schema.roleAssignment.id, id));
      } else {
        await tx.update(schema.roleAssignment).set({ validTo }).where(eq(schema.roleAssignment.id, id));
      }
      return { ok: true };
    });
  });
}
