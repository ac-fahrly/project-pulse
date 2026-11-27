/**
 * Kap. 6.2 Abwesenheiten – MVP: Urlaub, Krankheit, Sonderurlaub; Feiertage automatisch.
 */
import { index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';
import { audit, pk } from './common';

export const absenceType = sqliteTable(
  'absence_type',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    name: text('name').notNull(),
    systemKey: text('system_key'), // 'vacation' | 'illness' | 'special' | 'holiday'
    countsAsAbsence: integer('counts_as_absence', { mode: 'boolean' }).notNull().default(true),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    ...audit(),
  },
  (t) => [unique('absence_type_tenant_id_uq').on(t.tenantId, t.id)],
);

export const absence = sqliteTable(
  'absence',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    employeeId: text('employee_id').notNull(),
    absenceTypeId: text('absence_type_id').notNull(),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    halfDayStart: integer('half_day_start', { mode: 'boolean' }).notNull().default(false),
    halfDayEnd: integer('half_day_end', { mode: 'boolean' }).notNull().default(false),
    status: text('status').notNull().default('submitted'), // submitted|approved|rejected|cancelled
    approvedBy: text('approved_by'),
    approvedAt: text('approved_at'),
    reason: text('reason'),
    ...audit(),
  },
  (t) => [
    index('absence_employee_idx').on(t.tenantId, t.employeeId, t.startDate),
    index('absence_status_idx').on(t.tenantId, t.status),
  ],
);
