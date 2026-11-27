/**
 * GET/POST /absences – Abwesenheiten (6.2).
 */
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { absence, connect, type TenantCtx } from '@pulse/db-d1';
import type { Env } from '../env';
import { requirePermission } from '../lib/auth';

export const absences = new Hono<{ Bindings: Env; Variables: { ctx: TenantCtx | null } }>();

absences.get('/', requirePermission('absence.view'), async (c) => {
  const ctx = c.var.ctx!;
  const rows = await connect(c.env.DB).select().from(absence)
    .where(eq(absence.tenantId, ctx.tenantId));
  return c.json(rows);
});

const CreateBody = z.object({
  employeeId: z.string(),
  absenceTypeId: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  halfDayStart: z.boolean().default(false),
  halfDayEnd: z.boolean().default(false),
  reason: z.string().optional(),
});

absences.post('/', async (c) => {
  const ctx = c.var.ctx!;
  if (!ctx.userId) return c.json({ error: 'unauthenticated' }, 401);
  const parsed = CreateBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid', issues: parsed.error.issues }, 400);
  const id = uuidv7();
  const now = new Date().toISOString();
  await connect(c.env.DB).insert(absence).values({
    id, tenantId: ctx.tenantId, createdAt: now, updatedAt: now,
    createdBy: ctx.userId, updatedBy: ctx.userId,
    status: 'submitted',
    ...parsed.data,
  });
  return c.json({ id }, 201);
});

absences.post('/:id/approve', requirePermission('absence.approve'), async (c) => {
  const ctx = c.var.ctx!;
  const id = c.req.param('id');
  const now = new Date().toISOString();
  const res = await connect(c.env.DB).update(absence).set({
    status: 'approved',
    approvedBy: ctx.userId,
    approvedAt: now,
    updatedAt: now,
    updatedBy: ctx.userId,
  }).where(and(eq(absence.tenantId, ctx.tenantId), eq(absence.id, id)));
  void res;
  return c.json({ ok: true });
});
