/**
 * GET/POST /projects – Projektliste und einzelnes Projekt.
 */
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { connect, phase, project, type TenantCtx } from '@pulse/db-d1';
import type { Env } from '../env';
import { requirePermission } from '../lib/auth';

export const projects = new Hono<{ Bindings: Env; Variables: { ctx: TenantCtx | null } }>();

projects.get('/', requirePermission('project.view'), async (c) => {
  const ctx = c.var.ctx!;
  const rows = await connect(c.env.DB).select().from(project).where(eq(project.tenantId, ctx.tenantId));
  return c.json(rows);
});

const CreateBody = z.object({
  number: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  status: z.enum(['planned', 'in_progress', 'commissioned', 'rejected', 'completed', 'paused']).default('planned'),
  leadEmployeeId: z.string().optional(),
  teamId: z.string().optional(),
  orgUnitId: z.string().optional(),
  orderCents: z.number().int().default(0),
  marginPct: z.number().nullable().optional(),
  vatRatePct: z.number().default(19),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

projects.post('/', requirePermission('project.create'), async (c) => {
  const ctx = c.var.ctx!;
  const parsed = CreateBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid', issues: parsed.error.issues }, 400);
  const id = uuidv7();
  const now = new Date().toISOString();
  await connect(c.env.DB).insert(project).values({
    id, tenantId: ctx.tenantId, createdAt: now, updatedAt: now,
    createdBy: ctx.userId, updatedBy: ctx.userId,
    ...parsed.data,
  });
  return c.json({ id }, 201);
});

projects.get('/:id', requirePermission('project.view'), async (c) => {
  const ctx = c.var.ctx!;
  const id = c.req.param('id');
  const [row] = await connect(c.env.DB).select().from(project)
    .where(and(eq(project.tenantId, ctx.tenantId), eq(project.id, id)))
    .limit(1);
  if (!row) return c.json({ error: 'not_found' }, 404);
  const phases = await connect(c.env.DB).select().from(phase)
    .where(and(eq(phase.tenantId, ctx.tenantId), eq(phase.projectId, id)));
  return c.json({ ...row, phases });
});
