/**
 * Kap. 1 Organisation und Zugriff – mandantenbezogene Tabellen (alle mit tenant_id + RLS).
 * Fremdschlüssel innerhalb eines Mandanten sind zusammengesetzt (tenant_id, id), siehe docs/datamodel.md §0.1.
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
import { permission, tenant, tenantMembership } from './platform';

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

/** 1.2 Organisationseinheit; Wurzel (parent_id null) = Firma selbst, genau eine je Mandant. */
export const orgUnit = pgTable(
  'org_unit',
  {
    id: pk(),
    tenantId: tenantRef(),
    parentId: uuid('parent_id'),
    name: text('name').notNull(),
    /** Kürzel, z. B. für Rechnungsnummern ({OE}, 7.1) */
    shortCode: text('short_code'),
    street: text('street'),
    postalCode: text('postal_code'),
    city: text('city'),
    country: text('country'),
    isProfitCenter: boolean('is_profit_center').notNull().default(false),
    /** bestimmt die Feiertage der Mitarbeiter (1.2, 2.4); null = Mandant */
    holidayCountry: text('holiday_country'),
    holidayRegion: text('holiday_region'),
    notes: text('notes'),
    ...auditColumns(),
  },
  (t) => [
    unique('org_unit_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'org_unit_parent_fk', columns: [t.tenantId, t.parentId], foreignColumns: [t.tenantId, t.id] }),
    uniqueIndex('org_unit_one_root_uq').on(t.tenantId).where(sql`${t.parentId} is null`),
    check('org_unit_not_own_parent_ck', sql`${t.parentId} is distinct from ${t.id}`),
  ],
);

/** 1.3 Team – gehört zu genau einer Organisationseinheit. Overhead-Team trägt keine Ziele. */
export const team = pgTable(
  'team',
  {
    id: pk(),
    tenantId: tenantRef(),
    orgUnitId: uuid('org_unit_id').notNull(),
    name: text('name').notNull(),
    isOverhead: boolean('is_overhead').notNull().default(false),
    active: boolean('active').notNull().default(true),
    /** 5.2 Zielmarge des Teams in % (null = Vorgabe des Mandanten) */
    marginPct: numeric('margin_pct', { precision: 5, scale: 2 }),
    ...auditColumns(),
  },
  (t) => [
    unique('team_tenant_id_uq').on(t.tenantId, t.id),
    unique('team_tenant_name_uq').on(t.tenantId, t.name),
    foreignKey({ name: 'team_org_unit_fk', columns: [t.tenantId, t.orgUnitId], foreignColumns: [orgUnit.tenantId, orgUnit.id] }),
    index('team_org_unit_idx').on(t.tenantId, t.orgUnitId),
  ],
);

/** 1.4 Rolle = Bündel von Einzelrechten. system_key für vorbelegte Rollen. */
export const role = pgTable(
  'role',
  {
    id: pk(),
    tenantId: tenantRef(),
    name: text('name').notNull(),
    systemKey: text('system_key'),
    defaultScopeType: text('default_scope_type').notNull(),
    ...auditColumns(),
  },
  (t) => [
    unique('role_tenant_id_uq').on(t.tenantId, t.id),
    unique('role_tenant_name_uq').on(t.tenantId, t.name),
    unique('role_tenant_system_key_uq').on(t.tenantId, t.systemKey),
    check('role_scope_ck', sql`${t.defaultScopeType} in ('tenant','org_unit','team','project','self')`),
  ],
);

export const rolePermission = pgTable(
  'role_permission',
  {
    tenantId: tenantRef(),
    roleId: uuid('role_id').notNull(),
    permissionCode: text('permission_code')
      .notNull()
      .references(() => permission.code),
  },
  (t) => [
    primaryKey({ name: 'role_permission_pk', columns: [t.tenantId, t.roleId, t.permissionCode] }),
    foreignKey({ name: 'role_permission_role_fk', columns: [t.tenantId, t.roleId], foreignColumns: [role.tenantId, role.id] }).onDelete('cascade'),
  ],
);

/** 1.4 Zuweisung einer Rolle an eine Mitgliedschaft mit Geltungsbereich. */
export const roleAssignment = pgTable(
  'role_assignment',
  {
    id: pk(),
    tenantId: tenantRef(),
    membershipId: uuid('membership_id').notNull(),
    roleId: uuid('role_id').notNull(),
    scopeType: text('scope_type').notNull(),
    /** org_unit/team/project-ID; null bei tenant und self. Projekt-FK folgt mit Phase 3. */
    scopeId: uuid('scope_id'),
    validFrom: date('valid_from').notNull(),
    validTo: date('valid_to'),
    ...auditColumns(),
  },
  (t) => [
    unique('role_assignment_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({
      name: 'role_assignment_membership_fk',
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [tenantMembership.tenantId, tenantMembership.id],
    }).onDelete('cascade'),
    foreignKey({ name: 'role_assignment_role_fk', columns: [t.tenantId, t.roleId], foreignColumns: [role.tenantId, role.id] }),
    check('role_assignment_scope_type_ck', sql`${t.scopeType} in ('tenant','org_unit','team','project','self')`),
    check(
      'role_assignment_scope_id_ck',
      sql`(${t.scopeType} in ('tenant','self')) = (${t.scopeId} is null)`,
    ),
    check('role_assignment_period_ck', sql`${t.validTo} is null or ${t.validTo} >= ${t.validFrom}`),
    index('role_assignment_membership_idx').on(t.tenantId, t.membershipId),
  ],
);

/** 0.5 Änderungsverfolgung (1.4, 6.1, 7.5). Für pulse_app nur INSERT/SELECT. */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    tenantId: tenantRef(),
    tableName: text('table_name').notNull(),
    rowId: text('row_id').notNull(),
    action: text('action').notNull(),
    oldData: jsonb('old_data'),
    newData: jsonb('new_data'),
    changedBy: uuid('changed_by'),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
    reason: text('reason'),
  },
  (t) => [index('audit_log_row_idx').on(t.tenantId, t.tableName, t.rowId)],
);

/** 11.2 Zentrale Optionen je Mandant (eine Zeile). Weitere Spalten kommen mit den Phasen. */
export const tenantOptions = pgTable(
  'tenant_options',
  {
    tenantId: tenantRef().primaryKey(),
    /** 2.4 halbe Feiertage am 24. und 31.12. */
    /** 6.4 Kostenart je Reisekostenart (Schlüssel km/km_company/ticket/hotel/per_diem/flat/quantity → cost_type.id); fehlend = 2400 bzw. 2300 */
    travelCostTypes: jsonb('travel_cost_types'),
    /** 6.4 Export der Erstattungen (Punkt 5b): DATEV (Berater-/Mandantennummer, Sachkontenlänge, Konten) und Lohnarten */
    travelExport: jsonb('travel_export'),
    /** 10.3 Verfall des Resturlaubs im Folgejahr als MM-TT (Standard 03-31); null = kein Verfall */
    vacationCarryExpiry: text('vacation_carry_expiry').default('03-31'),
    halfDayDec24: boolean('half_day_dec24').notNull().default(true),
    halfDayDec31: boolean('half_day_dec31').notNull().default(true),
    /** 5.2 Vorgabe der Gewinnmarge für neue Projekte in % (Entscheidung Phase 3: 20 %) */
    defaultMarginPct: numeric('default_margin_pct', { precision: 5, scale: 2 }).notNull().default('20'),
    /** 6.1 Prüfstufen: off / warn / block */
    breakCheckLevel: text('break_check_level').notNull().default('warn'),
    workTimeCheckLevel: text('work_time_check_level').notNull().default('warn'),
    /** 6.1 Grenzwerte Arbeitszeitgesetz (abweichende Tarif-/Betriebsvereinbarungen abbildbar) */
    dailyWarnMinutes: integer('daily_warn_minutes').notNull().default(480),
    dailyMaxMinutes: integer('daily_max_minutes').notNull().default(600),
    restMinutes: integer('rest_minutes').notNull().default(660),
    averageWeeks: integer('average_weeks').notNull().default(24),
    /** 6.1 eigene Zeiten rückwirkend ändern: höchstens so viele Tage (Entscheidung Phase 4: 2) */
    ownEntryEditDays: integer('own_entry_edit_days').notNull().default(2),
    /** 8.1 Zeitraum für den Projektstundensatz (Standard 3 Monate). */
    rateWindowMonths: integer('rate_window_months').notNull().default(3),
    /** 9.3 Aktive Warnungen (Standard, einstellbar): Budget verbraucht ab x % Stunden bei Fortschritt unter y % */
    warnBudgetHoursPct: integer('warn_budget_hours_pct').notNull().default(80),
    warnBudgetProgressPct: integer('warn_budget_progress_pct').notNull().default(80),
    /** 9.3 Fortschritt veraltet nach n Tagen */
    warnProgressStaleDays: integer('warn_progress_stale_days').notNull().default(30),
    /** 9.3 Ampel kalkulierte vs. geleistete Stunden: gelb ab / rot ab % */
    trafficYellowPct: integer('traffic_yellow_pct').notNull().default(80),
    trafficRedPct: integer('traffic_red_pct').notNull().default(100),
    /** 9.2 Ampel der Zielkontrolle: grün ab x % Abweichung, rot unter y % (Entscheidung Phase 6: 0 / −10) */
    targetGreenPct: integer('target_green_pct').notNull().default(0),
    targetRedPct: integer('target_red_pct').notNull().default(-10),
    /** 4.2.3 Vorschlag der Auftragswahrscheinlichkeit je Status in % */
    offerProbPreparation: integer('offer_prob_preparation').notNull().default(10),
    offerProbSubmitted: integer('offer_prob_submitted').notNull().default(30),
    /** 7.1 Rechnungsnummer-Präfix und Betragsgrenze (netto), ab der nur die Geschäftsführung freigibt (Entscheidung Phase 7: 50.000 €) */
    /** 7.1 Nummernmuster (Präfix + laufende Nummer + Suffix mit Variablen), optional eigene Kreise je Organisationseinheit */
    invoiceNumberPattern: text('invoice_number_pattern').notNull().default('RE-{JJJJ}-{NNNN}'),
    invoiceNumberPerUnit: boolean('invoice_number_per_unit').notNull().default(false),
    /** 4.2.3 Angebotsnummern (Muster wie Rechnungen; eigene Kreise je OE wie bei Rechnungen) und Bindefrist in Tagen */
    offerNumberPattern: text('offer_number_pattern').notNull().default('AN-{JJJJ}-{NNNN}'),
    offerValidDays: integer('offer_valid_days').notNull().default(30),
    /** 7.4 Mahnnummern (eigener Zähler) */
    dunningNumberPattern: text('dunning_number_pattern').notNull().default('MA-{JJJJ}-{NNNN}'),
    /** 7.1 Fälligkeit, wenn der Auftraggeber kein Zahlungsziel hat (Spec-Update 25.11.2026: 14 Tage) */
    paymentTermDays: integer('payment_term_days').notNull().default(14),
    invoiceApprovalLimitCents: bigint('invoice_approval_limit_cents', { mode: 'number' }).notNull().default(5_000_000),
    /** 5.4.3 Betragsgrenze (netto) für Eingangsrechnungen, ab der zusätzlich die Geschäftsführung freigibt (Entscheidung Punkt 4: Start 50.000 €) */
    incomingApprovalLimitCents: bigint('incoming_approval_limit_cents', { mode: 'number' }).notNull().default(5_000_000),
    /** 9.3 „Leistung nicht abgerechnet“: abrechenbar über x Cent oder länger als n Tage */
    warnBillableCents: bigint('warn_billable_cents', { mode: 'number' }).notNull().default(1_000_000),
    warnBillableDays: integer('warn_billable_days').notNull().default(30),
    /** 9.4 Umsatzsteuer im Liquiditätsplan (11.2): Soll/Ist, Monat/Quartal, Dauerfristverlängerung, Sondervorauszahlung */
    vatTaxation: text('vat_taxation').notNull().default('accrual'),
    vatPeriod: text('vat_period').notNull().default('month'),
    vatExtension: boolean('vat_extension').notNull().default(false),
    vatSpecialPrepaymentCents: bigint('vat_special_prepayment_cents', { mode: 'number' }).notNull().default(0),
    /** 11.2 Anzeige von Stunden: dezimal oder hh:mm. */
    timeFormat: text('time_format').notNull().default('decimal'),
    ...auditColumns(),
  },
  (t) => [
    check('tenant_options_time_format_ck', sql`${t.timeFormat} in ('decimal','hhmm')`),
    check('tenant_options_rate_window_ck', sql`${t.rateWindowMonths} between 1 and 24`),
    check(
      'tenant_options_billing_ck',
      sql`${t.invoiceApprovalLimitCents} >= 0 and ${t.incomingApprovalLimitCents} >= 0 and ${t.paymentTermDays} between 0 and 365 and ${t.warnBillableCents} >= 0 and ${t.warnBillableDays} between 1 and 366
          and ${t.vatTaxation} in ('accrual','cash') and ${t.vatPeriod} in ('month','quarter') and ${t.vatSpecialPrepaymentCents} >= 0`,
    ),
    check(
      'tenant_options_targets_ck',
      sql`${t.targetRedPct} <= ${t.targetGreenPct} and ${t.targetGreenPct} between -100 and 100 and ${t.targetRedPct} between -100 and 100
          and ${t.offerProbPreparation} between 0 and 100 and ${t.offerProbSubmitted} between 0 and 100`,
    ),
    check(
      'tenant_options_warnings_ck',
      sql`${t.warnBudgetHoursPct} between 1 and 1000 and ${t.warnBudgetProgressPct} between 1 and 100 and ${t.warnProgressStaleDays} between 1 and 366
          and ${t.trafficYellowPct} between 1 and 1000 and ${t.trafficRedPct} between ${t.trafficYellowPct} and 1000`,
    ),
  ],
);

/** 10.3/11.2 Wirtschaftsjahr – durchgehender Datenbestand, abgeschlossene Jahre gesperrt. */
export const fiscalYear = pgTable(
  'fiscal_year',
  {
    id: pk(),
    tenantId: tenantRef(),
    year: integer('year').notNull(),
    startMonth: integer('start_month').notNull().default(1),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    /** 10.3 Sperre (Punkt 7b): Begründung bei offenen Punkten; Entsperren nur GF mit Begründung (zuletzt) */
    lockedBy: uuid('locked_by'),
    lockReason: text('lock_reason'),
    unlockedAt: timestamp('unlocked_at', { withTimezone: true }),
    unlockedBy: uuid('unlocked_by'),
    unlockReason: text('unlock_reason'),
    ...auditColumns(),
  },
  (t) => [
    unique('fiscal_year_tenant_year_uq').on(t.tenantId, t.year),
    check('fiscal_year_start_month_ck', sql`${t.startMonth} between 1 and 12`),
  ],
);

/** 11.2 Zusatzmodule je Mandant. */
export const moduleActivation = pgTable(
  'module_activation',
  {
    tenantId: tenantRef(),
    module: text('module').notNull(),
    active: boolean('active').notNull().default(false),
    ...auditColumns(),
  },
  (t) => [
    primaryKey({ name: 'module_activation_pk', columns: [t.tenantId, t.module] }),
    check(
      'module_activation_module_ck',
      sql`${t.module} in ('fee_calc','resource_planning','e_invoice','travel','subcontractor','group')`,
    ),
  ],
);
