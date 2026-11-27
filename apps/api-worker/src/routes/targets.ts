/**
 * GET/POST /targets und /forecast.
 */
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { annualTarget, connect, forecastEntry, monthTarget, type TenantCtx } from '@pulse/db-d1';
import type { Env } from '../env';
import { requirePermission } from '../lib/auth';

export const targets = new Hono<{ Bindings: Env; Variables: { ctx: TenantCtx | null } }>();

targets.get('/annual', async (c) => {
  const ctx = c.var.ctx!;
  const year = Number(c.req.query('year') ?? new Date().getFullYear());
  const rows = await connect(c.env.DB).select().from(annualTarget)
    .where(and(eq(annualTarget.tenantId, ctx.tenantId), eq(annualTarget.year, year)));
  return c.json(rows);
});

const AnnualBody = z.object({
  year: z.number().int(),
  scope: z.enum(['tenant', 'org_unit', 'team']),
  scopeId: z.string().nullable().optional(),
  revenueCents: z.number().int().default(0),
  acquisitionCents: z.number().int().default(0),
  cashInCents: z.number().int().default(0),
  marginPct: z.number().int().nullable().optional(),
});

targets.post('/annual', requirePermission('targets.edit'), async (c) => {
  const ctx = c.var.ctx!;
  const parsed = AnnualBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid', issues: parsed.error.issues }, 400);
  const now = new Date().toISOString();
  const id = uuidv7();
  await connect(c.env.DB).insert(annualTarget).values({
    id, tenantId: ctx.tenantId, createdAt: now, updatedAt: now,
    createdBy: ctx.userId, updatedBy: ctx.userId,
    ...parsed.data,
  });
  return c.json({ id }, 201);
});

targets.get('/month', async (c) => {
  const ctx = c.var.ctx!;
  const year = c.req.query('year');
  const rows = await connect(c.env.DB).select().from(monthTarget)
    .where(eq(monthTarget.tenantId, ctx.tenantId));
  const filtered = year ? rows.filter((r) => r.yearMonth.startsWith(year)) : rows;
  return c.json(filtered);
});

targets.get('/forecast', requirePermission('project.view'), async (c) => {
  const ctx = c.var.ctx!;
  const rows = await connect(c.env.DB).select().from(forecastEntry)
    .where(eq(forecastEntry.tenantId, ctx.tenantId));
  return c.json(rows);
});

const ForecastBody = z.object({
  projectId: z.string(),
  yearMonth: z.string().regex(/^\d{4}-\d{2}$/),
  revenueCents: z.number().int().default(0),
  cashInCents: z.number().int().default(0),
});

targets.post('/forecast', requirePermission('forecast.edit'), async (c) => {
  const ctx = c.var.ctx!;
  const parsed = ForecastBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid', issues: parsed.error.issues }, 400);
  const now = new Date().toISOString();
  const id = uuidv7();
  await connect(c.env.DB).insert(forecastEntry).values({
    id, tenantId: ctx.tenantId, createdAt: now, updatedAt: now,
    createdBy: ctx.userId, updatedBy: ctx.userId,
    ...parsed.data,
  }).onConflictDoUpdate({
    target: [forecastEntry.tenantId, forecastEntry.projectId, forecastEntry.yearMonth],
    set: { revenueCents: parsed.data.revenueCents, cashInCents: parsed.data.cashInCents, updatedAt: now, updatedBy: ctx.userId },
  });
  return c.json({ id });
});
