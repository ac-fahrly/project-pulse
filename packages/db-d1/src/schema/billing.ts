/**
 * Kap. 7.1–7.3 Ausgangsrechnungen und Zahlungen. MVP: keine Mahnung, kein GoBD-Export, kein ZUGFeRD.
 * Alle Beträge in Cent.
 */
import { index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';
import { audit, pk } from './common';

export const invoiceOut = sqliteTable(
  'invoice_out',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    projectId: text('project_id').notNull(),
    kind: text('kind').notNull().default('partial'), // 'partial' | 'final' | 'cancellation' | 'manual'
    number: text('number'), // bei Freigabe vergeben
    issueDate: text('issue_date'), // bei Freigabe
    serviceFrom: text('service_from'),
    serviceUntil: text('service_until'),
    status: text('status').notNull().default('draft'), // draft|approved|sent|paid|written_off|cancelled
    recipientAddressId: text('recipient_address_id'),
    recipientSnapshot: text('recipient_snapshot'), // JSON
    vatRatePct: integer('vat_rate_pct').notNull().default(19),
    netCents: integer('net_cents').notNull().default(0),
    vatCents: integer('vat_cents').notNull().default(0),
    grossCents: integer('gross_cents').notNull().default(0),
    paidCents: integer('paid_cents').notNull().default(0),
    paymentDueDays: integer('payment_due_days').notNull().default(14),
    approvedBy: text('approved_by'),
    approvedAt: text('approved_at'),
    ...audit(),
  },
  (t) => [
    unique('invoice_out_tenant_id_uq').on(t.tenantId, t.id),
    index('invoice_out_project_idx').on(t.tenantId, t.projectId),
    index('invoice_out_status_idx').on(t.tenantId, t.status),
    unique('invoice_out_number_uq').on(t.tenantId, t.number),
  ],
);

export const invoiceLine = sqliteTable(
  'invoice_line',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    invoiceId: text('invoice_id').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    phaseId: text('phase_id'),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitPriceCents: integer('unit_price_cents').notNull().default(0),
    netCents: integer('net_cents').notNull().default(0),
    ...audit(),
  },
  (t) => [index('invoice_line_invoice_idx').on(t.tenantId, t.invoiceId, t.sortOrder)],
);

export const payment = sqliteTable(
  'payment',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    invoiceId: text('invoice_id').notNull(),
    receivedOn: text('received_on').notNull(),
    amountCents: integer('amount_cents').notNull(),
    receiptNo: text('receipt_no'),
    notes: text('notes'),
    ...audit(),
  },
  (t) => [index('payment_invoice_idx').on(t.tenantId, t.invoiceId)],
);
