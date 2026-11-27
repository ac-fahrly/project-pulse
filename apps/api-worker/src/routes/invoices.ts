/**
 * GET/POST /invoices-out – Ausgangsrechnungen (7.1). MVP: Entwurf + Freigabe + Zahlung.
 */
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { connect, invoiceLine, invoiceOut, payment, type TenantCtx } from '@pulse/db-d1';
import type { Env } from '../env';
import { requirePermission } from '../lib/auth';

export const invoices = new Hono<{ Bindings: Env; Variables: { ctx: TenantCtx | null } }>();

invoices.get('/', requirePermission('invoice_out.create'), async (c) => {
  const ctx = c.var.ctx!;
  const rows = await connect(c.env.DB).select().from(invoiceOut)
    .where(eq(invoiceOut.tenantId, ctx.tenantId));
  return c.json(rows);
});

const CreateBody = z.object({
  projectId: z.string(),
  kind: z.enum(['partial', 'final', 'cancellation', 'manual']).default('partial'),
  serviceFrom: z.string().optional(),
  serviceUntil: z.string().optional(),
  recipientAddressId: z.string().optional(),
  vatRatePct: z.number().default(19),
  paymentDueDays: z.number().default(14),
  lines: z.array(z.object({
    description: z.string(),
    phaseId: z.string().optional(),
    quantity: z.number().int().default(1),
    unitPriceCents: z.number().int(),
  })).default([]),
});

invoices.post('/', requirePermission('invoice_out.create'), async (c) => {
  const ctx = c.var.ctx!;
  const parsed = CreateBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid', issues: parsed.error.issues }, 400);
  const id = uuidv7();
  const now = new Date().toISOString();

  const netCents = parsed.data.lines.reduce((s, l) => s + l.quantity * l.unitPriceCents, 0);
  const vatCents = Math.round((netCents * parsed.data.vatRatePct) / 100);
  const grossCents = netCents + vatCents;

  const db = connect(c.env.DB);
  await db.insert(invoiceOut).values({
    id, tenantId: ctx.tenantId, createdAt: now, updatedAt: now,
    createdBy: ctx.userId, updatedBy: ctx.userId,
    projectId: parsed.data.projectId,
    kind: parsed.data.kind,
    serviceFrom: parsed.data.serviceFrom,
    serviceUntil: parsed.data.serviceUntil,
    recipientAddressId: parsed.data.recipientAddressId,
    vatRatePct: parsed.data.vatRatePct,
    paymentDueDays: parsed.data.paymentDueDays,
    status: 'draft',
    netCents, vatCents, grossCents,
  });
  for (let i = 0; i < parsed.data.lines.length; i++) {
    const l = parsed.data.lines[i]!;
    await db.insert(invoiceLine).values({
      id: uuidv7(),
      tenantId: ctx.tenantId,
      invoiceId: id,
      sortOrder: i,
      phaseId: l.phaseId,
      description: l.description,
      quantity: l.quantity,
      unitPriceCents: l.unitPriceCents,
      netCents: l.quantity * l.unitPriceCents,
      createdAt: now, updatedAt: now,
      createdBy: ctx.userId, updatedBy: ctx.userId,
    });
  }
  return c.json({ id, netCents, vatCents, grossCents }, 201);
});

invoices.post('/:id/approve', requirePermission('invoice_out.approve'), async (c) => {
  const ctx = c.var.ctx!;
  const id = c.req.param('id');
  const now = new Date().toISOString();
  // MVP-Nummern: fortlaufend YYYY-MM-NNNN (noch ohne Muster-Konfiguration).
  const year = now.slice(0, 4);
  const month = now.slice(5, 7);
  const prefix = `${year}${month}-`;
  const existing = await connect(c.env.DB).select({ number: invoiceOut.number }).from(invoiceOut)
    .where(and(eq(invoiceOut.tenantId, ctx.tenantId)));
  const next = String(existing.filter((e) => e.number?.startsWith(prefix)).length + 1).padStart(4, '0');
  const number = `${prefix}${next}`;

  await connect(c.env.DB).update(invoiceOut).set({
    status: 'approved', number, issueDate: now.slice(0, 10),
    approvedBy: ctx.userId, approvedAt: now, updatedAt: now, updatedBy: ctx.userId,
  }).where(and(eq(invoiceOut.tenantId, ctx.tenantId), eq(invoiceOut.id, id)));
  return c.json({ ok: true, number });
});

invoices.post('/:id/payment', requirePermission('payments.manage'), async (c) => {
  const ctx = c.var.ctx!;
  const id = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as { amountCents?: number; receivedOn?: string; receiptNo?: string; notes?: string };
  if (!body.amountCents || !body.receivedOn) return c.json({ error: 'invalid' }, 400);
  const now = new Date().toISOString();
  const db = connect(c.env.DB);
  await db.insert(payment).values({
    id: uuidv7(), tenantId: ctx.tenantId, invoiceId: id,
    amountCents: body.amountCents, receivedOn: body.receivedOn,
    receiptNo: body.receiptNo, notes: body.notes,
    createdAt: now, updatedAt: now, createdBy: ctx.userId, updatedBy: ctx.userId,
  });
  const [cur] = await db.select().from(invoiceOut)
    .where(and(eq(invoiceOut.tenantId, ctx.tenantId), eq(invoiceOut.id, id))).limit(1);
  if (cur) {
    const paid = cur.paidCents + body.amountCents;
    const status = paid >= cur.grossCents ? 'paid' : cur.status;
    await db.update(invoiceOut).set({ paidCents: paid, status, updatedAt: now, updatedBy: ctx.userId })
      .where(and(eq(invoiceOut.tenantId, ctx.tenantId), eq(invoiceOut.id, id)));
  }
  return c.json({ ok: true });
});
