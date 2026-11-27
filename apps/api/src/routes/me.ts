/**
 * Angemeldeter Nutzer: Firmen, aktive Firma, Rechte (1.4, 1.5.2) und gespeicherte Ansicht (11.1).
 */
import { hashPassword, schema, verifyPassword, withContext, type Db } from '@pulse/db';
import { effectivePermissionCodes, resolveModules } from '@pulse/domain';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { zPassword } from '../lib/validation';
import { writeSession } from '../session';

const PreferencesBody = z
  .object({
    lastRoute: z.string().max(500).startsWith('/').nullable(),
    sidebarCollapsed: z.boolean(),
    sidebarOpenGroup: z.string().max(50).nullable(),
    theme: z.enum(['light', 'dark', 'system']),
  })
  .partial()
  .strict();

const SwitchTenantBody = z.object({ tenantId: z.uuid() }).strict();

const PasswordBody = z.object({ currentPassword: z.string().min(1).max(200), newPassword: zPassword }).strict();

export async function meRoutes(app: FastifyInstance, opts: { db: Db; config: Config; version: string }): Promise<void> {
  const { db, config, version } = opts;
  const modules = resolveModules(config.PULSE_MODULES);
  app.addHook('preHandler', authenticate(db, config));

  app.get('/me', async (req) => {
    const { userId, tenantId, subject, today } = req.auth;
    return withContext(db, { userId, tenantId }, async (tx) => {
      const [user] = await tx
        .select({ id: schema.userAccount.id, displayName: schema.userAccount.displayName, shortcode: schema.userAccount.loginShortcode })
        .from(schema.userAccount)
        .where(eq(schema.userAccount.id, userId));
      const tenants = await tx
        .select({ id: schema.tenant.id, name: schema.tenant.name, isDemo: schema.tenant.isDemo })
        .from(schema.tenant)
        .innerJoin(schema.tenantMembership, eq(schema.tenantMembership.tenantId, schema.tenant.id))
        .where(and(eq(schema.tenantMembership.userId, userId), eq(schema.tenantMembership.active, true)))
        .orderBy(asc(schema.tenant.name));
      const [prefs] = await tx.select().from(schema.userPreference).where(eq(schema.userPreference.userId, userId));
      return {
        user,
        tenants,
        activeTenantId: tenantId,
        permissions: effectivePermissionCodes(subject, today),
        preferences: {
          lastRoute: prefs?.lastRoute ?? null,
          sidebarCollapsed: prefs?.sidebarCollapsed ?? false,
          sidebarOpenGroup: prefs?.sidebarOpenGroup ?? null,
          theme: prefs?.theme ?? 'system',
        },
        /** aktive Zusatzmodule (MVP-Zuschnitt); der Kern ist immer aktiv */
        modules,
        version,
        today,
      };
    });
  });

  /** Eigenes Passwort ändern (Passwort-Anmeldung und lokaler Dev-Login) */
  app.put('/me/password', async (req) => {
    if (config.AUTH_MODE === 'oidc') throw new HttpError(404, 'not_found', 'Das Passwort verwaltet der zentrale Login-Dienst.');
    const body = PasswordBody.parse(req.body);
    const [user] = await db.select().from(schema.userAccount).where(eq(schema.userAccount.id, req.auth.userId));
    if (!user || !(await verifyPassword(body.currentPassword, user.devPasswordHash))) {
      throw new HttpError(400, 'invalid_password', 'Das bisherige Passwort stimmt nicht.');
    }
    if (body.newPassword === body.currentPassword) throw new HttpError(400, 'validation', 'Das neue Passwort muss sich vom bisherigen unterscheiden.');
    await db.update(schema.userAccount).set({ devPasswordHash: await hashPassword(body.newPassword) }).where(eq(schema.userAccount.id, user.id));
    return { ok: true };
  });

  /** 1.5.2 Firmenwechsler */
  app.post('/me/tenant', async (req, reply) => {
    const { tenantId } = SwitchTenantBody.parse(req.body);
    const userId = req.auth.userId;
    const ok = await withContext(db, { userId, tenantId: null }, async (tx) => {
      const [m] = await tx
        .select({ id: schema.tenantMembership.id })
        .from(schema.tenantMembership)
        .where(
          and(
            eq(schema.tenantMembership.userId, userId),
            eq(schema.tenantMembership.tenantId, tenantId),
            eq(schema.tenantMembership.active, true),
          ),
        );
      if (!m) return false;
      await tx
        .insert(schema.userPreference)
        .values({ userId, lastTenantId: tenantId })
        .onConflictDoUpdate({ target: schema.userPreference.userId, set: { lastTenantId: tenantId, updatedAt: new Date() } });
      return true;
    });
    if (!ok) throw new HttpError(403, 'no_membership', 'Kein Zugriff auf diese Firma.');
    writeSession(reply, config, { uid: userId, tid: tenantId });
    return { ok: true };
  });

  /** 11.1 Gespeicherte Ansicht: zuletzt geöffnete Seite, Seitenleiste, Hell-/Dunkelmodus */
  app.put('/me/preferences', async (req) => {
    const body = PreferencesBody.parse(req.body);
    const userId = req.auth.userId;
    await withContext(db, { userId, tenantId: null }, (tx) =>
      tx
        .insert(schema.userPreference)
        .values({ userId, ...body })
        .onConflictDoUpdate({ target: schema.userPreference.userId, set: { ...body, updatedAt: new Date() } }),
    );
    return { ok: true };
  });
}
