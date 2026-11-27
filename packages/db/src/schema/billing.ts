/**
 * Phase 7: Rechnungsstellung (7.1), Erlösbuchung (7.2, über posting), Zahlungen und offene Posten (7.3),
 * Mahnwesen (7.4), GoBD-Sperre (7.5, Trigger in der Migration).
 */
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { auditColumns, pk } from './common';
import { address, bankAccount } from './masterdata';
import { feeCalculation } from './fees';
import { tenant, userAccount } from './platform';
import { phase, project } from './projects';

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

/**
 * 7.1 Lückenlose Nummernkreise je Mandant; Vergabe erst bei Freigabe. `year` 0 = Muster ohne Jahr (fortlaufend),
 * `scope` '' = Mandant oder ID der Organisationseinheit (eigene Kreise je OE, Spec-Update 25.11.2026).
 */
export const invoiceNumberSequence = pgTable(
  'invoice_number_sequence',
  {
    tenantId: tenantRef(),
    year: integer('year').notNull(),
    scope: text('scope').notNull().default(''),
    nextValue: integer('next_value').notNull().default(1),
  },
  (t) => [primaryKey({ name: 'invoice_number_sequence_pk', columns: [t.tenantId, t.year, t.scope] }), check('invoice_number_sequence_ck', sql`${t.nextValue} >= 1`)],
);

/** 7.1 Ausgangsrechnung: Entwurf → in Freigabe → freigegeben (Nummer, gesperrt, Erlös gebucht) → ggf. storniert. */
export const invoice = pgTable(
  'invoice',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    clientAddressId: uuid('client_address_id'),
    kind: text('kind').notNull(),
    cancelsInvoiceId: uuid('cancels_invoice_id'),
    number: text('number'),
    invoiceDate: date('invoice_date').notNull(),
    dueDate: date('due_date'),
    /** 7.1 Leistungszeitraum (von–bis); der USt-Satz richtet sich nach dem Ende */
    serviceFrom: date('service_from'),
    serviceUntil: date('service_until'),
    vatRatePct: numeric('vat_rate_pct', { precision: 5, scale: 2 }).notNull().default('19'),
    /** USt-Satz von Hand gesetzt (sonst nach Leistungszeitraum aus der Tabelle) */
    vatManual: boolean('vat_manual').notNull().default(false),
    /** 7.1 Nachversteuerung bzw. Minderung der Vorrechnungen bei Satzänderung (in vat_cents enthalten) */
    vatAdjustmentCents: bigint('vat_adjustment_cents', { mode: 'number' }).notNull().default(0),
    netCents: bigint('net_cents', { mode: 'number' }).notNull().default(0),
    vatCents: bigint('vat_cents', { mode: 'number' }).notNull().default(0),
    grossCents: bigint('gross_cents', { mode: 'number' }).notNull().default(0),
    /** 4.2.1 Sicherheitseinbehalt aus der Honorarberechnung (in % des Bruttobetrags; Zahlbetrag = Brutto − Einbehalt) */
    retentionPct: numeric('retention_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    /** Einbehalt dieser Rechnung (Differenz zum bisherigen; Schlussrechnung negativ = Auflösung), Zahlbetrag = Brutto − Einbehalt */
    retentionCents: bigint('retention_cents', { mode: 'number' }).notNull().default(0),
    retentionMode: text('retention_mode').notNull().default('none'),
    retentionFlatCents: bigint('retention_flat_cents', { mode: 'number' }).notNull().default(0),
    /** 7.1 Brutto-Zu-/Abschläge (nur Zahlbetrag, Entscheidung 26.11.2026) und durchlaufende Posten (ohne USt) */
    grossAdjustmentCents: bigint('gross_adjustment_cents', { mode: 'number' }).notNull().default(0),
    passThroughCents: bigint('pass_through_cents', { mode: 'number' }).notNull().default(0),
    /** 7.1 manuelle Rechnung: extern erstellt, Nummer und Datum von Hand (Vier-Augen-Freigabe wie alle Rechnungen) */
    isManual: boolean('is_manual').notNull().default(false),
    externalNumber: text('external_number'),
    /** 7.4 rechnungsspezifische Mahnfrist (Tage je Stufe) */
    dunningDays: integer('dunning_days'),
    /** 7.3 Übergabe an Inkasso (fortschreibbar nach der Sperre) */
    collectionSince: date('collection_since'),
    collectionNote: text('collection_note'),
    /** 4.3 Rechnungsfolge: null = Hauptvertrag, sonst der Nachtrag (eigener kumulativer Abzug und Einbehalt) */
    addendumId: uuid('addendum_id'),
    /** 7.5 Empfänger zum Zeitpunkt der Freigabe (Name, Anschrift, Anrede) – spätere Adressänderungen ändern den Beleg nicht */
    recipient: jsonb('recipient'),
    status: text('status').notNull().default('draft'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: uuid('submitted_by').references(() => userAccount.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvedBy: uuid('approved_by').references(() => userAccount.id, { onDelete: 'set null' }),
    returnComment: text('return_comment'),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    isIntercompany: boolean('is_intercompany').notNull().default(false),
    format: text('format').notNull().default('pdf'),
    intro: text('intro'),
    note: text('note'),
    ...auditColumns(),
  },
  (t) => [
    unique('invoice_tenant_id_uq').on(t.tenantId, t.id),
    unique('invoice_number_uq').on(t.tenantId, t.number),
    foreignKey({ name: 'invoice_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }),
    foreignKey({ name: 'invoice_client_fk', columns: [t.tenantId, t.clientAddressId], foreignColumns: [address.tenantId, address.id] }),
    foreignKey({ name: 'invoice_cancels_fk', columns: [t.tenantId, t.cancelsInvoiceId], foreignColumns: [t.tenantId, t.id] }),
    foreignKey({ name: 'invoice_addendum_fk', columns: [t.tenantId, t.addendumId], foreignColumns: [feeCalculation.tenantId, feeCalculation.id] }),
    check('invoice_retention_mode_ck', sql`${t.retentionMode} in ('none','cumulative','invoice','flat')`),
    index('invoice_project_idx').on(t.tenantId, t.projectId),
    check('invoice_kind_ck', sql`${t.kind} in ('progress','partial','final','cancellation','partial_cancellation')`),
    check('invoice_status_ck', sql`${t.status} in ('draft','in_approval','released','cancelled')`),
    check('invoice_cancel_ck', sql`(${t.kind} in ('cancellation','partial_cancellation')) = (${t.cancelsInvoiceId} is not null)`),
    check('invoice_dunning_days_ck', sql`${t.dunningDays} is null or ${t.dunningDays} between 0 and 365`),
    check('invoice_number_ck', sql`(${t.status} in ('released','cancelled')) = (${t.number} is not null)`),
    check('invoice_format_ck', sql`${t.format} in ('pdf','xrechnung','zugferd')`),
    check('invoice_vat_ck', sql`${t.vatRatePct} between 0 and 100`),
  ],
);

/** 7.1 Durchlaufender Posten (z. B. Gebühr im Namen des Auftraggebers verauslagt): ohne USt, nach der Rechnungssumme */
export const passThroughItem = pgTable(
  'pass_through_item',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    addendumId: uuid('addendum_id'),
    date: date('date').notNull(),
    description: text('description').notNull(),
    receiptNo: text('receipt_no'),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** Rechnung, mit der er weiterberechnet wird (Entwurf oder freigegeben) */
    invoiceId: uuid('invoice_id'),
    ...auditColumns(),
  },
  (t) => [
    unique('pass_through_item_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'pass_through_item_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }),
    foreignKey({ name: 'pass_through_item_addendum_fk', columns: [t.tenantId, t.addendumId], foreignColumns: [feeCalculation.tenantId, feeCalculation.id] }),
    foreignKey({ name: 'pass_through_item_invoice_fk', columns: [t.tenantId, t.invoiceId], foreignColumns: [invoice.tenantId, invoice.id] }).onDelete('set null'),
    check('pass_through_item_amount_ck', sql`${t.amountCents} > 0`),
  ],
);

/** 7.1/7.2 Rechnungszeilen: Honorar je Phase (kumuliert), Nebenkosten, Zeithonorar, Abzug. */
export const invoiceLine = pgTable(
  'invoice_line',
  {
    id: pk(),
    tenantId: tenantRef(),
    invoiceId: uuid('invoice_id').notNull(),
    phaseId: uuid('phase_id'),
    sort: integer('sort').notNull().default(0),
    kind: text('kind').notNull().default('fee'),
    description: text('description').notNull(),
    /** kumulierte Abschläge: Leistungsstand und bisher abgerechnet (Entscheidung Phase 7) */
    cumulativeCents: bigint('cumulative_cents', { mode: 'number' }),
    previousCents: bigint('previous_cents', { mode: 'number' }),
    netCents: bigint('net_cents', { mode: 'number' }).notNull(),
    /** 7.1 durchlaufender Posten dieser Zeile */
    passThroughItemId: uuid('pass_through_item_id'),
    /** 7.1 aus der Reisekostenerfassung übernommene Nebenkosten (6.4); Verweis ohne FK, Gegenstück travel_item.invoice_id */
    travelItemId: uuid('travel_item_id'),
  },
  (t) => [
    foreignKey({ name: 'invoice_line_invoice_fk', columns: [t.tenantId, t.invoiceId], foreignColumns: [invoice.tenantId, invoice.id] }).onDelete('cascade'),
    foreignKey({ name: 'invoice_line_phase_fk', columns: [t.tenantId, t.phaseId], foreignColumns: [phase.tenantId, phase.id] }),
    foreignKey({ name: 'invoice_line_pass_through_fk', columns: [t.tenantId, t.passThroughItemId], foreignColumns: [passThroughItem.tenantId, passThroughItem.id] }),
    index('invoice_line_invoice_idx').on(t.tenantId, t.invoiceId),
    check('invoice_line_kind_ck', sql`${t.kind} in ('fee','additional_cost','time_fee','deduction','gross_adjustment','pass_through')`),
  ],
);

/** 7.3 Zahlungseingang (manuell; CAMT.053-Import folgt in Phase 8). */
export const payment = pgTable(
  'payment',
  {
    id: pk(),
    tenantId: tenantRef(),
    bankAccountId: uuid('bank_account_id'),
    date: date('date').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    payerAddressId: uuid('payer_address_id'),
    reference: text('reference'),
    /** 7.3 Belegnummer, interne und druckbare Bemerkung */
    receiptNo: text('receipt_no'),
    internalNote: text('internal_note'),
    printNote: text('print_note'),
    source: text('source').notNull().default('manual'),
    ...auditColumns(),
  },
  (t) => [
    unique('payment_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'payment_bank_fk', columns: [t.tenantId, t.bankAccountId], foreignColumns: [bankAccount.tenantId, bankAccount.id] }),
    foreignKey({ name: 'payment_payer_fk', columns: [t.tenantId, t.payerAddressId], foreignColumns: [address.tenantId, address.id] }),
    index('payment_date_idx').on(t.tenantId, t.date),
    check('payment_source_ck', sql`${t.source} in ('manual','camt')`),
    check('payment_amount_ck', sql`${t.amountCents} > 0`),
  ],
);

/** 7.3 Zuordnung Zahlung → Rechnung; Differenz (Skonto, Einbehalt, sonstige) wird ausgebucht. */
export const paymentAllocation = pgTable(
  'payment_allocation',
  {
    id: pk(),
    tenantId: tenantRef(),
    paymentId: uuid('payment_id').notNull(),
    invoiceId: uuid('invoice_id').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    differenceCents: bigint('difference_cents', { mode: 'number' }).notNull().default(0),
    differenceReason: text('difference_reason'),
  },
  (t) => [
    foreignKey({ name: 'payment_allocation_payment_fk', columns: [t.tenantId, t.paymentId], foreignColumns: [payment.tenantId, payment.id] }).onDelete('cascade'),
    foreignKey({ name: 'payment_allocation_invoice_fk', columns: [t.tenantId, t.invoiceId], foreignColumns: [invoice.tenantId, invoice.id] }),
    index('payment_allocation_invoice_idx').on(t.tenantId, t.invoiceId),
    check('payment_allocation_reason_ck', sql`${t.differenceReason} is null or ${t.differenceReason} in ('skonto','retention','partial','other')`),
    check('payment_allocation_diff_ck', sql`${t.differenceCents} = 0 or ${t.differenceReason} is not null`),
  ],
);

/** 7.3/9.4 Kontostand je Bankkonto (Startwert des Liquiditätsplans). */
export const bankBalance = pgTable(
  'bank_balance',
  {
    id: pk(),
    tenantId: tenantRef(),
    bankAccountId: uuid('bank_account_id').notNull(),
    date: date('date').notNull(),
    balanceCents: bigint('balance_cents', { mode: 'number' }).notNull(),
    source: text('source').notNull().default('manual'),
    ...auditColumns(),
  },
  (t) => [
    unique('bank_balance_day_uq').on(t.tenantId, t.bankAccountId, t.date),
    foreignKey({ name: 'bank_balance_account_fk', columns: [t.tenantId, t.bankAccountId], foreignColumns: [bankAccount.tenantId, bankAccount.id] }).onDelete('cascade'),
    check('bank_balance_source_ck', sql`${t.source} in ('manual','camt')`),
  ],
);

/** 7.4 Mahnstufen je Mandant: Abstand in Tagen und Gebühr. */
export const dunningLevel = pgTable(
  'dunning_level',
  {
    tenantId: tenantRef(),
    level: integer('level').notNull(),
    daysAfterPrevious: integer('days_after_previous').notNull(),
    feeCents: bigint('fee_cents', { mode: 'number' }).notNull().default(0),
  },
  (t) => [
    primaryKey({ name: 'dunning_level_pk', columns: [t.tenantId, t.level] }),
    check('dunning_level_ck', sql`${t.level} between 1 and 4 and ${t.daysAfterPrevious} between 0 and 365 and ${t.feeCents} >= 0`),
  ],
);

/** 7.4 Mahnung (gesperrt wie Rechnungen, GoBD) mit Gebühr, Zinsen und Grundlage. */
export const dunning = pgTable(
  'dunning',
  {
    id: pk(),
    tenantId: tenantRef(),
    invoiceId: uuid('invoice_id').notNull(),
    level: integer('level').notNull(),
    date: date('date').notNull(),
    openCents: bigint('open_cents', { mode: 'number' }).notNull(),
    feeCents: bigint('fee_cents', { mode: 'number' }).notNull().default(0),
    interestCents: bigint('interest_cents', { mode: 'number' }).notNull().default(0),
    flatFeeCents: bigint('flat_fee_cents', { mode: 'number' }).notNull().default(0),
    interestBasis: jsonb('interest_basis'),
    sentVia: text('sent_via').notNull().default('print'),
    /** 7.4 Mahnnummer; gemeinsame Mahnung mehrerer Rechnungen eines Ansatzes teilt die Nummer */
    number: text('number'),
    lockedAt: timestamp('locked_at', { withTimezone: true }).notNull().defaultNow(),
    ...auditColumns(),
  },
  (t) => [
    foreignKey({ name: 'dunning_invoice_fk', columns: [t.tenantId, t.invoiceId], foreignColumns: [invoice.tenantId, invoice.id] }),
    unique('dunning_level_uq').on(t.tenantId, t.invoiceId, t.level),
    check('dunning_level_range_ck', sql`${t.level} between 1 and 4`),
    check('dunning_sent_ck', sql`${t.sentVia} in ('print','mail')`),
  ],
);

/** 7.4 Mahnsperre je Rechnung oder Auftraggeber, mit Grund und Ablaufdatum. */
export const dunningBlock = pgTable(
  'dunning_block',
  {
    id: pk(),
    tenantId: tenantRef(),
    invoiceId: uuid('invoice_id'),
    addressId: uuid('address_id'),
    reason: text('reason').notNull(),
    until: date('until'),
    ...auditColumns(),
  },
  (t) => [
    foreignKey({ name: 'dunning_block_invoice_fk', columns: [t.tenantId, t.invoiceId], foreignColumns: [invoice.tenantId, invoice.id] }).onDelete('cascade'),
    foreignKey({ name: 'dunning_block_address_fk', columns: [t.tenantId, t.addressId], foreignColumns: [address.tenantId, address.id] }).onDelete('cascade'),
    check('dunning_block_target_ck', sql`(${t.invoiceId} is null) <> (${t.addressId} is null)`),
  ],
);

/** 7.4 Basiszinssatz (§ 247 BGB) – zentrale Vorlage (2.4), global. */
export const baseInterestRate = pgTable('base_interest_rate', {
  validFrom: date('valid_from').primaryKey(),
  ratePct: numeric('rate_pct', { precision: 6, scale: 3 }).notNull(),
});

/**
 * 7.4 Basiszinssatz je Mandant (Entscheidung Phase 7): die Verwaltung pflegt ihn jedes Halbjahr (1.1./1.7.);
 * Startwerte aus der zentralen Vorlage `base_interest_rate`.
 */
export const interestBaseRate = pgTable(
  'interest_base_rate',
  {
    tenantId: tenantRef(),
    validFrom: date('valid_from').notNull(),
    ratePct: numeric('rate_pct', { precision: 6, scale: 3 }).notNull(),
    ...auditColumns(),
  },
  (t) => [
    primaryKey({ name: 'interest_base_rate_pk', columns: [t.tenantId, t.validFrom] }),
    check('interest_base_rate_half_year_ck', sql`to_char(${t.validFrom}, 'MM-DD') in ('01-01','07-01')`),
    check('interest_base_rate_range_ck', sql`${t.ratePct} between -10 and 20`),
  ],
);

/** 7.1 Umsatzsteuersätze je Land mit Gültigkeit (zentrale Vorlage, 2.4; vorerst Deutschland) */
export const vatRate = pgTable(
  'vat_rate',
  {
    country: text('country').notNull(),
    kind: text('kind').notNull(),
    validFrom: date('valid_from').notNull(),
    ratePct: numeric('rate_pct', { precision: 5, scale: 2 }).notNull(),
    /** false = mitgeliefert, vom Betreiber noch zu prüfen („bitte prüfen“, Stufe 4b) */
    checked: boolean('checked').notNull().default(true),
  },
  (t) => [primaryKey({ name: 'vat_rate_pk', columns: [t.country, t.kind, t.validFrom] }), check('vat_rate_kind_ck', sql`${t.kind} in ('standard','reduced','reduced2')`)],
);

/** 7.3 Zahlungsausfall (teilweise/vollständig): schließt den offenen Posten und mindert den Erlös (Entscheidung 26.11.2026) */
export const invoiceWriteOff = pgTable(
  'invoice_write_off',
  {
    id: pk(),
    tenantId: tenantRef(),
    invoiceId: uuid('invoice_id').notNull(),
    date: date('date').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    reason: text('reason').notNull(),
    ...auditColumns(),
  },
  (t) => [
    unique('invoice_write_off_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'invoice_write_off_invoice_fk', columns: [t.tenantId, t.invoiceId], foreignColumns: [invoice.tenantId, invoice.id] }),
    check('invoice_write_off_amount_ck', sql`${t.amountCents} > 0`),
  ],
);
