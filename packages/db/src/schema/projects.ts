/**
 * Phase 3: Projekte (4.1), Statushistorie und Auftragseingang (4.3), Phasen (5.1), Budgetierung (5.2),
 * Fortschritt (5.5), persönlicher Projektfilter (11.1), Phasenvorlagen (5.1.1).
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, pk } from './common';
import { address, addressContact, employee, marker, measureTypeTemplate } from './masterdata';
import { tenant, userAccount } from './platform';

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

export const project = pgTable(
  'project',
  {
    id: pk(),
    tenantId: tenantRef(),
    number: text('number').notNull(),
    name: text('name').notNull(),
    /** Bauvorhaben */
    constructionProject: text('construction_project'),
    startDate: date('start_date'),
    endDate: date('end_date'),
    contractType: text('contract_type'),
    /** 4.1 Projektordner als Link (Anlage im Cloud-Speicher folgt mit den Schnittstellen) */
    folderUrl: text('folder_url'),
    siteStreet: text('site_street'),
    sitePostalCode: text('site_postal_code'),
    siteCity: text('site_city'),
    siteCountry: text('site_country'),
    clientAddressId: uuid('client_address_id'),
    clientContactId: uuid('client_contact_id'),
    /** abweichende Anredeformel für Angebote und Rechnungen; sonst die des Auftraggebers */
    salutationOverride: text('salutation_override'),
    photo: text('photo'),
    /** 4.1 Gemeinkostenprojekt: Stunden nur zum Mitarbeiterkostensatz (8.2) */
    isOverheadProject: boolean('is_overhead_project').notNull().default(false),
    status: text('status').notNull().default('offer_preparation'),
    priority: text('priority').notNull().default('normal'),
    progressMode: text('progress_mode').notNull().default('phase_fee_weighted'),
    /** 6.1 Regeln der Zeiterfassung je Projekt */
    timeBookingRule: text('time_booking_rule').notNull().default('project_and_phase'),
    remarkRequired: boolean('remark_required').notNull().default(false),
    /** 5.2 Gewinnmarge in % (Vorgabe aus Team bzw. Mandant; änderbar mit „Zielmarge festlegen“) */
    profitMarginPct: numeric('profit_margin_pct', { precision: 5, scale: 2 }).notNull(),
    /** 7.1/9.4 Umsatzsteuersatz des Projekts für Rechnungen und Forecast (Entscheidung Phase 7: Standard 19 %) */
    vatRatePct: numeric('vat_rate_pct', { precision: 5, scale: 2 }).notNull().default('19'),
    /** 7.1 USt nach Leistungszeitraum: Regelsatz / ermäßigt (zentrale Tabelle `vat_rate`), 0 % oder fester Satz (vat_rate_pct) */
    /** 7.1 Land der USt-Sätze; null = Sitzland des Mandanten (Entscheidung Stufe 4b) */
    vatCountry: text('vat_country'),
    vatMode: text('vat_mode').notNull().default('standard'),
    /** 6.1 Sonderprojekte: general_time (Gemeinzeit), overtime_compensation, child_sick */
    systemKind: text('system_kind'),
    notes: text('notes'),
    ...auditColumns(),
  },
  (t) => [
    unique('project_tenant_id_uq').on(t.tenantId, t.id),
    unique('project_number_uq').on(t.tenantId, t.number),
    foreignKey({ name: 'project_client_fk', columns: [t.tenantId, t.clientAddressId], foreignColumns: [address.tenantId, address.id] }),
    foreignKey({ name: 'project_contact_fk', columns: [t.tenantId, t.clientContactId], foreignColumns: [addressContact.tenantId, addressContact.id] }).onDelete('set null'),
    check(
      'project_status_ck',
      sql`${t.status} in ('offer_preparation','offer_submitted','rejected','commissioned','in_progress','paused','warranty','completed','other')`,
    ),
    check('project_priority_ck', sql`${t.priority} in ('low','normal','high')`),
    check('project_progress_mode_ck', sql`${t.progressMode} in ('phase_fee_weighted','phase_custom_weighted','total')`),
    check('project_booking_rule_ck', sql`${t.timeBookingRule} in ('project_and_phase','phase_required','locked')`),
    check('project_margin_ck', sql`${t.profitMarginPct} between 0 and 100`),
    check('project_vat_ck', sql`${t.vatRatePct} between 0 and 100`),
    check('project_vat_mode_ck', sql`${t.vatMode} in ('standard','reduced','reduced2','zero','manual')`),
    check('project_vat_country_ck', sql`${t.vatCountry} is null or ${t.vatCountry} ~ '^[A-Z]{2}$'`),
    check('project_dates_ck', sql`${t.endDate} is null or ${t.startDate} is null or ${t.endDate} >= ${t.startDate}`),
    check('project_photo_size_ck', sql`${t.photo} is null or length(${t.photo}) <= 400000`),
    check('project_system_kind_ck', sql`${t.systemKind} is null or ${t.systemKind} in ('general_time','overtime_compensation','child_sick')`),
    uniqueIndex('project_system_kind_uq').on(t.tenantId, t.systemKind).where(sql`${t.systemKind} is not null`),
  ],
);

const projectFk = (name: string, t: { tenantId: unknown; projectId: unknown }) =>
  foreignKey({ name, columns: [t.tenantId as never, t.projectId as never], foreignColumns: [project.tenantId, project.id] }).onDelete('cascade');

/** 4.1 Projektleiter „gültig ab“; bestimmt Team und OE des Projekts zum Datum. */
export const projectManagerAssignment = pgTable(
  'project_manager_assignment',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    employeeId: uuid('employee_id').notNull(),
    validFrom: date('valid_from').notNull(),
    ...auditColumns(),
  },
  (t) => [
    unique('project_manager_from_uq').on(t.tenantId, t.projectId, t.validFrom),
    projectFk('project_manager_project_fk', t),
    foreignKey({ name: 'project_manager_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }),
    index('project_manager_employee_idx').on(t.tenantId, t.employeeId),
  ],
);

/** 4.3 Statushistorie mit Datum jedes Wechsels; Absagegrund bei „abgelehnt“ (4.2.3). */
export const projectStatusHistory = pgTable(
  'project_status_history',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    status: text('status').notNull(),
    effectiveDate: date('effective_date').notNull(),
    rejectionReason: text('rejection_reason'),
    comment: text('comment'),
    ...auditColumns(),
  },
  (t) => [
    projectFk('project_status_history_project_fk', t),
    index('project_status_history_idx').on(t.tenantId, t.projectId, t.effectiveDate),
    check('project_status_history_reason_ck', sql`${t.rejectionReason} is null or ${t.rejectionReason} in ('price','deadline','capacity','competitor','other')`),
  ],
);

/** 4.3/3.3/8.4 Auftragseingang: festgeschrieben bei Beauftragung bzw. zum Annahmedatum eines Nachtrags. */
export const orderIntake = pgTable(
  'order_intake',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    date: date('date').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    kind: text('kind').notNull(),
    description: text('description'),
    /** 4.3 Nachtrag (Ansatz der Art „Nachtrag“) bei kind = addendum; FK in Migration 0021 */
    addendumId: uuid('addendum_id'),
    ...auditColumns(),
  },
  (t) => [
    unique('order_intake_tenant_id_uq').on(t.tenantId, t.id),
    projectFk('order_intake_project_fk', t),
    check('order_intake_kind_ck', sql`${t.kind} in ('commission','addendum')`),
    index('order_intake_date_idx').on(t.tenantId, t.date),
  ],
);

/** 5.1.1 Projektphasen, beliebig tief. Honorar und Planstunden nur an Blättern; Eltern = Summe. */
export const phase = pgTable(
  'phase',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    parentId: uuid('parent_id'),
    sort: integer('sort').notNull().default(0),
    code: text('code'),
    name: text('name').notNull(),
    /** Spalte „Aktiv“: gesperrt / nur Zeiterfassung / nur Kosten und Leistungen / alles */
    activeMode: text('active_mode').notNull().default('all'),
    /** Schalter PL: Phase erscheint in Budgetierung und Ressourcenplanung */
    inPlanning: boolean('in_planning').notNull().default(true),
    feeSource: text('fee_source').notNull().default('manual'),
    agreedFeeCents: bigint('agreed_fee_cents', { mode: 'number' }).notNull().default(0),
    progressWeight: numeric('progress_weight', { precision: 9, scale: 4 }),
    subcontractorCents: bigint('subcontractor_cents', { mode: 'number' }).notNull().default(0),
    otherExternalCents: bigint('other_external_cents', { mode: 'number' }).notNull().default(0),
    marginCents: bigint('margin_cents', { mode: 'number' }),
    budgetRateCents: bigint('budget_rate_cents', { mode: 'number' }),
    budgetRateDate: date('budget_rate_date'),
    budgetTeamLeaderId: uuid('budget_team_leader_id'),
    planMinutes: integer('plan_minutes').notNull().default(0),
    /** 5.1.2 automatische Honorarzuordnung: Schlüssel der Honorarposition (Ansatz:Position) */
    feeKey: text('fee_key'),
    /** 4.3 Phase eines Nachtrags (Ansatz der Art „Nachtrag“); null = Hauptvertrag. FK in Migration 0021 (Zyklus fees ↔ projects) */
    addendumId: uuid('addendum_id'),
    ...auditColumns(),
  },
  (t) => [
    unique('phase_tenant_id_uq').on(t.tenantId, t.id),
    projectFk('phase_project_fk', t),
    foreignKey({ name: 'phase_parent_fk', columns: [t.tenantId, t.parentId], foreignColumns: [t.tenantId, t.id] }).onDelete('cascade'),
    foreignKey({ name: 'phase_budget_leader_fk', columns: [t.tenantId, t.budgetTeamLeaderId], foreignColumns: [employee.tenantId, employee.id] }),
    index('phase_project_idx').on(t.tenantId, t.projectId),
    uniqueIndex('phase_fee_key_uq').on(t.tenantId, t.projectId, t.feeKey).where(sql`${t.feeKey} is not null`),
    check('phase_active_mode_ck', sql`${t.activeMode} in ('locked','time_only','costs_revenue_only','all')`),
    check('phase_fee_source_ck', sql`${t.feeSource} in ('manual','fee_calc')`),
    check('phase_amounts_ck', sql`${t.subcontractorCents} >= 0 and ${t.otherExternalCents} >= 0 and ${t.planMinutes} >= 0`),
    check('phase_not_own_parent_ck', sql`${t.parentId} is distinct from ${t.id}`),
  ],
);

/** Nachtrag: Verteilung des Betrags auf Phasen (4.3, Entscheidung Phase 3). */
export const orderIntakeLine = pgTable(
  'order_intake_line',
  {
    tenantId: tenantRef(),
    orderIntakeId: uuid('order_intake_id').notNull(),
    phaseId: uuid('phase_id').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'order_intake_line_pk', columns: [t.tenantId, t.orderIntakeId, t.phaseId] }),
    foreignKey({ name: 'order_intake_line_intake_fk', columns: [t.tenantId, t.orderIntakeId], foreignColumns: [orderIntake.tenantId, orderIntake.id] }).onDelete('cascade'),
    foreignKey({ name: 'order_intake_line_phase_fk', columns: [t.tenantId, t.phaseId], foreignColumns: [phase.tenantId, phase.id] }),
  ],
);

export const projectMarker = pgTable(
  'project_marker',
  {
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    markerId: uuid('marker_id').notNull(),
  },
  (t) => [
    primaryKey({ name: 'project_marker_pk', columns: [t.tenantId, t.projectId, t.markerId] }),
    projectFk('project_marker_project_fk', t),
    foreignKey({ name: 'project_marker_marker_fk', columns: [t.tenantId, t.markerId], foreignColumns: [marker.tenantId, marker.id] }).onDelete('cascade'),
  ],
);

export const phaseMarker = pgTable(
  'phase_marker',
  {
    tenantId: tenantRef(),
    phaseId: uuid('phase_id').notNull(),
    markerId: uuid('marker_id').notNull(),
  },
  (t) => [
    primaryKey({ name: 'phase_marker_pk', columns: [t.tenantId, t.phaseId, t.markerId] }),
    foreignKey({ name: 'phase_marker_phase_fk', columns: [t.tenantId, t.phaseId], foreignColumns: [phase.tenantId, phase.id] }).onDelete('cascade'),
    foreignKey({ name: 'phase_marker_marker_fk', columns: [t.tenantId, t.markerId], foreignColumns: [marker.tenantId, marker.id] }).onDelete('cascade'),
  ],
);

/** 4.1 Messgrößen (m² BGF, m³ BRI …) */
export const projectMeasure = pgTable(
  'project_measure',
  {
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    measureKey: text('measure_key')
      .notNull()
      .references(() => measureTypeTemplate.key),
    value: numeric('value', { precision: 14, scale: 2 }).notNull(),
  },
  (t) => [primaryKey({ name: 'project_measure_pk', columns: [t.tenantId, t.projectId, t.measureKey] }), projectFk('project_measure_project_fk', t)],
);

/** 5.5 Fortschritt als Historie: je Phase oder als Gesamtwert (phase_id null). */
export const progressEntry = pgTable(
  'progress_entry',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    phaseId: uuid('phase_id'),
    date: date('date').notNull(),
    progressPct: numeric('progress_pct', { precision: 7, scale: 4 }).notNull(),
    /** 5.5 Fortschritt je Teilleistung (Kürzel → % erledigt); Phasenfortschritt = gewichtet nach Teilleistungsbewertung */
    items: jsonb('items'),
    ...auditColumns(),
  },
  (t) => [
    projectFk('progress_entry_project_fk', t),
    foreignKey({ name: 'progress_entry_phase_fk', columns: [t.tenantId, t.phaseId], foreignColumns: [phase.tenantId, phase.id] }).onDelete('cascade'),
    index('progress_entry_idx').on(t.tenantId, t.projectId, t.date),
    check('progress_entry_pct_ck', sql`${t.progressPct} between 0 and 100`),
  ],
);

/** 11.1 Persönlicher Projektfilter je Nutzer und Firma */
export const personalProjectFilter = pgTable(
  'personal_project_filter',
  {
    tenantId: tenantRef(),
    userId: uuid('user_id')
      .notNull()
      .references(() => userAccount.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').notNull(),
  },
  (t) => [primaryKey({ name: 'personal_project_filter_pk', columns: [t.tenantId, t.userId, t.projectId] }), projectFk('personal_project_filter_project_fk', t)],
);

/** 2.3 Rollen einer Adresse je Projekt (Spec-Update 25.11.2026, Stufe 4a): Rechnungsempfänger (höchstens einer, auch
 * Schuldner der Rechnungen), Bauleiter, Entwurfsverfasser u. a. Der Auftraggeber bleibt `project.client_address_id`. */
export const projectAddressRole = pgTable(
  'project_address_role',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    role: text('role').notNull(),
    addressId: uuid('address_id').notNull(),
    contactId: uuid('contact_id'),
    /** Bezeichnung bei Rolle „sonstige“, sonst optionaler Zusatz */
    label: text('label'),
    note: text('note'),
    ...auditColumns(),
  },
  (t) => [
    unique('project_address_role_tenant_id_uq').on(t.tenantId, t.id),
    projectFk('project_address_role_project_fk', t),
    foreignKey({ name: 'project_address_role_address_fk', columns: [t.tenantId, t.addressId], foreignColumns: [address.tenantId, address.id] }),
    foreignKey({ name: 'project_address_role_contact_fk', columns: [t.tenantId, t.contactId], foreignColumns: [addressContact.tenantId, addressContact.id] }).onDelete('set null'),
    check('project_address_role_role_ck', sql`${t.role} in ('invoice_recipient','site_manager','design_author','project_management','specialist_planner','other')`),
    uniqueIndex('project_address_role_recipient_uq').on(t.tenantId, t.projectId).where(sql`${t.role} = 'invoice_recipient'`),
    unique('project_address_role_uq').on(t.tenantId, t.projectId, t.role, t.addressId),
  ],
);

/** 5.1.1 Vorlagen für Phasenstrukturen (z. B. Leistungsphasen, interne Projekte) */
export const phaseTemplate = pgTable(
  'phase_template',
  {
    id: pk(),
    tenantId: tenantRef(),
    name: text('name').notNull(),
    ...auditColumns(),
  },
  (t) => [unique('phase_template_tenant_id_uq').on(t.tenantId, t.id), unique('phase_template_name_uq').on(t.tenantId, t.name)],
);

export const phaseTemplateItem = pgTable(
  'phase_template_item',
  {
    id: pk(),
    tenantId: tenantRef(),
    templateId: uuid('template_id').notNull(),
    parentItemId: uuid('parent_item_id'),
    sort: integer('sort').notNull().default(0),
    code: text('code'),
    name: text('name').notNull(),
    /** Anteil am Honorar in % als Vorschlag (z. B. HOAI-Leistungsphasen) */
    feeSharePct: numeric('fee_share_pct', { precision: 7, scale: 4 }),
  },
  (t) => [
    unique('phase_template_item_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'phase_template_item_template_fk', columns: [t.tenantId, t.templateId], foreignColumns: [phaseTemplate.tenantId, phaseTemplate.id] }).onDelete('cascade'),
    foreignKey({ name: 'phase_template_item_parent_fk', columns: [t.tenantId, t.parentItemId], foreignColumns: [t.tenantId, t.id] }).onDelete('cascade'),
  ],
);

/**
 * 9.3 Aktive Warnungen: erkannte Ereignisse je Projekt/Phase mit Erkennungsdatum und Reaktion.
 * Offen = resolved_on null; der Teamleiter wird zusätzlich Empfänger, wenn eine Woche lang keine Reaktion kam.
 */
export const projectWarning = pgTable(
  'project_warning',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    phaseId: uuid('phase_id'),
    kind: text('kind').notNull(),
    detectedOn: date('detected_on').notNull(),
    resolvedOn: date('resolved_on'),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    acknowledgedBy: uuid('acknowledged_by').references(() => userAccount.id, { onDelete: 'set null' }),
    detail: text('detail'),
    ...auditColumns(),
  },
  (t) => [
    unique('project_warning_tenant_id_uq').on(t.tenantId, t.id),
    projectFk('project_warning_project_fk', t),
    foreignKey({ name: 'project_warning_phase_fk', columns: [t.tenantId, t.phaseId], foreignColumns: [phase.tenantId, phase.id] }).onDelete('cascade'),
    index('project_warning_open_idx').on(t.tenantId, t.resolvedOn),
    check('project_warning_kind_ck', sql`${t.kind} in ('hours_reserve_negative','budget_consumed','hours_without_budget','progress_stale','forecast_missing','billable_not_invoiced','invoice_overdue','performance_missing')`),
  ],
);
