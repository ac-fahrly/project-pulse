/**
 * Auth-Middleware und Rechteprüfung.
 */
import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { eq } from 'drizzle-orm';
import { connect, roleAssignment, rolePermission, type TenantCtx } from '@pulse/db-d1';
import type { Env } from '../env';
import { sessionStoreStub } from './session-store';

export const SESSION_COOKIE = 'pulse_session';

/** Lädt die Rechte eines Nutzers im Mandanten. */
export async function loadPermissions(db: ReturnType<typeof connect>, tenantId: string, userId: string): Promise<string[]> {
  const rows = await db
    .select({ code: rolePermission.permissionCode })
    .from(roleAssignment)
    .innerJoin(rolePermission, eq(rolePermission.roleId, roleAssignment.roleId))
    .where(eq(roleAssignment.userId, userId));
  const codes = new Set<string>();
  for (const r of rows) if (r.code) codes.add(r.code);
  // Geschäftsführung (Rolle mit `settings.edit`) bekommt alle Module (feedback_admin_default_all_modules).
  if (codes.has('settings.edit')) codes.add('modules.all');
  void tenantId;
  return Array.from(codes);
}

/** Middleware: setzt `c.var.ctx` wenn eingeloggt, sonst ohne Fehler durchlassen. */
export const sessionMiddleware: MiddlewareHandler<{ Bindings: Env; Variables: { ctx: TenantCtx | null } }> = async (c, next) => {
  c.set('ctx', null);
  const sid = getCookie(c, SESSION_COOKIE);
  if (!sid) return next();
  const store = sessionStoreStub(c.env.SESSIONS);
  const session = await store.get(sid);
  if (!session) return next();
  const db = connect(c.env.DB);
  const perms = await loadPermissions(db, session.tenantId, session.userId);
  c.set('ctx', { tenantId: session.tenantId, userId: session.userId, permissions: perms });
  await next();
};

/** Middleware: verlangt eingeloggten Nutzer. */
export const requireAuth: MiddlewareHandler<{ Bindings: Env; Variables: { ctx: TenantCtx | null } }> = async (c, next) => {
  if (!c.var.ctx) return c.json({ error: 'unauthenticated' }, 401);
  await next();
};

/** Factory: verlangt genau dieses Recht (irgendein Geltungsbereich). */
export function requirePermission(code: string): MiddlewareHandler<{ Bindings: Env; Variables: { ctx: TenantCtx | null } }> {
  return async (c, next) => {
    const ctx = c.var.ctx;
    if (!ctx) return c.json({ error: 'unauthenticated' }, 401);
    if (!ctx.permissions.includes(code)) return c.json({ error: 'forbidden', missing: code }, 403);
    await next();
  };
}
