/**
 * Phase 2: Organisation und Stammdaten (Kap. 1.1, 1.3, 2.1–2.4, Einrichtung minimal 11.2).
 * Alle Tabellen mandantenbezogen mit RLS (Migration 0003), außer den zentralen Vorlagen.
 * Überschneidungsfreiheit der Zeiträume sichern Exclusion-Constraints (btree_gist) in Migration 0003.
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
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, pk } from './common';
import { orgUnit, team } from './organization';
import { costTypeTemplate, tenant, userAccount } from './platform';

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

const periodCheck = (name: string, t: { validFrom: unknown; validTo: unknown }) =>
  check(name, sql`${t.validTo} is null or ${t.validTo} >= ${t.validFrom}`);

/* 1.1 Firmenstammdaten und Bank ----------------------------------------------------------------- */

export const tenantProfile = pgTable('tenant_profile', {
  tenantId: tenantRef().primaryKey(),
  street: text('street'),
  postalCode: text('postal_code'),
  city: text('city'),
  phone: text('phone'),
  email: text('email'),
  website: text('website'),
  taxNumber: text('tax_number'),
  vatId: text('vat_id'),
  ...auditColumns(),
});

export const bankAccount = pgTable(
  'bank_account',
  {
    id: pk(),
    tenantId: tenantRef(),
    name: text('name').notNull(),
    iban: text('iban').notNull(),
    bic: text('bic'),
    isDefault: boolean('is_default').notNull().default(false),
    ...auditColumns(),
  },
  (t) => [unique('bank_account_tenant_id_uq').on(t.tenantId, t.id), unique('bank_account_tenant_iban_uq').on(t.tenantId, t.iban)],
);

/** 2.1.2 Firmenstandard der Wochenarbeitszeit, versioniert „gültig ab“ (Basis für Voll-/Teilzeit und FTE). */
export const workTimeStandard = pgTable(
  'work_time_standard',
  {
    id: pk(),
    tenantId: tenantRef(),
    validFrom: date('valid_from').notNull(),
    weeklyMinutes: integer('weekly_minutes').notNull(),
    ...auditColumns(),
  },
  (t) => [
    unique('work_time_standard_from_uq').on(t.tenantId, t.validFrom),
    check('work_time_standard_minutes_ck', sql`${t.weeklyMinutes} between 60 and 4200`),
  ],
);

/* 2.1 Mitarbeiter ------------------------------------------------------------------------------- */

/** 2.1.1 Kategorie: operativ, Overhead oder frei definierbar mit Zählweise. */
export const employeeCategory = pgTable(
  'employee_category',
  {
    id: pk(),
    tenantId: tenantRef(),
    name: text('name').notNull(),
    countsAs: text('counts_as').notNull(),
    isFreelancer: boolean('is_freelancer').notNull().default(false),
    systemKey: text('system_key'),
    active: boolean('active').notNull().default(true),
    ...auditColumns(),
  },
  (t) => [
    unique('employee_category_tenant_id_uq').on(t.tenantId, t.id),
    unique('employee_category_name_uq').on(t.tenantId, t.name),
    unique('employee_category_system_uq').on(t.tenantId, t.systemKey),
    check('employee_category_counts_ck', sql`${t.countsAs} in ('operative','overhead','none')`),
  ],
);

/** 2.1.1 Qualifikationsgruppen (z. B. Planer, Zeichner) – für externe Stundensätze je Gruppe. */
export const qualificationGroup = pgTable(
  'qualification_group',
  {
    id: pk(),
    tenantId: tenantRef(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    ...auditColumns(),
  },
  (t) => [unique('qualification_group_tenant_id_uq').on(t.tenantId, t.id), unique('qualification_group_name_uq').on(t.tenantId, t.name)],
);

export const employee = pgTable(
  'employee',
  {
    id: pk(),
    tenantId: tenantRef(),
    /** 1.5.2: Verweis auf das Nutzerkonto; je Firma ein eigener Mitarbeiter-Datensatz, ein Login */
    userId: uuid('user_id').references(() => userAccount.id, { onDelete: 'set null' }),
    shortcode: text('shortcode').notNull(),
    personnelNo: text('personnel_no'),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    title: text('title'),
    businessEmail: text('business_email'),
    businessPhone: text('business_phone'),
    businessMobile: text('business_mobile'),
    privateStreet: text('private_street'),
    privatePostalCode: text('private_postal_code'),
    privateCity: text('private_city'),
    privatePhone: text('private_phone'),
    privateEmail: text('private_email'),
    /** verkleinert gespeichertes Foto als data:-URL (2.1) */
    photo: text('photo'),
    notes: text('notes'),
    ...auditColumns(),
  },
  (t) => [
    unique('employee_tenant_id_uq').on(t.tenantId, t.id),
    unique('employee_shortcode_uq').on(t.tenantId, t.shortcode),
    unique('employee_personnel_no_uq').on(t.tenantId, t.personnelNo),
    unique('employee_user_uq').on(t.tenantId, t.userId),
    check('employee_photo_size_ck', sql`${t.photo} is null or length(${t.photo}) <= 400000`),
  ],
);

const employeeFk = (name: string, t: { tenantId: unknown; employeeId: unknown }) =>
  foreignKey({
    name,
    columns: [t.tenantId as never, t.employeeId as never],
    foreignColumns: [employee.tenantId, employee.id],
  }).onDelete('cascade');

export const employeeQualification = pgTable(
  'employee_qualification',
  {
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    qualificationGroupId: uuid('qualification_group_id').notNull(),
  },
  (t) => [
    primaryKey({ name: 'employee_qualification_pk', columns: [t.tenantId, t.employeeId, t.qualificationGroupId] }),
    employeeFk('employee_qualification_employee_fk', t),
    foreignKey({
      name: 'employee_qualification_group_fk',
      columns: [t.tenantId, t.qualificationGroupId],
      foreignColumns: [qualificationGroup.tenantId, qualificationGroup.id],
    }).onDelete('cascade'),
  ],
);

/** 2.1.1 Team mit Gültig-ab-Datum; die Organisationseinheit ergibt sich aus dem Team (Entscheidung Phase 2). */
export const employeeTeamAssignment = pgTable(
  'employee_team_assignment',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    teamId: uuid('team_id').notNull(),
    validFrom: date('valid_from').notNull(),
    ...auditColumns(),
  },
  (t) => [
    unique('employee_team_assignment_from_uq').on(t.tenantId, t.employeeId, t.validFrom),
    employeeFk('employee_team_assignment_employee_fk', t),
    foreignKey({ name: 'employee_team_assignment_team_fk', columns: [t.tenantId, t.teamId], foreignColumns: [team.tenantId, team.id] }),
    index('employee_team_assignment_team_idx').on(t.tenantId, t.teamId),
  ],
);

/** 1.3 Teamleiter je Team, „gültig ab“; employee_id null = ab diesem Datum kein Teamleiter. */
export const teamLeaderAssignment = pgTable(
  'team_leader_assignment',
  {
    id: pk(),
    tenantId: tenantRef(),
    teamId: uuid('team_id').notNull(),
    employeeId: uuid('employee_id'),
    validFrom: date('valid_from').notNull(),
    ...auditColumns(),
  },
  (t) => [
    unique('team_leader_assignment_from_uq').on(t.tenantId, t.teamId, t.validFrom),
    foreignKey({ name: 'team_leader_assignment_team_fk', columns: [t.tenantId, t.teamId], foreignColumns: [team.tenantId, team.id] }).onDelete('cascade'),
    foreignKey({
      name: 'team_leader_assignment_employee_fk',
      columns: [t.tenantId, t.employeeId],
      foreignColumns: [employee.tenantId, employee.id],
    }),
  ],
);

/** 2.1.2 Beschäftigungszeitraum – die zentrale, versionierte Einheit. Kategorie hängt am Zeitraum (F7). */
export const employmentPeriod = pgTable(
  'employment_period',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
    categoryId: uuid('category_id').notNull(),
    minutesMon: integer('minutes_mon').notNull().default(0),
    minutesTue: integer('minutes_tue').notNull().default(0),
    minutesWed: integer('minutes_wed').notNull().default(0),
    minutesThu: integer('minutes_thu').notNull().default(0),
    minutesFri: integer('minutes_fri').notNull().default(0),
    minutesSat: integer('minutes_sat').notNull().default(0),
    minutesSun: integer('minutes_sun').notNull().default(0),
    vacationDaysPerYear: numeric('vacation_days_per_year', { precision: 5, scale: 2 }),
    vacationDaysFirstYear: numeric('vacation_days_first_year', { precision: 5, scale: 2 }),
    vacationDaysLastYear: numeric('vacation_days_last_year', { precision: 5, scale: 2 }),
    shortDayMode: text('short_day_mode').notNull().default('full_day'),
    overtimeModel: text('overtime_model').notNull().default('none'),
    overtimeInclusiveValue: numeric('overtime_inclusive_value', { precision: 7, scale: 2 }),
    overtimeCapMinutes: integer('overtime_cap_minutes'),
    breakModel: jsonb('break_model'),
    holidayCountry: text('holiday_country'),
    holidayRegion: text('holiday_region'),
    ...auditColumns(),
  },
  (t) => [
    unique('employment_period_tenant_id_uq').on(t.tenantId, t.id),
    employeeFk('employment_period_employee_fk', t),
    foreignKey({
      name: 'employment_period_category_fk',
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [employeeCategory.tenantId, employeeCategory.id],
    }),
    periodCheck('employment_period_range_ck', t),
    check('employment_period_short_day_ck', sql`${t.shortDayMode} in ('full_day','hours')`),
    check('employment_period_overtime_ck', sql`${t.overtimeModel} in ('none','fixed_inclusive','percent_inclusive')`),
    check(
      'employment_period_minutes_ck',
      sql`least(${t.minutesMon}, ${t.minutesTue}, ${t.minutesWed}, ${t.minutesThu}, ${t.minutesFri}, ${t.minutesSat}, ${t.minutesSun}) >= 0
          and greatest(${t.minutesMon}, ${t.minutesTue}, ${t.minutesWed}, ${t.minutesThu}, ${t.minutesFri}, ${t.minutesSat}, ${t.minutesSun}) <= 1440`,
    ),
  ],
);

/** 2.1.3 Gehalt und Soziallasten je Zeitraum (monatlich). Buchungen daraus entstehen mit Phase 4. */
export const salaryPeriod = pgTable(
  'salary_period',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
    grossMonthlyCents: bigint('gross_monthly_cents', { mode: 'number' }).notNull(),
    employerSocialMonthlyCents: bigint('employer_social_monthly_cents', { mode: 'number' }).notNull(),
    ...auditColumns(),
  },
  (t) => [
    employeeFk('salary_period_employee_fk', t),
    periodCheck('salary_period_range_ck', t),
    check('salary_period_amounts_ck', sql`${t.grossMonthlyCents} >= 0 and ${t.employerSocialMonthlyCents} >= 0`),
  ],
);

/** 2.1.1 Freie Mitarbeiter: vereinbarter Stundensatz je Zeitraum, Zuschlag Sach-/Overhead-Anteil abschaltbar. */
export const freelancerRatePeriod = pgTable(
  'freelancer_rate_period',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
    agreedRateCents: bigint('agreed_rate_cents', { mode: 'number' }).notNull(),
    addOverheadShare: boolean('add_overhead_share').notNull().default(true),
    ...auditColumns(),
  },
  (t) => [
    employeeFk('freelancer_rate_period_employee_fk', t),
    periodCheck('freelancer_rate_period_range_ck', t),
    check('freelancer_rate_period_amount_ck', sql`${t.agreedRateCents} > 0`),
  ],
);

/** 2.1.4 Manuell hinterlegte interne Sätze (Projektstundensatz, Mitarbeiterkostensatz), optional je OE. */
export const hourlyRate = pgTable(
  'hourly_rate',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    kind: text('kind').notNull(),
    orgUnitId: uuid('org_unit_id'),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
    rateCents: bigint('rate_cents', { mode: 'number' }).notNull(),
    ...auditColumns(),
  },
  (t) => [
    employeeFk('hourly_rate_employee_fk', t),
    foreignKey({ name: 'hourly_rate_org_unit_fk', columns: [t.tenantId, t.orgUnitId], foreignColumns: [orgUnit.tenantId, orgUnit.id] }),
    periodCheck('hourly_rate_range_ck', t),
    check('hourly_rate_kind_ck', sql`${t.kind} in ('project','employee_cost')`),
    check('hourly_rate_amount_ck', sql`${t.rateCents} > 0`),
  ],
);

/**
 * 2.1.4 Externer Stundensatz. Reihenfolge Phase → Projekt je Mitarbeiter → Projekt je Qualifikationsgruppe →
 * Mitarbeiterstamm. Phase 2 nutzt scope 'employee'; Projekt-/Phasen-Bezüge (FKs) folgen mit Phase 3.
 */
export const externalRate = pgTable(
  'external_rate',
  {
    id: pk(),
    tenantId: tenantRef(),
    scope: text('scope').notNull(),
    employeeId: uuid('employee_id'),
    qualificationGroupId: uuid('qualification_group_id'),
    projectId: uuid('project_id'),
    phaseId: uuid('phase_id'),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
    rateCents: bigint('rate_cents', { mode: 'number' }).notNull(),
    ...auditColumns(),
  },
  (t) => [
    foreignKey({ name: 'external_rate_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }).onDelete('cascade'),
    foreignKey({
      name: 'external_rate_qualification_fk',
      columns: [t.tenantId, t.qualificationGroupId],
      foreignColumns: [qualificationGroup.tenantId, qualificationGroup.id],
    }),
    periodCheck('external_rate_range_ck', t),
    check('external_rate_scope_ck', sql`${t.scope} in ('employee','project_employee','project_qualification','phase')`),
    check('external_rate_employee_scope_ck', sql`${t.scope} <> 'employee' or (${t.employeeId} is not null and ${t.projectId} is null and ${t.phaseId} is null)`),
    check('external_rate_amount_ck', sql`${t.rateCents} > 0`),
  ],
);

/* 2.2 Kostenrahmen ------------------------------------------------------------------------------ */

/** Kostenarten je Mandant: Kopie der PeP-7-Vorlage (template_number) plus eigene Unterkonten (parent_id). */
export const costType = pgTable(
  'cost_type',
  {
    id: pk(),
    tenantId: tenantRef(),
    templateNumber: integer('template_number').references(() => costTypeTemplate.number),
    parentId: uuid('parent_id'),
    number: integer('number').notNull(),
    name: text('name').notNull(),
    kpiType: text('kpi_type').notNull(),
    isImputed: boolean('is_imputed').notNull().default(false),
    isPassThrough: boolean('is_pass_through').notNull().default(false),
    excludedFromRate: boolean('excluded_from_rate').notNull().default(false),
    active: boolean('active').notNull().default(true),
    ...auditColumns(),
  },
  (t) => [
    unique('cost_type_tenant_id_uq').on(t.tenantId, t.id),
    unique('cost_type_number_uq').on(t.tenantId, t.number),
    unique('cost_type_template_uq').on(t.tenantId, t.templateNumber),
    foreignKey({ name: 'cost_type_parent_fk', columns: [t.tenantId, t.parentId], foreignColumns: [t.tenantId, t.id] }),
    check('cost_type_origin_ck', sql`${t.templateNumber} is not null or ${t.parentId} is not null`),
    check('cost_type_number_ck', sql`${t.number} between 1 and 99999`),
  ],
);

/* 2.3 Adressen ---------------------------------------------------------------------------------- */

/** Global: kennzeichnet „derselbe Auftraggeber“ über Mandanten hinweg (1.5.3) – keine Firmendaten. */
export const clientIdentity = pgTable('client_identity', {
  id: pk(),
});

export const address = pgTable(
  'address',
  {
    id: pk(),
    tenantId: tenantRef(),
    kind: text('kind').notNull().default('company'),
    name: text('name').notNull(),
    name2: text('name2'),
    street: text('street'),
    postalCode: text('postal_code'),
    city: text('city'),
    country: text('country').notNull().default('DE'),
    email: text('email'),
    phone: text('phone'),
    website: text('website'),
    vatId: text('vat_id'),
    /** Rollen der Adresse: client (Auftraggeber), participant (Projektbeteiligter), subcontractor (Nachunternehmer) */
    roles: text('roles').array().notNull().default(sql`'{}'::text[]`),
    /** Zahlungsziel in Tagen – Basis der geplanten Zahlungseingänge (9.4) */
    paymentTermDays: integer('payment_term_days'),
    clientType: text('client_type'),
    eInvoiceFormat: text('e_invoice_format'),
    /** Anredeformel für Angebote und Rechnungen (4.1) */
    salutation: text('salutation'),
    clientIdentityId: uuid('client_identity_id').references(() => clientIdentity.id),
    notes: text('notes'),
    active: boolean('active').notNull().default(true),
    ...auditColumns(),
  },
  (t) => [
    unique('address_tenant_id_uq').on(t.tenantId, t.id),
    index('address_name_idx').on(t.tenantId, t.name),
    check('address_kind_ck', sql`${t.kind} in ('company','person')`),
    check('address_roles_ck', sql`${t.roles} <@ array['client','participant','subcontractor']::text[]`),
    check('address_client_type_ck', sql`${t.clientType} is null or ${t.clientType} in ('private','commercial','public')`),
    check('address_e_invoice_ck', sql`${t.eInvoiceFormat} is null or ${t.eInvoiceFormat} in ('pdf','xrechnung','zugferd')`),
    check('address_payment_term_ck', sql`${t.paymentTermDays} is null or ${t.paymentTermDays} between 0 and 365`),
  ],
);

export const addressContact = pgTable(
  'address_contact',
  {
    id: pk(),
    tenantId: tenantRef(),
    addressId: uuid('address_id').notNull(),
    salutation: text('salutation'),
    firstName: text('first_name'),
    lastName: text('last_name').notNull(),
    function: text('function'),
    email: text('email'),
    phone: text('phone'),
    mobile: text('mobile'),
    isPrimary: boolean('is_primary').notNull().default(false),
    ...auditColumns(),
  },
  (t) => [
    unique('address_contact_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'address_contact_address_fk', columns: [t.tenantId, t.addressId], foreignColumns: [address.tenantId, address.id] }).onDelete('cascade'),
  ],
);

/** 2.3 Gespeicherte Filter der Adressliste, persönlich je Nutzer (Stufe 4a); `definition` = Suchtext, Rollen, Gruppierung … */
export const savedFilter = pgTable(
  'saved_filter',
  {
    id: pk(),
    tenantId: tenantRef(),
    userId: uuid('user_id')
      .notNull()
      .references(() => userAccount.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(),
    name: text('name').notNull(),
    definition: jsonb('definition').notNull(),
    ...auditColumns(),
  },
  (t) => [
    unique('saved_filter_tenant_id_uq').on(t.tenantId, t.id),
    unique('saved_filter_name_uq').on(t.tenantId, t.userId, t.scope, t.name),
    check('saved_filter_scope_ck', sql`${t.scope} in ('address')`),
    check('saved_filter_name_ck', sql`length(trim(${t.name})) > 0`),
  ],
);

/** 2.3 Dublettenbereinigung: als „keine Dublette“ markierte Adresspaare (address_a < address_b). */
export const addressDuplicateIgnore = pgTable(
  'address_duplicate_ignore',
  {
    id: pk(),
    tenantId: tenantRef(),
    addressA: uuid('address_a').notNull(),
    addressB: uuid('address_b').notNull(),
    ...auditColumns(),
  },
  (t) => [
    unique('address_duplicate_ignore_tenant_id_uq').on(t.tenantId, t.id),
    unique('address_duplicate_ignore_pair_uq').on(t.tenantId, t.addressA, t.addressB),
    foreignKey({ name: 'address_duplicate_ignore_a_fk', columns: [t.tenantId, t.addressA], foreignColumns: [address.tenantId, address.id] }).onDelete('cascade'),
    foreignKey({ name: 'address_duplicate_ignore_b_fk', columns: [t.tenantId, t.addressB], foreignColumns: [address.tenantId, address.id] }).onDelete('cascade'),
    check('address_duplicate_ignore_order_ck', sql`${t.addressA} < ${t.addressB}`),
  ],
);

/* 2.4 Vorlagen und Kataloge --------------------------------------------------------------------- */

/** Zentrale Messgrößen (2.4), für alle Mandanten. */
export const measureTypeTemplate = pgTable('measure_type_template', {
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  unit: text('unit').notNull(),
  sort: integer('sort').notNull().default(0),
});

/**
 * Tätigkeiten (2.4), vererbt global (org_unit_id und project_id null) → OE → Projekt.
 * hides_activity_id: diese Zeile blendet eine geerbte Tätigkeit aus.
 */
export const activity = pgTable(
  'activity',
  {
    id: pk(),
    tenantId: tenantRef(),
    orgUnitId: uuid('org_unit_id'),
    /** FK auf project folgt mit Phase 3 */
    projectId: uuid('project_id'),
    name: text('name').notNull().default(''),
    hidesActivityId: uuid('hides_activity_id'),
    active: boolean('active').notNull().default(true),
    ...auditColumns(),
  },
  (t) => [
    unique('activity_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'activity_org_unit_fk', columns: [t.tenantId, t.orgUnitId], foreignColumns: [orgUnit.tenantId, orgUnit.id] }).onDelete('cascade'),
    foreignKey({ name: 'activity_hides_fk', columns: [t.tenantId, t.hidesActivityId], foreignColumns: [t.tenantId, t.id] }).onDelete('cascade'),
    check('activity_scope_ck', sql`not (${t.orgUnitId} is not null and ${t.projectId} is not null)`),
    check('activity_name_ck', sql`${t.hidesActivityId} is not null or length(trim(${t.name})) > 0`),
    check('activity_hide_not_global_ck', sql`${t.hidesActivityId} is null or ${t.orgUnitId} is not null or ${t.projectId} is not null`),
  ],
);

/** 2.4 Marker: frei definierbare Kennzeichen für Projekte und Phasen. */
export const marker = pgTable(
  'marker',
  {
    id: pk(),
    tenantId: tenantRef(),
    name: text('name').notNull(),
    color: text('color').notNull().default('#0f766e'),
    ...auditColumns(),
  },
  (t) => [
    unique('marker_tenant_id_uq').on(t.tenantId, t.id),
    unique('marker_name_uq').on(t.tenantId, t.name),
    check('marker_color_ck', sql`${t.color} ~ '^#[0-9a-fA-F]{6}$'`),
  ],
);
