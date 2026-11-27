/**
 * Phase 8 / Punkt 7a Periodenabschluss (10.1): festgeschriebene Überstunden je Mitarbeiter und Monat sowie manuelle
 * Buchungen auf dem Überstundenkonto (Startsaldo, Auszahlung, Korrektur). Spätere Korrekturen der Zeiten wirken erst
 * nach einem erneuten Abschluss.
 */
import { sql } from 'drizzle-orm';
import { check, date, foreignKey, integer, numeric, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { auditColumns, pk } from './common';
import { employee } from './masterdata';
import { tenant, userAccount } from './platform';

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

/** 10.1 Monatsabschluss: Werte zum Zeitpunkt des Abschlusses (Minuten) */
export const overtimeMonth = pgTable(
  'overtime_month',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    month: date('month').notNull(),
    sollMinutes: integer('soll_minutes').notNull(),
    istMinutes: integer('ist_minutes').notNull(),
    rawMinutes: integer('raw_minutes').notNull(),
    inclusiveMinutes: integer('inclusive_minutes').notNull(),
    creditedMinutes: integer('credited_minutes').notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull().defaultNow(),
    closedBy: uuid('closed_by').references(() => userAccount.id),
    ...auditColumns(),
  },
  (t) => [
    unique('overtime_month_tenant_id_uq').on(t.tenantId, t.id),
    unique('overtime_month_uq').on(t.tenantId, t.employeeId, t.month),
    foreignKey({ name: 'overtime_month_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }).onDelete('cascade'),
    check('overtime_month_first_ck', sql`extract(day from ${t.month}) = 1`),
  ],
);

/** 10.1 manuelle Buchungen auf dem Überstundenkonto (Entscheidung 26.11.2026) */
export const overtimeAdjustment = pgTable(
  'overtime_adjustment',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    date: date('date').notNull(),
    kind: text('kind').notNull(),
    minutes: integer('minutes').notNull(),
    reason: text('reason').notNull(),
    ...auditColumns(),
  },
  (t) => [
    unique('overtime_adjustment_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'overtime_adjustment_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }).onDelete('cascade'),
    check('overtime_adjustment_kind_ck', sql`${t.kind} in ('opening','payout','correction')`),
    check('overtime_adjustment_minutes_ck', sql`${t.minutes} <> 0 and abs(${t.minutes}) <= 600000`),
    check('overtime_adjustment_reason_ck', sql`length(trim(${t.reason})) > 0`),
  ],
);

/**
 * 10.3 Urlaubsabrechnung je Mitarbeiter und Jahr (Punkt 7b): Anspruch, Übertrag aus dem Vorjahr (davon verfallen), genommen,
 * Sonderurlaub, Rest und dessen Aufteilung in übertragen / verfallen / vergütet; der Übertrag verfällt zu `carried_expires_on`.
 */
export const vacationSettlement = pgTable(
  'vacation_settlement',
  {
    id: pk(),
    tenantId: tenantRef(),
    employeeId: uuid('employee_id').notNull(),
    year: integer('year').notNull(),
    entitlementDays: numeric('entitlement_days', { precision: 6, scale: 2 }).notNull(),
    carriedInDays: numeric('carried_in_days', { precision: 6, scale: 2 }).notNull(),
    expiredCarryDays: numeric('expired_carry_days', { precision: 6, scale: 2 }).notNull(),
    takenDays: numeric('taken_days', { precision: 6, scale: 2 }).notNull(),
    specialDays: numeric('special_days', { precision: 6, scale: 2 }).notNull(),
    remainingDays: numeric('remaining_days', { precision: 6, scale: 2 }).notNull(),
    carriedOutDays: numeric('carried_out_days', { precision: 6, scale: 2 }).notNull(),
    expiredDays: numeric('expired_days', { precision: 6, scale: 2 }).notNull(),
    paidDays: numeric('paid_days', { precision: 6, scale: 2 }).notNull(),
    /** Verfall des Übertrags im Folgejahr (null = kein Verfall) */
    carriedExpiresOn: date('carried_expires_on'),
    note: text('note'),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull().defaultNow(),
    closedBy: uuid('closed_by').references(() => userAccount.id),
    ...auditColumns(),
  },
  (t) => [
    unique('vacation_settlement_tenant_id_uq').on(t.tenantId, t.id),
    unique('vacation_settlement_uq').on(t.tenantId, t.employeeId, t.year),
    foreignKey({ name: 'vacation_settlement_employee_fk', columns: [t.tenantId, t.employeeId], foreignColumns: [employee.tenantId, employee.id] }).onDelete('cascade'),
    check('vacation_settlement_split_ck', sql`${t.carriedOutDays} + ${t.expiredDays} + ${t.paidDays} = ${t.remainingDays}`),
    check('vacation_settlement_nonneg_ck', sql`${t.expiredDays} >= 0 and ${t.paidDays} >= 0`),
  ],
);
