/**
 * GET/POST /addresses – Firmen und Personen.
 */
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { address, connect, type TenantCtx } from '@pulse/db-d1';
import type { Env } from '../env';
import { requirePermission } from '../lib/auth';

export const addresses = new Hono<{ Bindings: Env; Variables: { ctx: TenantCtx | null } }>();

addresses.get('/', async (c) => {
  const ctx = c.var.ctx!;
  const activeOnly = c.req.query('active') !== 'false';
  const db = connect(c.env.DB);
  const where = activeOnly
    ? and(eq(address.tenantId, ctx.tenantId), eq(address.active, true))
    : eq(address.tenantId, ctx.tenantId);
  const rows = await db.select().from(address).where(where);
  return c.json(rows);
});

const CreateBody = z.object({
  kind: z.enum(['company', 'person']),
  name: z.string().min(1),
  name2: z.string().optional(),
  street: z.string().optional(),
  postalCode: z.string().optional(),
  city: z.string().optional(),
  country: z.string().length(2).default('DE'),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  vatId: z.string().optional(),
  notes: z.string().optional(),
});

addresses.post('/', requirePermission('master.edit'), async (c) => {
  const ctx = c.var.ctx!;
  const parsed = CreateBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid', issues: parsed.error.issues }, 400);
  const now = new Date().toISOString();
  const id = uuidv7();
  await connect(c.env.DB).insert(address).values({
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

addresses.get('/:id', async (c) => {
  const ctx = c.var.ctx!;
  const [row] = await connect(c.env.DB)
    .select().from(address)
    .where(and(eq(address.tenantId, ctx.tenantId), eq(address.id, c.req.param('id'))))
    .limit(1);
  if (!row) return c.json({ error: 'not_found' }, 404);
  return c.json(row);
});
