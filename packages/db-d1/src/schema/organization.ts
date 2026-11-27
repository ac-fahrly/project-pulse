/**
 * Kap. 1.2–1.3, 2.1 Organisationseinheiten, Teams, Mitarbeiter (versioniert).
 */
import { index, integer, real, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';
import { audit, pk } from './common';

export const orgUnit = sqliteTable(
  'org_unit',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    parentId: text('parent_id'),
    name: text('name').notNull(),
    shortCode: text('short_code'),
    street: text('street'),
    postalCode: text('postal_code'),
    city: text('city'),
    country: text('country'),
    isProfitCenter: integer('is_profit_center', { mode: 'boolean' }).notNull().default(false),
    holidayCountry: text('holiday_country'),
    holidayRegion: text('holiday_region'),
    notes: text('notes'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    ...audit(),
  },
  (t) => [
    unique('org_unit_tenant_id_uq').on(t.tenantId, t.id),
    index('org_unit_parent_idx').on(t.tenantId, t.parentId),
  ],
);

export const team = sqliteTable(
  'team',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    orgUnitId: text('org_unit_id').notNull(),
    name: text('name').notNull(),
    isOverhead: integer('is_overhead', { mode: 'boolean' }).notNull().default(false),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    /** 5.2 Zielmarge des Teams in %, null = Vorgabe des Mandanten */
    marginPct: real('margin_pct'),
    ...audit(),
  },
  (t) => [
    unique('team_tenant_id_uq').on(t.tenantId, t.id),
    unique('team_tenant_name_uq').on(t.tenantId, t.name),
    index('team_org_unit_idx').on(t.tenantId, t.orgUnitId),
  ],
);

/** Mitarbeiter-Stamm. Zeitlich veränderliche Felder (Team-Zuordnung, FTE, Gehalt)
 *  landen in eigenen Versionstabellen (Phase 1b). */
export const employee = sqliteTable(
  'employee',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    shortcode: text('shortcode').notNull(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    personnelNo: text('personnel_no'),
    email: text('email'),
    phone: text('phone'),
    birthDate: text('birth_date'),
    entryDate: text('entry_date'),
    exitDate: text('exit_date'),
    category: text('category').notNull().default('project'), // 'project' | 'overhead'
    status: text('status').notNull().default('aktiv'), // 'aktiv' | 'künftig' | 'ausgetreten'
    ...audit(),
  },
  (t) => [
    unique('employee_tenant_id_uq').on(t.tenantId, t.id),
    unique('employee_tenant_shortcode_uq').on(t.tenantId, t.shortcode),
  ],
);

/** Versionierte Team-Zuordnung "gültig ab" (siehe docs/datamodel.md). */
export const employeeTeamPeriod = sqliteTable(
  'employee_team_period',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    employeeId: text('employee_id').notNull(),
    teamId: text('team_id').notNull(),
    validFrom: text('valid_from').notNull(),
    validUntil: text('valid_until'),
    ...audit(),
  },
  (t) => [index('employee_team_period_emp_idx').on(t.tenantId, t.employeeId, t.validFrom)],
);

/** Versionierte FTE-Zuordnung. */
export const employeeFtePeriod = sqliteTable(
  'employee_fte_period',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    employeeId: text('employee_id').notNull(),
    fte: real('fte').notNull(),
    validFrom: text('valid_from').notNull(),
    validUntil: text('valid_until'),
    ...audit(),
  },
  (t) => [index('employee_fte_period_emp_idx').on(t.tenantId, t.employeeId, t.validFrom)],
);

/** Teamleiter-Zuordnung (gültig ab). */
export const teamLeaderAssignment = sqliteTable(
  'team_leader_assignment',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    teamId: text('team_id').notNull(),
    employeeId: text('employee_id').notNull(),
    validFrom: text('valid_from').notNull(),
    validUntil: text('valid_until'),
    ...audit(),
  },
  (t) => [index('team_leader_team_idx').on(t.tenantId, t.teamId, t.validFrom)],
);
