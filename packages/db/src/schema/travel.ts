/**
 * Phase 8 / Punkt 5a Reise- und Nebenkosten (6.4, Fahrzeugstamm und Länderliste 2.4): Reisen bzw. Monatsabrechnungen je
 * Mitarbeiter mit Positionen (Kilometer, Ticket, Übernachtung, Verpflegungspauschale, pauschal, mengenbezogen), Belege in
 * `document` (owner `travel_item`), Status Entwurf → eingereicht → freigegeben → erstattet; Buchung bei Freigabe ins
 * Hauptbuch (`posting` source `travel`).
 */
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, integer, numeric, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { invoice } from './billing';
import { auditColumns, pk } from './common';
import { employee } from './masterdata';
import { orgUnit } from './organization';
import { tenant, userAccount } from './platform';
import { phase, project } from './projects';

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

/** 2.4 Fahrzeugstamm: Privat- oder Firmenwagen, Kilometersatz (Vorgabe 0,30 €). */
export const vehicle = pgTable(
  'vehicle',
  {
    id: pk(),
    tenantId: tenantRef(),
    name: text('name').notNull(),
    plate: text('plate'),
    kind: text('kind').notNull().default('private'),
    /** Halter bei Privatwagen (optional) */
    employeeId: uuid('employee_id'),
    kmRateCents: integer('km_rate_cents').notNull().default(30),
    active: boolean('active').notNull().default(true),
    ...auditColumns(),
  },
  (t) => [
    unique('vehicle_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'vehicle_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }),
    check('vehicle_kind_ck', sql`${t.kind} in ('private','company')`),
    check('vehicle_rate_ck', sql`${t.kmRateCents} between 0 and 1000`),
    check('vehicle_name_ck', sql`length(trim(${t.name})) > 0`),
  ],
);

/** 2.4 Länderliste: Verpflegungs- und Übernachtungspauschalen je Land und Gültigkeit (Inland mitgeliefert, „bitte prüfen“). */
export const travelRate = pgTable(
  'travel_rate',
  {
    id: pk(),
    tenantId: tenantRef(),
    country: text('country').notNull(),
    validFrom: date('valid_from').notNull(),
    /** Abwesenheit 24 Stunden */
    fullDayCents: integer('full_day_cents').notNull(),
    /** An-/Abreisetag, eintägig über 8 Stunden */
    partialDayCents: integer('partial_day_cents').notNull(),
    overnightCents: integer('overnight_cents').notNull().default(0),
    checked: boolean('checked').notNull().default(true),
    ...auditColumns(),
  },
  (t) => [
    unique('travel_rate_tenant_id_uq').on(t.tenantId, t.id),
    unique('travel_rate_uq').on(t.tenantId, t.country, t.validFrom),
    check('travel_rate_country_ck', sql`${t.country} ~ '^[A-Z]{2}$'`),
    check('travel_rate_amounts_ck', sql`${t.fullDayCents} >= 0 and ${t.partialDayCents} >= 0 and ${t.overnightCents} >= 0`),
  ],
);

/** 6.4 Reise (mit Abreise, Rückkehr, Zielland) oder Monatsabrechnung eines Mitarbeiters. */
export const travelReport = pgTable(
  'travel_report',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    kind: text('kind').notNull().default('trip'),
    title: text('title').notNull(),
    /** Monatsabrechnung: 1. des Monats */
    month: date('month'),
    /** Ortszeit der Reise (ohne Zeitzone), z. B. 2026-03-02 07:30 */
    departureAt: timestamp('departure_at', { mode: 'string' }),
    returnAt: timestamp('return_at', { mode: 'string' }),
    country: text('country').notNull().default('DE'),
    destination: text('destination'),
    /** Vorgabe-Kostenstelle der Positionen */
    projectId: uuid('project_id'),
    phaseId: uuid('phase_id'),
    orgUnitId: uuid('org_unit_id'),
    status: text('status').notNull().default('draft'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvedBy: uuid('approved_by').references(() => userAccount.id),
    returnComment: text('return_comment'),
    reimbursedAt: timestamp('reimbursed_at', { withTimezone: true }),
    reimbursedBy: uuid('reimbursed_by').references(() => userAccount.id),
    /** 6.4 Erstattung (Punkt 5b): zuletzt exportiert (gegen Doppelexport) – `datev` oder `payroll` */
    exportedAt: timestamp('exported_at', { withTimezone: true }),
    exportKind: text('export_kind'),
    exportedBy: uuid('exported_by').references(() => userAccount.id),
    ...auditColumns(),
  },
  (t) => [
    unique('travel_report_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'travel_report_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }),
    foreignKey({ name: 'travel_report_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }),
    foreignKey({ name: 'travel_report_phase_fk', columns: [t.tenantId, t.phaseId], foreignColumns: [phase.tenantId, phase.id] }).onDelete('set null'),
    foreignKey({ name: 'travel_report_org_unit_fk', columns: [t.tenantId, t.orgUnitId], foreignColumns: [orgUnit.tenantId, orgUnit.id] }),
    index('travel_report_employee_idx').on(t.tenantId, t.employeeId),
    check('travel_report_kind_ck', sql`${t.kind} in ('trip','month')`),
    check('travel_report_status_ck', sql`${t.status} in ('draft','submitted','approved','reimbursed')`),
    check('travel_report_trip_ck', sql`${t.kind} <> 'trip' or (${t.departureAt} is not null and ${t.returnAt} is not null and ${t.returnAt} > ${t.departureAt})`),
    check('travel_report_month_ck', sql`${t.kind} <> 'month' or (${t.month} is not null and extract(day from ${t.month}) = 1)`),
    check('travel_report_export_kind_ck', sql`${t.exportKind} is null or ${t.exportKind} in ('datev','payroll')`),
    check('travel_report_country_ck', sql`${t.country} ~ '^[A-Z]{2}$'`),
    check('travel_report_center_ck', sql`not (${t.projectId} is not null and ${t.orgUnitId} is not null) and (${t.phaseId} is null or ${t.projectId} is not null)`),
  ],
);

/** 6.4 Position einer Reise; Betrag brutto (Erstattung), USt-Satz für den Nettoanteil der Kosten. */
export const travelItem = pgTable(
  'travel_item',
  {
    id: pk(),
    tenantId: tenantRef(),
    reportId: uuid('report_id').notNull(),
    sort: integer('sort').notNull().default(0),
    date: date('date').notNull(),
    kind: text('kind').notNull(),
    description: text('description').notNull().default(''),
    projectId: uuid('project_id'),
    phaseId: uuid('phase_id'),
    orgUnitId: uuid('org_unit_id'),
    vehicleId: uuid('vehicle_id'),
    kmStart: integer('km_start'),
    kmEnd: integer('km_end'),
    km: integer('km'),
    quantity: numeric('quantity', { precision: 12, scale: 3 }),
    unitPriceCents: bigint('unit_price_cents', { mode: 'number' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull().default(0),
    vatRatePct: numeric('vat_rate_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    /** Verpflegungspauschale: gestellte Mahlzeiten kürzen */
    breakfast: boolean('breakfast').notNull().default(false),
    lunch: boolean('lunch').notNull().default(false),
    dinner: boolean('dinner').notNull().default(false),
    /** Übernachtung als Pauschale statt Beleg */
    overnightFlat: boolean('overnight_flat').notNull().default(false),
    /** an den Auftraggeber weiterberechenbar (Übernahme in Nebenkosten, Stufe 5b) */
    billable: boolean('billable').notNull().default(false),
    /** 7.1 Übernahme in die Nebenkosten einer Rechnung (Entwurf oder freigegeben) – gegen Doppelabrechnung */
    invoiceId: uuid('invoice_id'),
    ...auditColumns(),
  },
  (t) => [
    unique('travel_item_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'travel_item_report_fk', columns: [t.tenantId, t.reportId], foreignColumns: [travelReport.tenantId, travelReport.id] }).onDelete('cascade'),
    foreignKey({ name: 'travel_item_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }),
    foreignKey({ name: 'travel_item_phase_fk', columns: [t.tenantId, t.phaseId], foreignColumns: [phase.tenantId, phase.id] }).onDelete('set null'),
    foreignKey({ name: 'travel_item_org_unit_fk', columns: [t.tenantId, t.orgUnitId], foreignColumns: [orgUnit.tenantId, orgUnit.id] }),
    foreignKey({ name: 'travel_item_invoice_fk', columns: [t.tenantId, t.invoiceId], foreignColumns: [invoice.tenantId, invoice.id] }).onDelete('set null'),
    foreignKey({ name: 'travel_item_vehicle_fk', columns: [t.tenantId, t.vehicleId], foreignColumns: [vehicle.tenantId, vehicle.id] }),
    index('travel_item_report_idx').on(t.tenantId, t.reportId),
    check('travel_item_kind_ck', sql`${t.kind} in ('km','ticket','hotel','per_diem','flat','quantity')`),
    check('travel_item_center_ck', sql`not (${t.projectId} is not null and ${t.orgUnitId} is not null) and (${t.phaseId} is null or ${t.projectId} is not null)`),
    check('travel_item_km_ck', sql`${t.kind} <> 'km' or (${t.vehicleId} is not null and ${t.km} is not null and ${t.km} >= 0)`),
    check('travel_item_amount_ck', sql`${t.amountCents} >= 0`),
    check('travel_item_vat_ck', sql`${t.vatRatePct} between 0 and 100`),
  ],
);
