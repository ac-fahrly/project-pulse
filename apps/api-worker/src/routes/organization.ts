/**
 * GET/POST /org-units und /teams.
 */
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { connect, orgUnit, team, type TenantCtx } from '@pulse/db-d1';
import type { Env } from '../env';
import { requirePermission } from '../lib/auth';

export const organization = new Hono<{ Bindings: Env; Variables: { ctx: TenantCtx | null } }>();

organization.get('/org-units', async (c) => {
  const ctx = c.var.ctx!;
  const rows = await connect(c.env.DB).select().from(orgUnit).where(eq(orgUnit.tenantId, ctx.tenantId));
  return c.json(rows);
});

const OrgBody = z.object({
  name: z.string().min(1),
  parentId: z.string().nullable().optional(),
  shortCode: z.string().optional(),
  street: z.string().optional(),
  postalCode: z.string().optional(),
  city: z.string().optional(),
  country: z.string().length(2).optional(),
  isProfitCenter: z.boolean().default(false),
  holidayCountry: z.string().optional(),
  holidayRegion: z.string().optional(),
});

organization.post('/org-units', requirePermission('settings.edit'), async (c) => {
  const ctx = c.var.ctx!;
  const parsed = OrgBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid', issues: parsed.error.issues }, 400);
  const id = uuidv7();
  const now = new Date().toISOString();
  await connect(c.env.DB).insert(orgUnit).values({
    id, tenantId: ctx.tenantId, createdAt: now, updatedAt: now,
    createdBy: ctx.userId, updatedBy: ctx.userId,
    ...parsed.data,
  });
  return c.json({ id }, 201);
});

organization.get('/teams', async (c) => {
  const ctx = c.var.ctx!;
  const rows = await connect(c.env.DB).select().from(team).where(eq(team.tenantId, ctx.tenantId));
  return c.json(rows);
});

const TeamBody = z.object({
  name: z.string().min(1),
  orgUnitId: z.string(),
  isOverhead: z.boolean().default(false),
  marginPct: z.number().nullable().optional(),
});

organization.post('/teams', requirePermission('settings.edit'), async (c) => {
  const ctx = c.var.ctx!;
  const parsed = TeamBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid', issues: parsed.error.issues }, 400);
  const id = uuidv7();
  const now = new Date().toISOString();
  await connect(c.env.DB).insert(team).values({
    id, tenantId: ctx.tenantId, createdAt: now, updatedAt: now,
    createdBy: ctx.userId, updatedBy: ctx.userId,
    ...parsed.data,
  });
  return c.json({ id }, 201);
});

organization.get('/teams/:id', async (c) => {
  const ctx = c.var.ctx!;
  const [row] = await connect(c.env.DB).select().from(team)
    .where(and(eq(team.tenantId, ctx.tenantId), eq(team.id, c.req.param('id'))))
    .limit(1);
  if (!row) return c.json({ error: 'not_found' }, 404);
  return c.json(row);
});
