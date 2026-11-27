/**
 * Kap. 3 Ziele und Forecast – Umsatz, Akquise, Zahlungseingang je Team und Monat.
 */
import { index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';
import { audit, pk } from './common';

export const annualTarget = sqliteTable(
  'annual_target',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    year: integer('year').notNull(),
    scope: text('scope').notNull(), // 'tenant' | 'org_unit' | 'team'
    scopeId: text('scope_id'), // null bei scope=tenant
    revenueCents: integer('revenue_cents').notNull().default(0),
    acquisitionCents: integer('acquisition_cents').notNull().default(0),
    cashInCents: integer('cash_in_cents').notNull().default(0),
    marginPct: integer('margin_pct'), // *100 für zwei Nachkommastellen; z. B. 2000 = 20,00 %
    ...audit(),
  },
  (t) => [
    unique('annual_target_uq').on(t.tenantId, t.year, t.scope, t.scopeId),
    index('annual_target_year_idx').on(t.tenantId, t.year),
  ],
);

export const monthTarget = sqliteTable(
  'month_target',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    yearMonth: text('year_month').notNull(), // 'YYYY-MM'
    scope: text('scope').notNull(),
    scopeId: text('scope_id'),
    revenueCents: integer('revenue_cents').notNull().default(0),
    acquisitionCents: integer('acquisition_cents').notNull().default(0),
    cashInCents: integer('cash_in_cents').notNull().default(0),
    ...audit(),
  },
  (t) => [
    unique('month_target_uq').on(t.tenantId, t.yearMonth, t.scope, t.scopeId),
    index('month_target_month_idx').on(t.tenantId, t.yearMonth),
  ],
);

/** Forecast je Projekt und Monat (Kap. 5.6). */
export const forecastEntry = sqliteTable(
  'forecast_entry',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    projectId: text('project_id').notNull(),
    yearMonth: text('year_month').notNull(),
    revenueCents: integer('revenue_cents').notNull().default(0),
    cashInCents: integer('cash_in_cents').notNull().default(0),
    ...audit(),
  },
  (t) => [
    unique('forecast_entry_uq').on(t.tenantId, t.projectId, t.yearMonth),
    index('forecast_entry_month_idx').on(t.tenantId, t.yearMonth),
  ],
);
