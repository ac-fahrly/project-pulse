/**
 * Phase 4: Erfassung (Kap. 6). Zeiteinträge (6.1), Stechuhr, Monatsfreigabe der Stundenzettel (6.1),
 * Abwesenheiten (6.2), Kostenbuchung mit Aufteilung (6.3) und Hauptbuch `posting` je Monat (2.2).
 */
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, text, time, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { auditColumns, pk } from './common';
import { activity, costType, employee } from './masterdata';
import { orgUnit } from './organization';
import { tenant } from './platform';
import { phase, project } from './projects';

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

/* 6.2 Abwesenheiten ------------------------------------------------------------------------------- */

export const absenceType = pgTable(
  'absence_type',
  {
    id: pk(),
    tenantId: tenantRef(),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    requiresApproval: boolean('requires_approval').notNull().default(true),
    systemKey: text('system_key'),
    active: boolean('active').notNull().default(true),
    ...auditColumns(),
  },
  (t) => [
    unique('absence_type_tenant_id_uq').on(t.tenantId, t.id),
    unique('absence_type_name_uq').on(t.tenantId, t.name),
    check('absence_type_kind_ck', sql`${t.kind} in ('vacation','sick','training','special_leave','overtime_compensation','child_sick')`),
  ],
);

export const absence = pgTable(
  'absence',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    absenceTypeId: uuid('absence_type_id').notNull(),
    dateFrom: date('date_from').notNull(),
    dateTo: date('date_to').notNull(),
    halfDayStart: boolean('half_day_start').notNull().default(false),
    halfDayEnd: boolean('half_day_end').notNull().default(false),
    status: text('status').notNull().default('requested'),
    comment: text('comment'),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionComment: text('decision_comment'),
    ...auditColumns(),
  },
  (t) => [
    unique('absence_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'absence_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }).onDelete('cascade'),
    foreignKey({ name: 'absence_type_fk', columns: [t.tenantId, t.absenceTypeId], foreignColumns: [absenceType.tenantId, absenceType.id] }),
    check('absence_dates_ck', sql`${t.dateTo} >= ${t.dateFrom}`),
    check('absence_status_ck', sql`${t.status} in ('requested','approved','rejected','cancelled')`),
    index('absence_employee_idx').on(t.tenantId, t.employeeId, t.dateFrom),
  ],
);

/* 6.1 Zeiterfassung -------------------------------------------------------------------------------- */

export const timeEntry = pgTable(
  'time_entry',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    date: date('date').notNull(),
    /** Organisationseinheit des Mitarbeiters am Tag (Kostenstelle der Gemeinzeit) */
    orgUnitId: uuid('org_unit_id'),
    projectId: uuid('project_id').notNull(),
    phaseId: uuid('phase_id'),
    activityId: uuid('activity_id'),
    startTime: time('start_time'),
    endTime: time('end_time'),
    breakMinutes: integer('break_minutes').notNull().default(0),
    durationMinutes: integer('duration_minutes').notNull(),
    /** Zusatzleistung (Stundennachweis an den Auftraggeber) */
    isAdditionalService: boolean('is_additional_service').notNull().default(false),
    remark: text('remark'),
    source: text('source').notNull().default('manual'),
    absenceId: uuid('absence_id'),
    ...auditColumns(),
  },
  (t) => [
    unique('time_entry_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'time_entry_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }),
    foreignKey({ name: 'time_entry_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }),
    foreignKey({ name: 'time_entry_phase_fk', columns: [t.tenantId, t.phaseId], foreignColumns: [phase.tenantId, phase.id] }),
    foreignKey({ name: 'time_entry_activity_fk', columns: [t.tenantId, t.activityId], foreignColumns: [activity.tenantId, activity.id] }).onDelete('set null'),
    foreignKey({ name: 'time_entry_org_unit_fk', columns: [t.tenantId, t.orgUnitId], foreignColumns: [orgUnit.tenantId, orgUnit.id] }),
    foreignKey({ name: 'time_entry_absence_fk', columns: [t.tenantId, t.absenceId], foreignColumns: [absence.tenantId, absence.id] }).onDelete('cascade'),
    index('time_entry_employee_date_idx').on(t.tenantId, t.employeeId, t.date),
    index('time_entry_project_idx').on(t.tenantId, t.projectId, t.phaseId),
    check('time_entry_source_ck', sql`${t.source} in ('manual','holiday','absence','monthly_total')`),
    check('time_entry_times_ck', sql`(${t.startTime} is null) = (${t.endTime} is null)`),
    check('time_entry_duration_ck', sql`${t.durationMinutes} > 0 and (${t.source} = 'monthly_total' or ${t.durationMinutes} <= 1440)`),
    check('time_entry_break_ck', sql`${t.breakMinutes} >= 0`),
    check('time_entry_absence_ck', sql`(${t.source} = 'absence') = (${t.absenceId} is not null)`),
  ],
);

/** Stechuhr (6.1 mobile Erfassung): laufende Zeit je Mitarbeiter, wird beim Stoppen zum Eintrag. */
export const timeClock = pgTable(
  'time_clock',
  {
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    projectId: uuid('project_id').notNull(),
    phaseId: uuid('phase_id'),
    activityId: uuid('activity_id'),
    remark: text('remark'),
  },
  (t) => [
    unique('time_clock_employee_uq').on(t.tenantId, t.employeeId),
    foreignKey({ name: 'time_clock_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }).onDelete('cascade'),
    foreignKey({ name: 'time_clock_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }).onDelete('cascade'),
  ],
);

/** 6.1 Monatsfreigabe der Stundenzettel */
export const timesheetMonth = pgTable(
  'timesheet_month',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    month: date('month').notNull(),
    status: text('status').notNull().default('open'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decidedBy: uuid('decided_by'),
    comment: text('comment'),
    /** Lücken und Verstöße zum Zeitpunkt der Einreichung */
    checkSnapshot: jsonb('check_snapshot'),
    ...auditColumns(),
  },
  (t) => [
    unique('timesheet_month_tenant_id_uq').on(t.tenantId, t.id),
    unique('timesheet_month_uq').on(t.tenantId, t.employeeId, t.month),
    foreignKey({ name: 'timesheet_month_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }).onDelete('cascade'),
    check('timesheet_month_status_ck', sql`${t.status} in ('open','submitted','returned','approved','reopened')`),
    check('timesheet_month_first_ck', sql`extract(day from ${t.month}) = 1`),
  ],
);

export const timesheetEvent = pgTable(
  'timesheet_event',
  {
    id: pk(),
    tenantId: tenantRef(),
    timesheetMonthId: uuid('timesheet_month_id').notNull(),
    action: text('action').notNull(),
    reason: text('reason'),
    ...auditColumns(),
  },
  (t) => [
    foreignKey({ name: 'timesheet_event_month_fk', columns: [t.tenantId, t.timesheetMonthId], foreignColumns: [timesheetMonth.tenantId, timesheetMonth.id] }).onDelete('cascade'),
    check('timesheet_event_action_ck', sql`${t.action} in ('submit','approve','return','reopen')`),
  ],
);

/* 6.3 Kostenbuchung und Hauptbuch ----------------------------------------------------------------- */

export const costBooking = pgTable(
  'cost_booking',
  {
    id: pk(),
    tenantId: tenantRef(),
    text: text('text').notNull(),
    documentNo: text('document_no'),
    documentDate: date('document_date').notNull(),
    costTypeId: uuid('cost_type_id').notNull(),
    /** Gesamtbetrag; Kosten negativ (2.2) */
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    isPlanned: boolean('is_planned').notNull().default(false),
    isImputed: boolean('is_imputed').notNull().default(false),
    /** once = Datum, spread = Bezugszeitraum, recurring = regelmäßig wiederholen */
    mode: text('mode').notNull().default('once'),
    interval: text('interval').notNull().default('once'),
    periodFrom: date('period_from'),
    periodTo: date('period_to'),
    recurrenceUntil: date('recurrence_until'),
    vatRatePct: numeric('vat_rate_pct', { precision: 5, scale: 2 }),
    dueDate: date('due_date'),
    source: text('source').notNull().default('manual'),
    importRef: text('import_ref'),
    ...auditColumns(),
  },
  (t) => [
    unique('cost_booking_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'cost_booking_cost_type_fk', columns: [t.tenantId, t.costTypeId], foreignColumns: [costType.tenantId, costType.id] }),
    check('cost_booking_mode_ck', sql`${t.mode} in ('once','spread','recurring')`),
    check('cost_booking_interval_ck', sql`${t.interval} in ('once','daily','weekly','monthly','quarterly','yearly')`),
    check('cost_booking_source_ck', sql`${t.source} in ('manual','import')`),
    check('cost_booking_spread_ck', sql`${t.mode} <> 'spread' or (${t.periodFrom} is not null and ${t.periodTo} is not null and ${t.periodTo} >= ${t.periodFrom})`),
    check('cost_booking_recurring_ck', sql`${t.mode} <> 'recurring' or (${t.recurrenceUntil} is not null and ${t.recurrenceUntil} >= ${t.documentDate})`),
    index('cost_booking_date_idx').on(t.tenantId, t.documentDate),
  ],
);

export const costBookingSplit = pgTable(
  'cost_booking_split',
  {
    id: pk(),
    tenantId: tenantRef(),
    costBookingId: uuid('cost_booking_id').notNull(),
    orgUnitId: uuid('org_unit_id'),
    projectId: uuid('project_id'),
    phaseId: uuid('phase_id'),
    sharePct: numeric('share_pct', { precision: 7, scale: 4 }).notNull(),
  },
  (t) => [
    foreignKey({ name: 'cost_booking_split_booking_fk', columns: [t.tenantId, t.costBookingId], foreignColumns: [costBooking.tenantId, costBooking.id] }).onDelete('cascade'),
    foreignKey({ name: 'cost_booking_split_org_unit_fk', columns: [t.tenantId, t.orgUnitId], foreignColumns: [orgUnit.tenantId, orgUnit.id] }),
    foreignKey({ name: 'cost_booking_split_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }),
    foreignKey({ name: 'cost_booking_split_phase_fk', columns: [t.tenantId, t.phaseId], foreignColumns: [phase.tenantId, phase.id] }),
    check('cost_booking_split_center_ck', sql`(${t.orgUnitId} is null) <> (${t.projectId} is null)`),
    check('cost_booking_split_phase_ck', sql`${t.phaseId} is null or ${t.projectId} is not null`),
    check('cost_booking_split_share_ck', sql`${t.sharePct} > 0 and ${t.sharePct} <= 100`),
  ],
);

/**
 * Hauptbuch (2.2): alle Kosten (und ab Phase 7 Erlöse) je Monat auf genau einer Kostenstelle
 * (Organisationseinheit oder Projekt/Phase) und Kostenart. Wird aus den Quellen erzeugt.
 */
export const posting = pgTable(
  'posting',
  {
    id: pk(),
    tenantId: tenantRef(),
    month: date('month').notNull(),
    date: date('date').notNull(),
    costTypeId: uuid('cost_type_id').notNull(),
    orgUnitId: uuid('org_unit_id'),
    projectId: uuid('project_id'),
    phaseId: uuid('phase_id'),
    employeeId: uuid('employee_id'),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    isPlanned: boolean('is_planned').notNull().default(false),
    isImputed: boolean('is_imputed').notNull().default(false),
    sourceType: text('source_type').notNull(),
    sourceId: uuid('source_id').notNull(),
    /** Lohnkosten: gross (Bruttogehalt) oder employer_social (AG-Anteil) */
    component: text('component'),
  },
  (t) => [
    foreignKey({ name: 'posting_cost_type_fk', columns: [t.tenantId, t.costTypeId], foreignColumns: [costType.tenantId, costType.id] }),
    foreignKey({ name: 'posting_org_unit_fk', columns: [t.tenantId, t.orgUnitId], foreignColumns: [orgUnit.tenantId, orgUnit.id] }),
    foreignKey({ name: 'posting_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }),
    foreignKey({ name: 'posting_phase_fk', columns: [t.tenantId, t.phaseId], foreignColumns: [phase.tenantId, phase.id] }),
    foreignKey({ name: 'posting_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }),
    check('posting_center_ck', sql`(${t.orgUnitId} is null) <> (${t.projectId} is null)`),
    check('posting_month_ck', sql`extract(day from ${t.month}) = 1`),
    check('posting_source_ck', sql`${t.sourceType} in ('cost_booking','salary','invoice','incoming_invoice','travel')`),
    index('posting_month_idx').on(t.tenantId, t.month),
    index('posting_source_idx').on(t.tenantId, t.sourceType, t.sourceId),
    index('posting_project_idx').on(t.tenantId, t.projectId),
  ],
);

