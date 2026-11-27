/**
 * Globale Tabellen (ohne Mandant, 1.5.1): Mandanten, Nutzerkonten, Mitgliedschaften, Rechtekatalog, zentrale Vorlagen.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { pk } from './common';

/** 1.1 Mandant. group_id verweist später (Phase 8, 1.5.3) auf tenant_group. */
export const tenant = pgTable('tenant', {
  id: pk(),
  name: text('name').notNull(),
  groupId: uuid('group_id'),
  country: text('country').notNull().default('DE'),
  region: text('region'),
  isDemo: boolean('is_demo').notNull().default(false),
  /** 11.2: erstes Wirtschaftsjahr – später nicht mehr änderbar. */
  firstFiscalYear: integer('first_fiscal_year'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 1.5.2 Nutzerkonto – ein Login für alle Firmen. */
export const userAccount = pgTable('user_account', {
  id: pk(),
  oidcSubject: text('oidc_subject').unique(),
  email: text('email'),
  displayName: text('display_name').notNull(),
  /** 11.1 Anmeldeseite: Auswahl des Nutzerkürzels. */
  loginShortcode: text('login_shortcode').notNull().unique(),
  /** Nur Dev-Login (lokal); produktiv authentifiziert der OIDC-Dienst. */
  devPasswordHash: text('dev_password_hash'),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 1.5.2 Mitgliedschaft Nutzer + Mandant. RLS: eigener Nutzer oder aktiver Mandant. */
export const tenantMembership = pgTable(
  'tenant_membership',
  {
    id: pk(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => userAccount.id, { onDelete: 'cascade' }),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('tenant_membership_tenant_user_uq').on(t.tenantId, t.userId), unique('tenant_membership_tenant_id_uq').on(t.tenantId, t.id)],
);

/** 1.4 Rechtekatalog (aus @pulse/domain PERMISSIONS). */
export const permission = pgTable('permission', {
  code: text('code').primaryKey(),
  label: text('label').notNull(),
  groupName: text('group_name').notNull(),
});

/** 11.1 Gespeicherte Ansicht je Nutzer. RLS: nur eigener Nutzer. */
export const userPreference = pgTable('user_preference', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => userAccount.id, { onDelete: 'cascade' }),
  lastTenantId: uuid('last_tenant_id').references(() => tenant.id, { onDelete: 'set null' }),
  lastRoute: text('last_route'),
  sidebarCollapsed: boolean('sidebar_collapsed').notNull().default(false),
  sidebarOpenGroup: text('sidebar_open_group'),
  theme: text('theme').notNull().default('system'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [check('user_preference_theme_ck', sql`${t.theme} in ('light','dark','system')`)]);

/** 2.2/2.4 Kostenrahmen-Vorlage nach PeP-7, verbindlich für alle Mandanten. */
export const costTypeTemplate = pgTable('cost_type_template', {
  number: integer('number').primaryKey(),
  name: text('name').notNull(),
  parentNumber: integer('parent_number'),
  kpiType: text('kpi_type').notNull(),
  isImputed: boolean('is_imputed').notNull().default(false),
  isPassThrough: boolean('is_pass_through').notNull().default(false),
  /** Nicht im Stundensatz (8.1): Fremdleister, durchlaufende Posten, Leistungen. */
  excludedFromRate: boolean('excluded_from_rate').notNull().default(false),
  note: text('note'),
});

