/**
 * Tenant-Kontext – Ersatz für Postgres RLS auf D1.
 *
 * Grundregel: jeder Lese- und Schreibzugriff auf eine Tabelle mit `tenant_id` muss
 * `eq(table.tenantId, ctx.tenantId)` in `.where()` tragen. Für Schreibzugriffe setzt
 * der Code `tenantId: ctx.tenantId`. Ohne Mandanten im Context verweigern die Routen
 * den Dienst (Middleware).
 *
 * Diese Disziplin ist das einzige, was Mandanten trennt – auf D1 gibt es keine
 * RLS-Rückfalllinie. Deshalb hat jede Tabelle mit tenant_id einen Integrationstest
 * (packages/db-d1/test, folgt), der prüft: andere Mandanten sehen 0 Zeilen.
 */
import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from './schema';

export type Schema = typeof schema;

export interface TenantCtx {
  tenantId: string;
  userId: string | null;
  permissions: readonly string[];
}

export type D1Db = DrizzleD1Database<Schema>;

export function connect(d1: D1Database): D1Db {
  return drizzle(d1, { schema });
}

/** Tabellen mit tenant_id – Caller muss filtern. Verwendung z. B. in Tests oder Lint-Regeln. */
export const TENANT_TABLES: ReadonlySet<string> = new Set([
  'role', 'role_permission', 'user_account', 'role_assignment',
  'org_unit', 'team', 'employee', 'employee_team_period', 'employee_fte_period', 'team_leader_assignment',
  'address', 'project_address_role',
  'project', 'project_lead_period', 'project_placement', 'phase', 'phase_progress',
  'task_plan_task', 'task_plan_note',
  'absence_type', 'absence',
  'invoice_out', 'invoice_line', 'payment',
  'annual_target', 'month_target', 'forecast_entry',
]);
