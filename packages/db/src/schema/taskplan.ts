/**
 * Quartalsplan (Erweiterung 26.11.2026, Bezug 5.3): Wochenaufgaben je Mitarbeiter (To-do, ohne Stunden) mit Fortschritt
 * und Freigabe sowie die Vermerke für den Teamleiter (verfehlte Wochenziele, abgelehnte Fertigmeldungen).
 */
import { sql } from 'drizzle-orm';
import { check, date, foreignKey, index, integer, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { auditColumns, pk } from './common';
import { employee } from './masterdata';
import { team } from './organization';
import { tenant, userAccount } from './platform';
import { phase, project } from './projects';

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

/** Aufgabe eines Mitarbeiters in einer Woche (Montag); wandert offen automatisch in die nächste Woche */
export const taskPlanItem = pgTable(
  'task_plan_item',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    /** Montag der geplanten Woche (verschiebt sich beim Übertrag) */
    week: date('week').notNull(),
    /** ursprünglich geplante Woche */
    originWeek: date('origin_week').notNull(),
    text: text('text').notNull(),
    projectId: uuid('project_id'),
    phaseId: uuid('phase_id'),
    progressPct: integer('progress_pct').notNull().default(0),
    status: text('status').notNull().default('open'),
    /** Fortschritt vor der Fertigmeldung (Ablehnung setzt darauf zurück) */
    previousPct: integer('previous_pct'),
    sort: integer('sort').notNull().default(0),
    /** wie oft die Aufgabe in die nächste Woche gewandert ist */
    carriedCount: integer('carried_count').notNull().default(0),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decidedBy: uuid('decided_by').references(() => userAccount.id, { onDelete: 'set null' }),
    decisionComment: text('decision_comment'),
    ...auditColumns(),
  },
  (t) => [
    unique('task_plan_item_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'task_plan_item_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }).onDelete('cascade'),
    foreignKey({ name: 'task_plan_item_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }).onDelete('cascade'),
    foreignKey({ name: 'task_plan_item_phase_fk', columns: [t.tenantId, t.phaseId], foreignColumns: [phase.tenantId, phase.id] }),
    index('task_plan_item_week_idx').on(t.tenantId, t.week, t.employeeId),
    index('task_plan_item_project_idx').on(t.tenantId, t.projectId),
    check('task_plan_item_week_ck', sql`extract(isodow from ${t.week}) = 1 and extract(isodow from ${t.originWeek}) = 1`),
    check('task_plan_item_text_ck', sql`length(trim(${t.text})) between 1 and 500`),
    check('task_plan_item_pct_ck', sql`${t.progressPct} between 0 and 100 and (${t.previousPct} is null or ${t.previousPct} between 0 and 100)`),
    check('task_plan_item_status_ck', sql`${t.status} in ('open','submitted','approved')`),
    check('task_plan_item_submitted_ck', sql`(${t.status} = 'open') or ${t.progressPct} = 100`),
    check('task_plan_item_phase_ck', sql`${t.phaseId} is null or ${t.projectId} is not null`),
  ],
);

/** Vermerk für den Teamleiter; Aufgabentext und Woche als Stand zum Zeitpunkt des Vermerks */
export const taskPlanNote = pgTable(
  'task_plan_note',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    /** Aufgabe (ohne Fremdschlüssel: der Vermerk bleibt, auch wenn die Aufgabe gelöscht wird) */
    taskId: uuid('task_id'),
    projectId: uuid('project_id'),
    /** Team des Mitarbeiters in der Woche */
    teamId: uuid('team_id'),
    week: date('week').notNull(),
    kind: text('kind').notNull(),
    taskText: text('task_text').notNull(),
    progressPct: integer('progress_pct').notNull(),
    /** Begründung der Ablehnung */
    comment: text('comment'),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    acknowledgedBy: uuid('acknowledged_by').references(() => userAccount.id, { onDelete: 'set null' }),
    acknowledgeComment: text('acknowledge_comment'),
    ...auditColumns(),
  },
  (t) => [
    unique('task_plan_note_tenant_id_uq').on(t.tenantId, t.id),
    // je Aufgabe und verfehlter Woche genau ein Vermerk (Übertrag ist idempotent); Ablehnungen beliebig oft
    uniqueIndex('task_plan_note_missed_uq').on(t.tenantId, t.taskId, t.week).where(sql`${t.kind} = 'missed'`),
    foreignKey({ name: 'task_plan_note_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }).onDelete('cascade'),
    foreignKey({ name: 'task_plan_note_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }).onDelete('cascade'),
    foreignKey({ name: 'task_plan_note_team_fk', columns: [t.tenantId, t.teamId], foreignColumns: [team.tenantId, team.id] }),
    index('task_plan_note_team_idx').on(t.tenantId, t.teamId, t.week),
    check('task_plan_note_kind_ck', sql`${t.kind} in ('missed','rejected')`),
  ],
);
