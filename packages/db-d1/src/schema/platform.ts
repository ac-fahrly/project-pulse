/**
 * Plattform-Tabellen: Mandanten, Rollen, Rechte, Nutzerkonten.
 * Mandantenisolation läuft auf D1 über den tenant-gebundenen Query-Wrapper
 * (siehe ../tenant-db.ts), nicht über RLS – eine Zeile ohne passendes tenant_id
 * sollte nie durch den Wrapper kommen.
 */
import { index, integer, primaryKey, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';
import { audit, pk } from './common';

/** 1.1 Mandant (Firma). */
export const tenant = sqliteTable('tenant', {
  id: pk(),
  name: text('name').notNull(),
  shortCode: text('short_code'),
  country: text('country').notNull().default('DE'),
  ...audit(),
});

/** 1.4 Katalog aller Einzelrechte. */
export const permission = sqliteTable('permission', {
  code: text('code').primaryKey(),
  description: text('description').notNull(),
});

/** 1.4 Rolle = Bündel von Einzelrechten. `systemKey` = vorbelegte Rolle. */
export const role = sqliteTable(
  'role',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull().references(() => tenant.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    systemKey: text('system_key'),
    ...audit(),
  },
  (t) => [unique('role_tenant_name_uq').on(t.tenantId, t.name)],
);

export const rolePermission = sqliteTable(
  'role_permission',
  {
    tenantId: text('tenant_id').notNull(),
    roleId: text('role_id').notNull(),
    permissionCode: text('permission_code').notNull().references(() => permission.code, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.roleId, t.permissionCode] })],
);

/** Nutzerkonto: Login über Kürzel oder E-Mail + Passwort. */
export const userAccount = sqliteTable(
  'user_account',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull().references(() => tenant.id, { onDelete: 'cascade' }),
    shortcode: text('shortcode').notNull(),
    email: text('email'),
    passwordHash: text('password_hash'),
    employeeId: text('employee_id'),
    isLocked: integer('is_locked', { mode: 'boolean' }).notNull().default(false),
    lastLoginAt: text('last_login_at'),
    ...audit(),
  },
  (t) => [
    unique('user_account_tenant_shortcode_uq').on(t.tenantId, t.shortcode),
    unique('user_account_tenant_email_uq').on(t.tenantId, t.email),
    index('user_account_employee_idx').on(t.tenantId, t.employeeId),
  ],
);

/** Rollen-Zuweisung an einen Nutzer, Geltungsbereich = Mandant / OE / Team / Projekt. */
export const roleAssignment = sqliteTable(
  'role_assignment',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    userId: text('user_id').notNull(),
    roleId: text('role_id').notNull(),
    /** 'tenant' | 'org_unit' | 'team' | 'project' */
    scope: text('scope').notNull(),
    scopeId: text('scope_id'),
    validFrom: text('valid_from'),
    validUntil: text('valid_until'),
    ...audit(),
  },
  (t) => [index('role_assignment_user_idx').on(t.tenantId, t.userId)],
);
