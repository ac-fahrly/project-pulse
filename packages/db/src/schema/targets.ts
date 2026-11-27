/**
 * Phase 6: Jahresziele (3.2–3.4), Forecast (5.6), Angebotsverfolgung (4.2.3).
 */
import { sql } from 'drizzle-orm';
import { bigint, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { auditColumns, pk } from './common';
import { employee } from './masterdata';
import { team } from './organization';
import { tenant, userAccount } from './platform';
import { project } from './projects';

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

/** 3.4 Zielversion je Jahr: Entwurf → freigegeben (gesperrt); Änderungen als neue Version ab Monat mit Begründung. */
export const targetSet = pgTable(
  'target_set',
  {
    id: pk(),
    tenantId: tenantRef(),
    year: integer('year').notNull(),
    versionNo: integer('version_no').notNull(),
    status: text('status').notNull().default('draft'),
    /** gilt ab Monat (Version 1: Januar) – frühere Monate bleiben bei der Vorversion */
    validFrom: date('valid_from').notNull(),
    reason: text('reason'),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    releasedBy: uuid('released_by').references(() => userAccount.id, { onDelete: 'set null' }),
    ...auditColumns(),
  },
  (t) => [
    unique('target_set_tenant_id_uq').on(t.tenantId, t.id),
    unique('target_set_version_uq').on(t.tenantId, t.year, t.versionNo),
    uniqueIndex('target_set_one_draft_uq').on(t.tenantId, t.year).where(sql`${t.status} = 'draft'`),
    check('target_set_status_ck', sql`${t.status} in ('draft','released')`),
    check('target_set_year_ck', sql`${t.year} between 2000 and 2100`),
    check('target_set_valid_from_ck', sql`extract(day from ${t.validFrom}) = 1 and extract(year from ${t.validFrom}) = ${t.year}`),
    check('target_set_reason_ck', sql`${t.status} = 'draft' or ${t.versionNo} = 1 or ${t.reason} is not null`),
  ],
);

/** 3.2 Ziel je FTE je Team und Kennzahl; 3.3 Vorschlag Akquisebedarf. */
export const targetPerFte = pgTable(
  'target_per_fte',
  {
    tenantId: tenantRef(),
    targetSetId: uuid('target_set_id').notNull(),
    teamId: uuid('team_id').notNull(),
    kpi: text('kpi').notNull(),
    amountPerFteCents: bigint('amount_per_fte_cents', { mode: 'number' }).notNull(),
    proposalCents: bigint('proposal_cents', { mode: 'number' }),
  },
  (t) => [
    primaryKey({ name: 'target_per_fte_pk', columns: [t.tenantId, t.targetSetId, t.teamId, t.kpi] }),
    foreignKey({ name: 'target_per_fte_set_fk', columns: [t.tenantId, t.targetSetId], foreignColumns: [targetSet.tenantId, targetSet.id] }).onDelete('cascade'),
    foreignKey({ name: 'target_per_fte_team_fk', columns: [t.tenantId, t.teamId], foreignColumns: [team.tenantId, team.id] }),
    check('target_per_fte_kpi_ck', sql`${t.kpi} in ('revenue','payments','order_intake')`),
    check('target_per_fte_amount_ck', sql`${t.amountPerFteCents} >= 0`),
  ],
);

/**
 * 3.1.3/3.2 Monatsziel je Team und Kennzahl, festgehalten: abgelaufene Monate bleiben unverändert (3.2 Nr. 3);
 * laufender und künftige Monate werden bei FTE-Änderungen neu berechnet (Protokoll in target_adjustment_log).
 */
export const teamMonthTarget = pgTable(
  'team_month_target',
  {
    id: pk(),
    tenantId: tenantRef(),
    teamId: uuid('team_id').notNull(),
    month: date('month').notNull(),
    kpi: text('kpi').notNull(),
    targetSetId: uuid('target_set_id').notNull(),
    targetFte: numeric('target_fte', { precision: 10, scale: 4 }).notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** FTE je Mitarbeiter (operativ) – Grundlage für die Ursache späterer Anpassungen */
    composition: jsonb('composition').notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('team_month_target_uq').on(t.tenantId, t.teamId, t.month, t.kpi),
    foreignKey({ name: 'team_month_target_team_fk', columns: [t.tenantId, t.teamId], foreignColumns: [team.tenantId, team.id] }),
    foreignKey({ name: 'team_month_target_set_fk', columns: [t.tenantId, t.targetSetId], foreignColumns: [targetSet.tenantId, targetSet.id] }),
    check('team_month_target_month_ck', sql`extract(day from ${t.month}) = 1`),
    check('team_month_target_kpi_ck', sql`${t.kpi} in ('revenue','payments','order_intake')`),
  ],
);

/** 3.4 Jede automatische Anpassung mit Datum und Ursache. */
export const targetAdjustmentLog = pgTable(
  'target_adjustment_log',
  {
    id: pk(),
    tenantId: tenantRef(),
    teamId: uuid('team_id').notNull(),
    month: date('month').notNull(),
    kpi: text('kpi').notNull(),
    cause: text('cause').notNull(),
    employeeId: uuid('employee_id'),
    targetSetId: uuid('target_set_id'),
    oldFte: numeric('old_fte', { precision: 10, scale: 4 }),
    newFte: numeric('new_fte', { precision: 10, scale: 4 }).notNull(),
    oldAmountCents: bigint('old_amount_cents', { mode: 'number' }),
    newAmountCents: bigint('new_amount_cents', { mode: 'number' }).notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: 'target_adjustment_log_team_fk', columns: [t.tenantId, t.teamId], foreignColumns: [team.tenantId, team.id] }),
    foreignKey({ name: 'target_adjustment_log_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }),
    index('target_adjustment_log_idx').on(t.tenantId, t.month),
    check('target_adjustment_log_cause_ck', sql`${t.cause} in ('entry','exit','team_change','work_time','overhead','target_version','initial')`),
  ],
);

/** 5.6 Forecast-Fassung je Projekt (jede Fassung bleibt mit Datum gespeichert). */
export const forecastVersion = pgTable(
  'forecast_version',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    createdOn: date('created_on').notNull(),
    note: text('note'),
    ...auditColumns(),
  },
  (t) => [
    unique('forecast_version_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'forecast_version_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }).onDelete('cascade'),
    index('forecast_version_project_idx').on(t.tenantId, t.projectId, t.createdOn),
  ],
);

/** 5.6 Monatlicher Rechnungsplan (netto) einer Fassung. */
export const forecastLine = pgTable(
  'forecast_line',
  {
    tenantId: tenantRef(),
    versionId: uuid('version_id').notNull(),
    month: date('month').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'forecast_line_pk', columns: [t.tenantId, t.versionId, t.month] }),
    foreignKey({ name: 'forecast_line_version_fk', columns: [t.tenantId, t.versionId], foreignColumns: [forecastVersion.tenantId, forecastVersion.id] }).onDelete('cascade'),
    check('forecast_line_month_ck', sql`extract(day from ${t.month}) = 1`),
    check('forecast_line_amount_ck', sql`${t.amountCents} >= 0`),
  ],
);

/** 4.2.3 Angebotsverfolgung je Projekt im Angebotsstatus (Angebotsbelege aus dem Honorarmodul folgen in Phase 8). */
export const offerTracking = pgTable(
  'offer_tracking',
  {
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    /** null = Vorschlag je Status (Einrichtung) */
    probabilityPct: numeric('probability_pct', { precision: 5, scale: 2 }),
    followUpDate: date('follow_up_date'),
    responsibleEmployeeId: uuid('responsible_employee_id'),
    expectedDecisionMonth: date('expected_decision_month'),
    note: text('note'),
    ...auditColumns(),
  },
  (t) => [
    primaryKey({ name: 'offer_tracking_pk', columns: [t.tenantId, t.projectId] }),
    foreignKey({ name: 'offer_tracking_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }).onDelete('cascade'),
    foreignKey({ name: 'offer_tracking_employee_fk', columns: [t.tenantId, t.responsibleEmployeeId], foreignColumns: [employee.tenantId, employee.id] }),
    check('offer_tracking_probability_ck', sql`${t.probabilityPct} is null or ${t.probabilityPct} between 0 and 100`),
    check('offer_tracking_month_ck', sql`${t.expectedDecisionMonth} is null or extract(day from ${t.expectedDecisionMonth}) = 1`),
  ],
);
