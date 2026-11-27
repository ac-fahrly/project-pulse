/**
 * Kap. 2.3 Adressen – Firmen und Personen, mit Rollen je Projekt (4a).
 */
import { index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';
import { audit, pk } from './common';

export const address = sqliteTable(
  'address',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    kind: text('kind').notNull(), // 'company' | 'person'
    name: text('name').notNull(),
    name2: text('name2'),
    street: text('street'),
    postalCode: text('postal_code'),
    city: text('city'),
    country: text('country').notNull().default('DE'),
    email: text('email'),
    phone: text('phone'),
    vatId: text('vat_id'),
    notes: text('notes'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    ...audit(),
  },
  (t) => [
    unique('address_tenant_id_uq').on(t.tenantId, t.id),
    index('address_name_idx').on(t.tenantId, t.name),
  ],
);

/** Rollen einer Adresse an einem Projekt (Auftraggeber, Rechnungsempfänger, Bauherr …). */
export const projectAddressRole = sqliteTable(
  'project_address_role',
  {
    id: pk(),
    tenantId: text('tenant_id').notNull(),
    projectId: text('project_id').notNull(),
    addressId: text('address_id').notNull(),
    role: text('role').notNull(),
    ...audit(),
  },
  (t) => [
    unique('project_address_role_uq').on(t.tenantId, t.projectId, t.addressId, t.role),
    index('project_address_role_project_idx').on(t.tenantId, t.projectId),
  ],
);
