/**
 * Phase 8 / Punkt 4: Nachunternehmer (5.4) – Aufträge mit Positionen je Phase (Wert fließt in die Budgetierung 5.2),
 * Statushistorie mit automatischem Datum, Eingangsrechnungen gegen die Positionen (5.4.3) mit Freigabe und Kostenbuchung
 * (Kostenart Fremdleister 2998 über `posting`), Dokumente (Vergleichsangebote, Originale) in der Datenbank.
 */
import { sql } from 'drizzle-orm';
import { bigint, check, customType, date, foreignKey, index, integer, numeric, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { auditColumns, pk } from './common';
import { address, addressContact } from './masterdata';
import { tenant, userAccount } from './platform';
import { phase, project } from './projects';

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** 5.4.2 Nachunternehmer-Auftrag eines Projekts */
export const subcontractOrder = pgTable(
  'subcontract_order',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    addressId: uuid('address_id').notNull(),
    contactId: uuid('contact_id'),
    /** Auftragsnummer (eigene oder die des Nachunternehmers) */
    number: text('number'),
    title: text('title').notNull(),
    status: text('status').notNull().default('offer'),
    /** automatisch beim Statuswechsel gesetzt */
    offerDate: date('offer_date'),
    orderedOn: date('ordered_on'),
    completedOn: date('completed_on'),
    cancelledOn: date('cancelled_on'),
    vatRatePct: numeric('vat_rate_pct', { precision: 5, scale: 2 }).notNull().default('19'),
    note: text('note'),
    ...auditColumns(),
  },
  (t) => [
    unique('subcontract_order_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'subcontract_order_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }),
    foreignKey({ name: 'subcontract_order_address_fk', columns: [t.tenantId, t.addressId], foreignColumns: [address.tenantId, address.id] }),
    foreignKey({ name: 'subcontract_order_contact_fk', columns: [t.tenantId, t.contactId], foreignColumns: [addressContact.tenantId, addressContact.id] }),
    index('subcontract_order_project_idx').on(t.tenantId, t.projectId),
    check('subcontract_order_status_ck', sql`${t.status} in ('offer','ordered','completed','cancelled')`),
    check('subcontract_order_vat_ck', sql`${t.vatRatePct} between 0 and 100`),
  ],
);

/** 5.4.2 Statushistorie (Angebots- und Vertragsstatus mit Datum) */
export const subcontractOrderStatus = pgTable(
  'subcontract_order_status',
  {
    id: pk(),
    tenantId: tenantRef(),
    orderId: uuid('order_id').notNull(),
    status: text('status').notNull(),
    date: date('date').notNull(),
    changedBy: uuid('changed_by').references(() => userAccount.id, { onDelete: 'set null' }),
    ...auditColumns(),
  },
  (t) => [
    unique('subcontract_order_status_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'subcontract_order_status_order_fk', columns: [t.tenantId, t.orderId], foreignColumns: [subcontractOrder.tenantId, subcontractOrder.id] }).onDelete('cascade'),
    check('subcontract_order_status_ck', sql`${t.status} in ('offer','ordered','completed','cancelled')`),
  ],
);

/** 5.4.2 Auftragsposition je Projektphase (Blatt); ihr Wert fließt in `phase.subcontractor_cents` */
export const subcontractPosition = pgTable(
  'subcontract_position',
  {
    id: pk(),
    tenantId: tenantRef(),
    orderId: uuid('order_id').notNull(),
    phaseId: uuid('phase_id').notNull(),
    sort: integer('sort').notNull().default(0),
    description: text('description').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    ...auditColumns(),
  },
  (t) => [
    unique('subcontract_position_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'subcontract_position_order_fk', columns: [t.tenantId, t.orderId], foreignColumns: [subcontractOrder.tenantId, subcontractOrder.id] }).onDelete('cascade'),
    foreignKey({ name: 'subcontract_position_phase_fk', columns: [t.tenantId, t.phaseId], foreignColumns: [phase.tenantId, phase.id] }),
    index('subcontract_position_order_idx').on(t.tenantId, t.orderId),
    check('subcontract_position_amount_ck', sql`${t.amountCents} >= 0`),
  ],
);

/** 5.4.3 Eingangsrechnung eines Nachunternehmers: eingegangen → geprüft → zur Zahlung freigegeben (dann gesperrt) */
export const incomingInvoice = pgTable(
  'incoming_invoice',
  {
    id: pk(),
    tenantId: tenantRef(),
    orderId: uuid('order_id').notNull(),
    /** Absender (aus dem Auftrag); mit der Belegnummer eindeutig – keine doppelte Buchung (6.5) */
    addressId: uuid('address_id').notNull(),
    documentNo: text('document_no').notNull(),
    kind: text('kind').notNull().default('progress'),
    invoiceDate: date('invoice_date').notNull(),
    receivedOn: date('received_on').notNull(),
    dueDate: date('due_date'),
    netCents: bigint('net_cents', { mode: 'number' }).notNull().default(0),
    vatRatePct: numeric('vat_rate_pct', { precision: 5, scale: 2 }).notNull().default('19'),
    vatCents: bigint('vat_cents', { mode: 'number' }).notNull().default(0),
    grossCents: bigint('gross_cents', { mode: 'number' }).notNull().default(0),
    status: text('status').notNull().default('received'),
    enteredBy: uuid('entered_by').references(() => userAccount.id, { onDelete: 'set null' }),
    checkedBy: uuid('checked_by').references(() => userAccount.id, { onDelete: 'set null' }),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    approvedBy: uuid('approved_by').references(() => userAccount.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    returnComment: text('return_comment'),
    /** bezahlt am (bis zum CAMT-Import von Hand; Verwaltung) */
    paidOn: date('paid_on'),
    note: text('note'),
    ...auditColumns(),
  },
  (t) => [
    unique('incoming_invoice_tenant_id_uq').on(t.tenantId, t.id),
    unique('incoming_invoice_document_uq').on(t.tenantId, t.addressId, t.documentNo),
    foreignKey({ name: 'incoming_invoice_order_fk', columns: [t.tenantId, t.orderId], foreignColumns: [subcontractOrder.tenantId, subcontractOrder.id] }),
    foreignKey({ name: 'incoming_invoice_address_fk', columns: [t.tenantId, t.addressId], foreignColumns: [address.tenantId, address.id] }),
    index('incoming_invoice_order_idx').on(t.tenantId, t.orderId),
    check('incoming_invoice_status_ck', sql`${t.status} in ('received','checked','approved')`),
    check('incoming_invoice_kind_ck', sql`${t.kind} in ('progress','final')`),
    check('incoming_invoice_vat_ck', sql`${t.vatRatePct} between 0 and 100`),
  ],
);

/** 5.4.3 Rechnungsbetrag je Auftragsposition (netto) */
export const incomingInvoiceLine = pgTable(
  'incoming_invoice_line',
  {
    id: pk(),
    tenantId: tenantRef(),
    invoiceId: uuid('invoice_id').notNull(),
    positionId: uuid('position_id').notNull(),
    netCents: bigint('net_cents', { mode: 'number' }).notNull(),
    ...auditColumns(),
  },
  (t) => [
    unique('incoming_invoice_line_tenant_id_uq').on(t.tenantId, t.id),
    unique('incoming_invoice_line_position_uq').on(t.tenantId, t.invoiceId, t.positionId),
    foreignKey({ name: 'incoming_invoice_line_invoice_fk', columns: [t.tenantId, t.invoiceId], foreignColumns: [incomingInvoice.tenantId, incomingInvoice.id] }).onDelete('cascade'),
    foreignKey({ name: 'incoming_invoice_line_position_fk', columns: [t.tenantId, t.positionId], foreignColumns: [subcontractPosition.tenantId, subcontractPosition.id] }),
  ],
);

/**
 * Dokumente (Entscheidung Punkt 4): Vergleichsangebote am Auftrag, Originale der Eingangsrechnungen. Inhalt in der
 * Datenbank (bis 10 MB), `locked_at` sperrt Originale freigegebener Rechnungen gegen Ändern und Löschen (GoBD, Trigger).
 */
export const document = pgTable(
  'document',
  {
    id: pk(),
    tenantId: tenantRef(),
    ownerType: text('owner_type').notNull(),
    ownerId: uuid('owner_id').notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    content: bytea('content').notNull(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    ...auditColumns(),
  },
  (t) => [
    unique('document_tenant_id_uq').on(t.tenantId, t.id),
    index('document_owner_idx').on(t.tenantId, t.ownerType, t.ownerId),
    check('document_owner_ck', sql`${t.ownerType} in ('subcontract_order','incoming_invoice','travel_item')`),
    check('document_size_ck', sql`${t.sizeBytes} between 1 and 10485760 and octet_length(${t.content}) = ${t.sizeBytes}`),
  ],
);
