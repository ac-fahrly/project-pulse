/**
 * Kap. 4 Projekte: Stammdaten, Phasen, Aufgaben.
 * MVP-Zuschnitt: keine HOAI (fees), keine Nachunternehmer, keine Kostenbuchung.
 */
import { index, integer, real, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';
import { audit, pk } from './common';

export const project = sqliteTable(
  'project',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    number: text('number').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    status: text('status').notNull().default('planned'),
    /** Primär-Projektleiter (abgeleitet aus project_lead_period beim Stichtag) */
    leadEmployeeId: text('lead_employee_id'),
    /** Hauptteam zum Stichtag heute (abgeleitet aus project_placement) */
    teamId: text('team_id'),
    orgUnitId: text('org_unit_id'),
    orderCents: integer('order_cents').notNull().default(0),
    marginPct: real('margin_pct'),
    vatRatePct: real('vat_rate_pct').notNull().default(19),
    vatMode: text('vat_mode').notNull().default('standard'),
    isOverhead: integer('is_overhead', { mode: 'boolean' }).notNull().default(false),
    startDate: text('start_date'),
    endDate: text('end_date'),
    ...audit(),
  },
  (t) => [
    unique('project_tenant_id_uq').on(t.tenantId, t.id),
    unique('project_tenant_number_uq').on(t.tenantId, t.number),
    index('project_status_idx').on(t.tenantId, t.status),
  ],
);

/** Versionierte Projektleiter-Zuordnung (gültig ab). */
export const projectLeadPeriod = sqliteTable(
  'project_lead_period',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    projectId: text('project_id').notNull(),
    employeeId: text('employee_id').notNull(),
    validFrom: text('valid_from').notNull(),
    validUntil: text('valid_until'),
    ...audit(),
  },
  (t) => [index('project_lead_period_project_idx').on(t.tenantId, t.projectId, t.validFrom)],
);

/** Versionierte Team-Zuordnung eines Projekts (gültig ab). */
export const projectPlacement = sqliteTable(
  'project_placement',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    projectId: text('project_id').notNull(),
    teamId: text('team_id').notNull(),
    validFrom: text('valid_from').notNull(),
    validUntil: text('valid_until'),
    ...audit(),
  },
  (t) => [index('project_placement_project_idx').on(t.tenantId, t.projectId, t.validFrom)],
);

export const phase = sqliteTable(
  'phase',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    projectId: text('project_id').notNull(),
    name: text('name').notNull(),
    shortCode: text('short_code'),
    sortOrder: integer('sort_order').notNull().default(0),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    plannedHours: integer('planned_hours').notNull().default(0),
    budgetCents: integer('budget_cents').notNull().default(0),
    feeKey: text('fee_key'),
    ...audit(),
  },
  (t) => [
    unique('phase_tenant_id_uq').on(t.tenantId, t.id),
    index('phase_project_idx').on(t.tenantId, t.projectId, t.sortOrder),
  ],
);

export const phaseProgress = sqliteTable(
  'phase_progress',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    phaseId: text('phase_id').notNull(),
    reportedAt: text('reported_at').notNull(),
    progressPct: integer('progress_pct').notNull(),
    ...audit(),
  },
  (t) => [index('phase_progress_phase_idx').on(t.tenantId, t.phaseId, t.reportedAt)],
);

/** 5.3 Quartalsplan-Aufgabe (Wochenaufgabe). */
export const taskPlanTask = sqliteTable(
  'task_plan_task',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    employeeId: text('employee_id').notNull(),
    weekMonday: text('week_monday').notNull(), // ISO date Mo
    text: text('text').notNull(),
    kind: text('kind').notNull().default('task'), // 'task' | 'delivery' | 'coordination' | 'absence'
    projectId: text('project_id'),
    phaseId: text('phase_id'),
    progressPct: integer('progress_pct').notNull().default(0),
    decidedBy: text('decided_by'),
    decidedAt: text('decided_at'),
    decidedState: text('decided_state'), // 'approved' | 'rejected'
    rejectionReason: text('rejection_reason'),
    ...audit(),
  },
  (t) => [index('task_plan_task_emp_week_idx').on(t.tenantId, t.employeeId, t.weekMonday)],
);

export const taskPlanNote = sqliteTable(
  'task_plan_note',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    taskId: text('task_id').notNull(),
    text: text('text').notNull(),
    ...audit(),
  },
  (t) => [index('task_plan_note_task_idx').on(t.tenantId, t.taskId)],
);
