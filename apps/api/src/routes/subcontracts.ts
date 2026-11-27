/**
 * Nachunternehmer (5.4, Phase 8 / Punkt 4): Aufträge mit Positionen je Phase (Wert fließt automatisch in die
 * Budgetierung 5.2, dann an der Phase gesperrt), Angebots-/Vertragsstatus mit automatischem Datum, Auftragsübersicht
 * über alle Projekte, Eingangsrechnungen gegen die Positionen (5.4.3) mit Abrechnungsstand und Restbetrag, Freigabe
 * (PL; ab Betragsgrenze zusätzlich GF; nie der Erfasser), Kostenbuchung bei Freigabe (Fremdleister 2998), „bezahlt“
 * durch die Verwaltung, Dokumente (Vergleichsangebote, Originale) in der Datenbank.
 * Rechte: sehen und erfassen mit „Nachunternehmer beauftragen“, freigeben mit „Eingangsrechnungen freigeben“
 * (über der Grenze „… über der Betragsgrenze freigeben“), „bezahlt“ mit „Zahlungen bearbeiten“.
 */
import { createHash } from 'node:crypto';
import { schema, inSeries, syncIncomingInvoicePostings, syncPhaseSubcontractCents, type Db, type Tx } from '@pulse/db';
import {
  canChangeSubcontractStatus,
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  INCOMING_KIND_LABELS,
  INCOMING_STATUS_LABELS,
  incomingStepBlocked,
  invoiceTotals,
  nextIncomingStep,
  positionSettlement,
  rollupPhases,
  SUBCONTRACT_STATUS_LABELS,
  type IncomingKind,
  type IncomingStatus,
  type SubcontractStatus,
  type Target,
} from '@pulse/domain';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { loadProjectRow, loadProjectScope, projectPlacement, projectTarget, type ProjectScope } from '../lib/projects';
import { conflictFrom, IdParams, zCents, zDate, zText } from '../lib/validation';
import { travelItemAccess } from './travel';

const zPct = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100, 'Prozentsatz ungültig');

type Order = typeof schema.subcontractOrder.$inferSelect;
type Incoming = typeof schema.incomingInvoice.$inferSelect;

/** Sichtbar für alle, die im Projekt Nachunternehmer beauftragen, Eingangsrechnungen freigeben oder Zahlungen bearbeiten. */
function canSee(req: FastifyRequest, t: Target) {
  return req.auth.can('project.view', t) && (req.auth.can('subcontract.manage', t) || req.auth.can('invoice_in.approve', t) || req.auth.can('payments.manage', t));
}

async function projectAccess(req: FastifyRequest, tx: Tx, projectId: string, edit: boolean) {
  const project = await loadProjectRow(tx, projectId);
  const scope = await loadProjectScope(tx);
  const target = projectTarget(scope, projectId, req.auth.today);
  if (!canSee(req, target)) throw new HttpError(404, 'not_found', 'Projekt nicht gefunden.');
  if (edit) req.auth.require('subcontract.manage', target);
  return { project, target, scope };
}

async function orderAccess(req: FastifyRequest, tx: Tx, orderId: string, edit: boolean) {
  const [order] = await tx.select().from(schema.subcontractOrder).where(eq(schema.subcontractOrder.id, orderId));
  if (!order) throw new HttpError(404, 'not_found', 'Auftrag nicht gefunden.');
  return { order, ...(await projectAccess(req, tx, order.projectId, edit)) };
}

async function incomingAccess(req: FastifyRequest, tx: Tx, id: string, edit: boolean) {
  const [inv] = await tx.select().from(schema.incomingInvoice).where(eq(schema.incomingInvoice.id, id));
  if (!inv) throw new HttpError(404, 'not_found', 'Eingangsrechnung nicht gefunden.');
  return { inv, ...(await orderAccess(req, tx, inv.orderId, edit)) };
}

async function limitOf(tx: Tx): Promise<number> {
  const [o] = await tx.select({ limit: schema.tenantOptions.incomingApprovalLimitCents }).from(schema.tenantOptions);
  return o?.limit ?? 5_000_000;
}

/** Nachunternehmer (5.4.1): Adresse mit Rolle „Nachunternehmer“ und mindestens einem Ansprechpartner */
async function assertSubcontractor(tx: Tx, addressId: string, contactId: string | null | undefined) {
  const [a] = await tx.select().from(schema.address).where(eq(schema.address.id, addressId));
  if (!a || !a.roles.includes('subcontractor')) throw new HttpError(400, 'validation', 'Die Adresse hat nicht die Rolle „Nachunternehmer“ (5.4.1).');
  const contacts = await tx.select({ id: schema.addressContact.id }).from(schema.addressContact).where(eq(schema.addressContact.addressId, addressId));
  if (contacts.length === 0) throw new HttpError(400, 'validation', 'Für den Nachunternehmer ist kein Ansprechpartner angelegt (5.4.1).');
  if (contactId && !contacts.some((c) => c.id === contactId)) throw new HttpError(400, 'validation', 'Der Ansprechpartner gehört nicht zu dieser Adresse.');
  return a;
}

/** Aufträge mit Positionen, Abrechnungsstand, Rechnungen und Dokumenten (für Projekt und Übersicht). */
async function loadOrders(tx: Tx, projectIds?: readonly string[]) {
  if (projectIds && projectIds.length === 0) return [];
  const orders = await tx
    .select()
    .from(schema.subcontractOrder)
    .where(projectIds ? inArray(schema.subcontractOrder.projectId, [...projectIds]) : undefined)
    .orderBy(asc(schema.subcontractOrder.createdAt));
  if (orders.length === 0) return [];
  const ids = orders.map((o) => o.id);
  const [positions, invoices, lines, history, docs, addresses, contacts, phases] = await inSeries(
    () => tx.select().from(schema.subcontractPosition).where(inArray(schema.subcontractPosition.orderId, ids)).orderBy(asc(schema.subcontractPosition.sort)),
    () => tx.select().from(schema.incomingInvoice).where(inArray(schema.incomingInvoice.orderId, ids)).orderBy(asc(schema.incomingInvoice.invoiceDate)),
    () =>
      tx
        .select({ l: schema.incomingInvoiceLine, status: schema.incomingInvoice.status })
        .from(schema.incomingInvoiceLine)
        .innerJoin(schema.incomingInvoice, eq(schema.incomingInvoice.id, schema.incomingInvoiceLine.invoiceId))
        .where(inArray(schema.incomingInvoice.orderId, ids)),
    () => tx.select().from(schema.subcontractOrderStatus).where(inArray(schema.subcontractOrderStatus.orderId, ids)).orderBy(asc(schema.subcontractOrderStatus.createdAt)),
    () =>
      tx
        .select({ id: schema.document.id, ownerType: schema.document.ownerType, ownerId: schema.document.ownerId, fileName: schema.document.fileName, mimeType: schema.document.mimeType, sizeBytes: schema.document.sizeBytes, lockedAt: schema.document.lockedAt, createdAt: schema.document.createdAt })
        .from(schema.document)
        .where(and(eq(schema.document.ownerType, 'subcontract_order'), inArray(schema.document.ownerId, ids))),
    () => tx.select({ id: schema.address.id, name: schema.address.name }).from(schema.address),
    () => tx.select().from(schema.addressContact),
    () => tx.select({ id: schema.phase.id, code: schema.phase.code, name: schema.phase.name }).from(schema.phase).where(inArray(schema.phase.projectId, [...new Set(orders.map((o) => o.projectId))])),
  );
  return orders.map((o) => {
    const pos = positions.filter((p) => p.orderId === o.id);
    const settlement = positionSettlement(
      pos.map((p) => ({ positionId: p.id, phaseId: p.phaseId, amountCents: p.amountCents })),
      lines.map((x) => ({ positionId: x.l.positionId, netCents: x.l.netCents, status: x.status as IncomingStatus })),
    );
    const contact = contacts.find((c) => c.id === o.contactId);
    const sum = (k: 'orderedCents' | 'approvedCents' | 'pendingCents' | 'restCents') => settlement.reduce((s, x) => s + x[k], 0);
    return {
      ...o,
      statusLabel: SUBCONTRACT_STATUS_LABELS[o.status as SubcontractStatus],
      addressName: addresses.find((a) => a.id === o.addressId)?.name ?? '',
      contactName: contact ? [contact.firstName, contact.lastName].filter(Boolean).join(' ') : null,
      history: history.filter((h) => h.orderId === o.id).map((h) => ({ status: h.status, label: SUBCONTRACT_STATUS_LABELS[h.status as SubcontractStatus], date: h.date })),
      positions: pos.map((p) => {
        const ph = phases.find((x) => x.id === p.phaseId);
        return { ...p, phaseCode: ph?.code ?? null, phaseName: ph?.name ?? '', ...settlement.find((s) => s.positionId === p.id)! };
      }),
      totals: { orderedCents: sum('orderedCents'), approvedCents: sum('approvedCents'), pendingCents: sum('pendingCents'), restCents: sum('restCents') },
      invoices: invoices
        .filter((i) => i.orderId === o.id)
        .map((i) => ({ id: i.id, documentNo: i.documentNo, kind: i.kind, kindLabel: INCOMING_KIND_LABELS[i.kind as IncomingKind], invoiceDate: i.invoiceDate, netCents: i.netCents, grossCents: i.grossCents, status: i.status, statusLabel: INCOMING_STATUS_LABELS[i.status as IncomingStatus], paidOn: i.paidOn })),
      documents: docs.filter((d) => d.ownerId === o.id),
    };
  });
}

/** Freigabeinformationen einer Eingangsrechnung für den angemeldeten Nutzer */
function stepInfo(req: FastifyRequest, inv: Incoming, t: Target, limit: number) {
  const step = nextIncomingStep(inv.status as IncomingStatus, inv.netCents, limit);
  const blocked = incomingStepBlocked(step, req.auth.userId, inv.enteredBy, inv.checkedBy);
  const allowed = !!step && req.auth.can(step.permission, t) && !blocked;
  return {
    step: step ? { action: step.action, nextStatus: step.nextStatus, label: step.action === 'check' ? (step.nextStatus === 'approved' ? 'Prüfen und zur Zahlung freigeben' : 'Sachlich prüfen') : 'Zur Zahlung freigeben (Geschäftsführung)' } : null,
    canAdvance: allowed,
    blockedReason: step && req.auth.can(step.permission, t) ? blocked : null,
    large: inv.netCents > limit,
  };
}

async function setOrderStatus(tx: Tx, req: FastifyRequest, order: Order, status: SubcontractStatus, date: string) {
  const column = { offer: 'offerDate', ordered: 'orderedOn', completed: 'completedOn', cancelled: 'cancelledOn' } as const;
  await tx
    .update(schema.subcontractOrder)
    .set({ status, [column[status]]: date })
    .where(eq(schema.subcontractOrder.id, order.id));
  await tx.insert(schema.subcontractOrderStatus).values({ tenantId: req.auth.tenantId, orderId: order.id, status, date, changedBy: req.auth.userId });
}

const OrderBody = z
  .object({
    addressId: z.uuid(),
    contactId: z.uuid().nullable().default(null),
    number: zText(60),
    title: z.string().trim().min(1).max(200),
    vatRatePct: zPct.default('19'),
    note: zText(2000),
  })
  .strict();

const PositionsBody = z
  .object({
    positions: z
      .array(z.object({ id: z.uuid().optional(), phaseId: z.uuid(), description: z.string().trim().min(1).max(300), amountCents: zCents }).strict())
      .max(200),
  })
  .strict();

const IncomingBody = z
  .object({
    orderId: z.uuid(),
    documentNo: z.string().trim().min(1).max(60),
    kind: z.enum(['progress', 'final']).default('progress'),
    invoiceDate: zDate,
    receivedOn: zDate.optional(),
    dueDate: zDate.nullable().default(null),
    vatRatePct: zPct.optional(),
    note: zText(2000),
    lines: z.array(z.object({ positionId: z.uuid(), netCents: z.number().int().min(-1_000_000_000).max(1_000_000_000) }).strict()).min(1).max(200),
  })
  .strict();

const DocumentBody = z
  .object({
    ownerType: z.enum(['subcontract_order', 'incoming_invoice', 'travel_item']),
    ownerId: z.uuid(),
    fileName: z.string().trim().min(1).max(200),
    mimeType: z.enum(DOCUMENT_MIME_TYPES),
    data: z.string().min(1),
  })
  .strict();

export async function subcontractRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /* Aufträge ------------------------------------------------------------------------------------------ */

  /** 5.4 Nachunternehmer eines Projekts */
  app.get('/projects/:id/subcontracts', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { target } = await projectAccess(req, tx, id, false);
      const [orders, phases, addresses, contacts] = await inSeries(
        () => loadOrders(tx, [id]),
        () => tx.select().from(schema.phase).where(eq(schema.phase.projectId, id)).orderBy(asc(schema.phase.sort)),
        () => tx.select({ id: schema.address.id, name: schema.address.name, roles: schema.address.roles }).from(schema.address).orderBy(asc(schema.address.name)),
        () => tx.select().from(schema.addressContact),
      );
      const { rollup } = rollupPhases(phases);
      return {
        canEdit: req.auth.can('subcontract.manage', target),
        canApprove: req.auth.can('invoice_in.approve', target),
        orders,
        phases: phases.filter((p) => rollup.get(p.id)?.isLeaf).map((p) => ({ id: p.id, code: p.code, name: p.name, subcontractorCents: p.subcontractorCents })),
        subcontractors: addresses
          .filter((a) => a.roles.includes('subcontractor'))
          .map((a) => ({
            id: a.id,
            name: a.name,
            contacts: contacts.filter((c) => c.addressId === a.id).map((c) => ({ id: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(' '), isPrimary: c.isPrimary })),
          })),
      };
    });
  });

  app.post('/projects/:id/subcontracts', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = OrderBody.extend({ status: z.enum(['offer', 'ordered']).default('offer'), date: zDate.optional() }).parse(req.body);
    return req.auth.db(async (tx) => {
      await projectAccess(req, tx, id, true);
      await assertSubcontractor(tx, body.addressId, body.contactId);
      const date = body.date ?? req.auth.today;
      const [row] = await tx
        .insert(schema.subcontractOrder)
        .values({
          tenantId: req.auth.tenantId,
          projectId: id,
          addressId: body.addressId,
          contactId: body.contactId,
          number: body.number,
          title: body.title,
          vatRatePct: body.vatRatePct,
          note: body.note,
          status: body.status,
          offerDate: body.status === 'offer' ? date : null,
          orderedOn: body.status === 'ordered' ? date : null,
        })
        .returning({ id: schema.subcontractOrder.id });
      await tx.insert(schema.subcontractOrderStatus).values({ tenantId: req.auth.tenantId, orderId: row!.id, status: body.status, date, changedBy: req.auth.userId });
      return row;
    });
  });

  app.patch('/subcontracts/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = OrderBody.partial().parse(req.body);
    return req.auth.db(async (tx) => {
      const { order } = await orderAccess(req, tx, id, true);
      if (body.addressId && body.addressId !== order.addressId) {
        const used = await tx.select({ id: schema.incomingInvoice.id }).from(schema.incomingInvoice).where(eq(schema.incomingInvoice.orderId, id));
        if (used.length) throw new HttpError(409, 'conflict', 'Zum Auftrag gibt es Eingangsrechnungen; der Nachunternehmer bleibt.');
      }
      if (body.addressId !== undefined || body.contactId !== undefined) await assertSubcontractor(tx, body.addressId ?? order.addressId, body.contactId === undefined ? order.contactId : body.contactId);
      await tx.update(schema.subcontractOrder).set(body).where(eq(schema.subcontractOrder.id, id));
      return { ok: true };
    });
  });

  /** 5.4.2 Angebots- und Vertragsstatus mit automatischem Datum */
  app.post('/subcontracts/:id/status', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.object({ status: z.enum(['offer', 'ordered', 'completed', 'cancelled']), date: zDate.optional() }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const { order } = await orderAccess(req, tx, id, true);
      if (!canChangeSubcontractStatus(order.status as SubcontractStatus, body.status)) {
        throw new HttpError(409, 'conflict', `Von „${SUBCONTRACT_STATUS_LABELS[order.status as SubcontractStatus]}“ nach „${SUBCONTRACT_STATUS_LABELS[body.status]}“ ist nicht möglich.`);
      }
      if (body.status === 'cancelled') {
        const open = await tx.select({ id: schema.incomingInvoice.id }).from(schema.incomingInvoice).where(eq(schema.incomingInvoice.orderId, id));
        if (open.length) throw new HttpError(409, 'conflict', 'Zum Auftrag gibt es Eingangsrechnungen; stornieren ist nicht möglich. Auftrag stattdessen abschließen.');
      }
      await setOrderStatus(tx, req, order, body.status, body.date ?? req.auth.today);
      await syncPhaseSubcontractCents(tx, req.auth.tenantId, order.projectId);
      return { ok: true };
    });
  });

  /** 5.4.2 Positionen je Phase; ihr Wert fließt automatisch in die Budgetierung (Entscheidung Punkt 4: dort gesperrt). */
  app.put('/subcontracts/:id/positions', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = PositionsBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const { order } = await orderAccess(req, tx, id, true);
      const phases = await tx.select().from(schema.phase).where(eq(schema.phase.projectId, order.projectId));
      const { rollup } = rollupPhases(phases);
      for (const p of body.positions) {
        if (!phases.some((ph) => ph.id === p.phaseId)) throw new HttpError(400, 'validation', 'Die Phase gehört nicht zum Projekt.');
        if (!rollup.get(p.phaseId)?.isLeaf) throw new HttpError(400, 'validation', 'Positionen gehören an Phasen ohne Unterphasen.');
      }
      const existing = await tx.select().from(schema.subcontractPosition).where(eq(schema.subcontractPosition.orderId, id));
      const keep = new Set(body.positions.map((p) => p.id).filter(Boolean));
      try {
        for (const old of existing) if (!keep.has(old.id)) await tx.delete(schema.subcontractPosition).where(eq(schema.subcontractPosition.id, old.id));
      } catch (e) {
        conflictFrom(e, { incoming_invoice_line_position_fk: 'Auf die Position ist schon abgerechnet worden; sie bleibt erhalten (Betrag anpassen statt löschen).' });
      }
      for (const [sort, p] of body.positions.entries()) {
        if (p.id && existing.some((x) => x.id === p.id)) {
          await tx.update(schema.subcontractPosition).set({ phaseId: p.phaseId, description: p.description, amountCents: p.amountCents, sort }).where(eq(schema.subcontractPosition.id, p.id));
        } else {
          await tx.insert(schema.subcontractPosition).values({ tenantId: req.auth.tenantId, orderId: id, phaseId: p.phaseId, description: p.description, amountCents: p.amountCents, sort });
        }
      }
      // Phasen, die keine Position mehr haben, behalten ihren letzten Wert und sind wieder von Hand pflegbar
      await syncPhaseSubcontractCents(tx, req.auth.tenantId, order.projectId);
      for (const old of existing) {
        if (keep.has(old.id)) continue;
        const still = await tx.select({ id: schema.subcontractPosition.id }).from(schema.subcontractPosition).where(eq(schema.subcontractPosition.phaseId, old.phaseId));
        if (!still.length) await tx.update(schema.phase).set({ subcontractorCents: 0 }).where(eq(schema.phase.id, old.phaseId));
      }
      return { ok: true };
    });
  });

  app.delete('/subcontracts/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { order } = await orderAccess(req, tx, id, true);
      const positions = await tx.select().from(schema.subcontractPosition).where(eq(schema.subcontractPosition.orderId, id));
      try {
        await tx.delete(schema.document).where(and(eq(schema.document.ownerType, 'subcontract_order'), eq(schema.document.ownerId, id)));
        await tx.delete(schema.subcontractOrder).where(eq(schema.subcontractOrder.id, id));
      } catch (e) {
        conflictFrom(e, { incoming_invoice_order_fk: 'Zum Auftrag gibt es Eingangsrechnungen; er bleibt erhalten.' });
      }
      for (const p of positions) {
        const still = await tx.select({ id: schema.subcontractPosition.id }).from(schema.subcontractPosition).where(eq(schema.subcontractPosition.phaseId, p.phaseId));
        if (!still.length) await tx.update(schema.phase).set({ subcontractorCents: 0 }).where(eq(schema.phase.id, p.phaseId));
      }
      await syncPhaseSubcontractCents(tx, req.auth.tenantId, order.projectId);
      return { ok: true };
    });
  });

  /** 5.4 Auftragsübersicht über alle Projekte: Auftragssummen und Eingangsrechnungen */
  app.get('/subcontracts', async (req) => {
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      const projects = await tx.select({ id: schema.project.id, number: schema.project.number, name: schema.project.name }).from(schema.project);
      const visible = projects.filter((p) => canSee(req, projectTarget(scope, p.id, req.auth.today)));
      const orders = await loadOrders(tx, visible.map((p) => p.id));
      return orders.map((o) => {
        const p = visible.find((x) => x.id === o.projectId)!;
        const place = projectPlacement(scope, o.projectId, req.auth.today);
        return { ...o, project: { id: p.id, number: p.number, name: p.name, teamName: place.team?.name ?? null } };
      });
    });
  });

  /* Eingangsrechnungen ---------------------------------------------------------------------------------- */

  async function incomingList(req: FastifyRequest, tx: Tx, scope: ProjectScope) {
    const rows = await tx
      .select({ inv: schema.incomingInvoice, projectId: schema.subcontractOrder.projectId, title: schema.subcontractOrder.title, orderNumber: schema.subcontractOrder.number })
      .from(schema.incomingInvoice)
      .innerJoin(schema.subcontractOrder, eq(schema.subcontractOrder.id, schema.incomingInvoice.orderId))
      .orderBy(asc(schema.incomingInvoice.receivedOn));
    return rows
      .map((r) => ({ ...r, target: projectTarget(scope, r.projectId, req.auth.today) }))
      .filter((r) => canSee(req, r.target));
  }

  app.get('/incoming-invoices', async (req) => {
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      const limit = await limitOf(tx);
      const [list, projects, addresses] = await inSeries(
        () => incomingList(req, tx, scope),
        () => tx.select({ id: schema.project.id, number: schema.project.number, name: schema.project.name }).from(schema.project),
        () => tx.select({ id: schema.address.id, name: schema.address.name }).from(schema.address),
      );
      return {
        limitCents: limit,
        canPay: req.auth.subject.grants.some((g) => g.permission === 'payments.manage'),
        rows: list.map(({ inv, projectId, title, orderNumber, target }) => {
          const p = projects.find((x) => x.id === projectId)!;
          return {
            id: inv.id,
            documentNo: inv.documentNo,
            kind: inv.kind,
            kindLabel: INCOMING_KIND_LABELS[inv.kind as IncomingKind],
            invoiceDate: inv.invoiceDate,
            receivedOn: inv.receivedOn,
            dueDate: inv.dueDate,
            netCents: inv.netCents,
            grossCents: inv.grossCents,
            status: inv.status,
            statusLabel: INCOMING_STATUS_LABELS[inv.status as IncomingStatus],
            paidOn: inv.paidOn,
            overdue: inv.status === 'approved' && !inv.paidOn && !!inv.dueDate && inv.dueDate < req.auth.today,
            subcontractor: addresses.find((a) => a.id === inv.addressId)?.name ?? '',
            order: { id: inv.orderId, title, number: orderNumber },
            project: { id: p.id, number: p.number, name: p.name },
            ...stepInfo(req, inv, target, limit),
          };
        }),
      };
    });
  });

  app.get('/incoming-invoices-count', async (req) => {
    if (!req.auth.subject.grants.some((g) => g.permission === 'invoice_in.approve' || g.permission === 'invoice_in.approve_large')) return { approvals: 0 };
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      const limit = await limitOf(tx);
      const list = await incomingList(req, tx, scope);
      return { approvals: list.filter((r) => stepInfo(req, r.inv, r.target, limit).canAdvance).length };
    });
  });

  app.get('/incoming-invoices/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { inv, order, target, project } = await incomingAccess(req, tx, id, false);
      const limit = await limitOf(tx);
      const [[full], lines, docs, users] = await inSeries(
        () => loadOrders(tx, [order.projectId]).then((os) => os.filter((o) => o.id === order.id)),
        () => tx.select().from(schema.incomingInvoiceLine).where(eq(schema.incomingInvoiceLine.invoiceId, id)),
        () =>
          tx
            .select({ id: schema.document.id, fileName: schema.document.fileName, mimeType: schema.document.mimeType, sizeBytes: schema.document.sizeBytes, lockedAt: schema.document.lockedAt, createdAt: schema.document.createdAt })
            .from(schema.document)
            .where(and(eq(schema.document.ownerType, 'incoming_invoice'), eq(schema.document.ownerId, id))),
        () => tx.select({ userId: schema.employee.userId, name: schema.employee.firstName, last: schema.employee.lastName, shortcode: schema.employee.shortcode }).from(schema.employee),
      );
      const who = (u: string | null) => {
        if (!u) return null;
        const e = users.find((x) => x.userId === u);
        return e ? `${e.name} ${e.last}` : null;
      };
      return {
        ...inv,
        kindLabel: INCOMING_KIND_LABELS[inv.kind as IncomingKind],
        statusLabel: INCOMING_STATUS_LABELS[inv.status as IncomingStatus],
        enteredByName: who(inv.enteredBy),
        checkedByName: who(inv.checkedBy),
        approvedByName: who(inv.approvedBy),
        project: { id: project.id, number: project.number, name: project.name },
        order: full,
        lines,
        documents: docs,
        canEdit: inv.status === 'received' && req.auth.can('subcontract.manage', target),
        canAttach: req.auth.can('subcontract.manage', target),
        canPay: inv.status === 'approved' && req.auth.can('payments.manage', target),
        canReturn: inv.status !== 'approved' && (req.auth.can('invoice_in.approve', target) || req.auth.can('invoice_in.approve_large', target)),
        ...stepInfo(req, inv, target, limit),
        limitCents: limit,
      };
    });
  });

  async function validateLines(tx: Tx, orderId: string, lines: { positionId: string; netCents: number }[]) {
    const positions = await tx.select({ id: schema.subcontractPosition.id }).from(schema.subcontractPosition).where(eq(schema.subcontractPosition.orderId, orderId));
    const seen = new Set<string>();
    for (const l of lines) {
      if (!positions.some((p) => p.id === l.positionId)) throw new HttpError(400, 'validation', 'Die Position gehört nicht zum Auftrag.');
      if (seen.has(l.positionId)) throw new HttpError(400, 'validation', 'Jede Position nur einmal je Rechnung.');
      seen.add(l.positionId);
    }
    return lines.filter((l) => l.netCents !== 0);
  }

  /** 5.4.3 Eingangsrechnung gegen die Positionen erfassen (manuell, Entscheidung Punkt 4) */
  app.post('/incoming-invoices', async (req) => {
    const body = IncomingBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const { order } = await orderAccess(req, tx, body.orderId, true);
      if (order.status !== 'ordered' && order.status !== 'completed') throw new HttpError(409, 'conflict', 'Rechnungen gibt es nur zu beauftragten Aufträgen.');
      const lines = await validateLines(tx, order.id, body.lines);
      if (!lines.length) throw new HttpError(400, 'validation', 'Mindestens eine Position mit Betrag.');
      const vatRatePct = body.vatRatePct ?? order.vatRatePct;
      const totals = invoiceTotals(lines.map((l) => l.netCents), vatRatePct);
      try {
        const [row] = await tx
          .insert(schema.incomingInvoice)
          .values({
            tenantId: req.auth.tenantId,
            orderId: order.id,
            addressId: order.addressId,
            documentNo: body.documentNo,
            kind: body.kind,
            invoiceDate: body.invoiceDate,
            receivedOn: body.receivedOn ?? req.auth.today,
            dueDate: body.dueDate,
            vatRatePct,
            ...totals,
            note: body.note,
            enteredBy: req.auth.userId,
          })
          .returning({ id: schema.incomingInvoice.id });
        await tx.insert(schema.incomingInvoiceLine).values(lines.map((l) => ({ tenantId: req.auth.tenantId, invoiceId: row!.id, ...l })));
        return row;
      } catch (e) {
        conflictFrom(e, { incoming_invoice_document_uq: `Die Rechnung ${body.documentNo} dieses Nachunternehmers ist bereits erfasst (keine doppelte Buchung, 6.5).` });
      }
    });
  });

  app.patch('/incoming-invoices/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = IncomingBody.omit({ orderId: true }).partial().parse(req.body);
    return req.auth.db(async (tx) => {
      const { inv } = await incomingAccess(req, tx, id, true);
      if (inv.status !== 'received') throw new HttpError(409, 'conflict', 'Nur eingegangene, noch nicht geprüfte Rechnungen sind änderbar.');
      const { lines: newLines, ...fields } = body;
      const update: Partial<typeof schema.incomingInvoice.$inferInsert> = { ...fields };
      try {
        if (newLines) {
          const lines = await validateLines(tx, inv.orderId, newLines);
          if (!lines.length) throw new HttpError(400, 'validation', 'Mindestens eine Position mit Betrag.');
          await tx.delete(schema.incomingInvoiceLine).where(eq(schema.incomingInvoiceLine.invoiceId, id));
          await tx.insert(schema.incomingInvoiceLine).values(lines.map((l) => ({ tenantId: req.auth.tenantId, invoiceId: id, ...l })));
        }
        const lines = await tx.select({ netCents: schema.incomingInvoiceLine.netCents }).from(schema.incomingInvoiceLine).where(eq(schema.incomingInvoiceLine.invoiceId, id));
        Object.assign(update, invoiceTotals(lines.map((l) => l.netCents), fields.vatRatePct ?? inv.vatRatePct));
        await tx.update(schema.incomingInvoice).set(update).where(eq(schema.incomingInvoice.id, id));
      } catch (e) {
        if (e instanceof HttpError) throw e;
        conflictFrom(e, { incoming_invoice_document_uq: 'Diese Belegnummer ist für den Nachunternehmer bereits erfasst.' });
      }
      return { ok: true };
    });
  });

  app.delete('/incoming-invoices/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { inv } = await incomingAccess(req, tx, id, true);
      if (inv.status !== 'received') throw new HttpError(409, 'conflict', 'Nur eingegangene, noch nicht geprüfte Rechnungen lassen sich löschen.');
      await tx.delete(schema.document).where(and(eq(schema.document.ownerType, 'incoming_invoice'), eq(schema.document.ownerId, id)));
      await tx.delete(schema.incomingInvoice).where(eq(schema.incomingInvoice.id, id));
      return { ok: true };
    });
  });

  /** 5.4.3 Freigabe: PL prüft sachlich und gibt frei; über der Grenze zusätzlich GF. Bei Freigabe Kostenbuchung und Archiv. */
  app.post('/incoming-invoices/:id/approve', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { inv, order, target } = await incomingAccess(req, tx, id, false);
      const limit = await limitOf(tx);
      const step = nextIncomingStep(inv.status as IncomingStatus, inv.netCents, limit);
      if (!step) throw new HttpError(409, 'conflict', 'Die Rechnung ist bereits zur Zahlung freigegeben.');
      req.auth.require(step.permission, target);
      const blocked = incomingStepBlocked(step, req.auth.userId, inv.enteredBy, inv.checkedBy);
      if (blocked) throw new HttpError(409, 'four_eyes', blocked);
      const now = new Date();
      const update: Partial<typeof schema.incomingInvoice.$inferInsert> = { status: step.nextStatus, returnComment: null };
      if (step.action === 'check') Object.assign(update, { checkedBy: req.auth.userId, checkedAt: now });
      if (step.nextStatus === 'approved') Object.assign(update, { approvedBy: req.auth.userId, approvedAt: now });
      await tx.update(schema.incomingInvoice).set(update).where(eq(schema.incomingInvoice.id, id));
      if (step.nextStatus === 'approved') {
        await syncIncomingInvoicePostings(tx, req.auth.tenantId, id);
        await tx.update(schema.document).set({ lockedAt: now }).where(and(eq(schema.document.ownerType, 'incoming_invoice'), eq(schema.document.ownerId, id)));
        // Schlussrechnung freigegeben: Auftrag abgeschlossen (5.4.2, Datum automatisch)
        if (inv.kind === 'final' && order.status === 'ordered') await setOrderStatus(tx, req, order, 'completed', req.auth.today);
      }
      return { ok: true, status: step.nextStatus };
    });
  });

  /** zurück an die Erfassung (mit Kommentar) */
  app.post('/incoming-invoices/:id/return', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { comment } = z.object({ comment: z.string().trim().min(1).max(1000) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const { inv, target } = await incomingAccess(req, tx, id, false);
      if (inv.status === 'approved') throw new HttpError(409, 'conflict', 'Freigegebene Rechnungen sind gesperrt (GoBD).');
      if (!req.auth.can('invoice_in.approve', target) && !req.auth.can('invoice_in.approve_large', target)) req.auth.require('invoice_in.approve', target);
      await tx.update(schema.incomingInvoice).set({ status: 'received', returnComment: comment, checkedBy: null, checkedAt: null }).where(eq(schema.incomingInvoice.id, id));
      return { ok: true };
    });
  });

  /** bezahlt am (bis zum CAMT-Import von Hand, Verwaltung) */
  app.post('/incoming-invoices/:id/paid', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { paidOn } = z.object({ paidOn: zDate.nullable() }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const { inv, target } = await incomingAccess(req, tx, id, false);
      req.auth.require('payments.manage', target);
      if (inv.status !== 'approved') throw new HttpError(409, 'conflict', 'Bezahlt werden nur zur Zahlung freigegebene Rechnungen.');
      if (paidOn && paidOn > req.auth.today) throw new HttpError(400, 'validation', 'Das Zahlungsdatum liegt in der Zukunft.');
      await tx.update(schema.incomingInvoice).set({ paidOn }).where(eq(schema.incomingInvoice.id, id));
      return { ok: true };
    });
  });

  /* Dokumente -------------------------------------------------------------------------------------- */

  async function ownerAccess(req: FastifyRequest, tx: Tx, ownerType: 'subcontract_order' | 'incoming_invoice' | 'travel_item', ownerId: string, edit: boolean) {
    // 6.4 Belege zu Reisekosten: Rechte der Reise (eigener Entwurf bzw. Freigabe)
    if (ownerType === 'travel_item') return travelItemAccess(req, tx, ownerId, edit);
    if (ownerType === 'subcontract_order') return { ...(await orderAccess(req, tx, ownerId, edit)), locked: false };
    const a = await incomingAccess(req, tx, ownerId, edit);
    return { ...a, locked: a.inv.status === 'approved' };
  }

  app.post('/documents', { bodyLimit: 15 * 1024 * 1024 }, async (req) => {
    const body = DocumentBody.parse(req.body);
    const content = Buffer.from(body.data, 'base64');
    if (content.length === 0) throw new HttpError(400, 'validation', 'Die Datei ist leer.');
    if (content.length > DOCUMENT_MAX_BYTES) throw new HttpError(400, 'validation', 'Dateien bis 10 MB.');
    if (body.mimeType === 'application/pdf' && content.subarray(0, 5).toString('latin1') !== '%PDF-') throw new HttpError(400, 'validation', 'Die Datei ist kein PDF.');
    return req.auth.db(async (tx) => {
      const { locked } = await ownerAccess(req, tx, body.ownerType, body.ownerId, true);
      const [row] = await tx
        .insert(schema.document)
        .values({
          tenantId: req.auth.tenantId,
          ownerType: body.ownerType,
          ownerId: body.ownerId,
          fileName: body.fileName,
          mimeType: body.mimeType,
          sizeBytes: content.length,
          sha256: createHash('sha256').update(content).digest('hex'),
          content,
          lockedAt: locked ? new Date() : null,
          createdBy: req.auth.userId,
        })
        .returning({ id: schema.document.id });
      return row;
    });
  });

  app.get('/documents/:id', async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    const doc = await req.auth.db(async (tx) => {
      const [d] = await tx.select().from(schema.document).where(eq(schema.document.id, id));
      if (!d) throw new HttpError(404, 'not_found', 'Dokument nicht gefunden.');
      await ownerAccess(req, tx, d.ownerType as 'subcontract_order' | 'incoming_invoice' | 'travel_item', d.ownerId, false);
      return d;
    });
    return reply
      .header('content-type', doc.mimeType)
      .header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`)
      .header('cache-control', 'private, no-store')
      .header('x-content-type-options', 'nosniff')
      .send(doc.content);
  });

  app.delete('/documents/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const [d] = await tx.select({ id: schema.document.id, ownerType: schema.document.ownerType, ownerId: schema.document.ownerId }).from(schema.document).where(eq(schema.document.id, id));
      if (!d) throw new HttpError(404, 'not_found', 'Dokument nicht gefunden.');
      await ownerAccess(req, tx, d.ownerType as 'subcontract_order' | 'incoming_invoice' | 'travel_item', d.ownerId, true);
      try {
        await tx.delete(schema.document).where(eq(schema.document.id, id));
      } catch (e) {
        conflictFrom(e, { document_locked: 'Das Original eines freigegebenen Belegs ist archiviert und nicht löschbar (GoBD).' });
      }
      return { ok: true };
    });
  });
}
