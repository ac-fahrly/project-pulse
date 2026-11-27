/**
 * GET /me – aktueller Nutzer, Mandant, Rechte, aktive Module.
 */
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { connect, tenant, userAccount, type TenantCtx } from '@pulse/db-d1';
import type { Env } from '../env';
import { moduleActive } from '../lib/modules';

export const me = new Hono<{ Bindings: Env; Variables: { ctx: TenantCtx | null } }>();

me.get('/', async (c) => {
  const ctx = c.var.ctx;
  if (!ctx || !ctx.userId) return c.json({ error: 'unauthenticated' }, 401);
  const db = connect(c.env.DB);
  const [u] = await db.select().from(userAccount).where(eq(userAccount.id, ctx.userId)).limit(1);
  const [t] = await db.select().from(tenant).where(eq(tenant.id, ctx.tenantId)).limit(1);
  const modules = ['core', 'organization', 'employees', 'addresses', 'projects', 'phases', 'taskplan', 'targets', 'forecast', 'control', 'dashboard', 'absences', 'invoices-out', 'open-items', 'settings']
    .filter((m) => moduleActive(c.env, m));
  return c.json({
    user: u ? { id: u.id, shortcode: u.shortcode, email: u.email } : null,
    tenant: t ? { id: t.id, name: t.name, country: t.country } : null,
    permissions: ctx.permissions,
    modules,
  });
});
