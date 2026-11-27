/**
 * GET/POST /employees – Mitarbeiter-Stamm.
 * Alle Abfragen über `eq(employee.tenantId, ctx.tenantId)` – manuelle RLS.
 */
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { connect, employee, type TenantCtx } from '@pulse/db-d1';
import type { Env } from '../env';
import { requirePermission } from '../lib/auth';

export const employees = new Hono<{ Bindings: Env; Variables: { ctx: TenantCtx | null } }>();

employees.get('/', async (c) => {
  const ctx = c.var.ctx!;
  const db = connect(c.env.DB);
  const rows = await db.select().from(employee).where(eq(employee.tenantId, ctx.tenantId));
  return c.json(rows);
});

const CreateBody = z.object({
  shortcode: z.string().min(2).max(10),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  personnelNo: z.string().optional(),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  birthDate: z.string().optional(),
  entryDate: z.string().optional(),
  category: z.enum(['project', 'overhead']).default('project'),
  status: z.enum(['aktiv', 'künftig', 'ausgetreten']).default('aktiv'),
});

employees.post('/', requirePermission('master.edit'), async (c) => {
  const ctx = c.var.ctx!;
  const parsed = CreateBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid', issues: parsed.error.issues }, 400);
  const now = new Date().toISOString();
  const id = uuidv7();
  await connect(c.env.DB).insert(employee).values({
    id,
    tenantId: ctx.tenantId,
    createdAt: now,
    updatedAt: now,
    createdBy: ctx.userId,
    updatedBy: ctx.userId,
    ...parsed.data,
  });
  return c.json({ id }, 201);
});

employees.get('/:id', async (c) => {
  const ctx = c.var.ctx!;
  const id = c.req.param('id');
  const [row] = await connect(c.env.DB)
    .select().from(employee)
    .where(and(eq(employee.tenantId, ctx.tenantId), eq(employee.id, id)))
    .limit(1);
  if (!row) return c.json({ error: 'not_found' }, 404);
  return c.json(row);
});
