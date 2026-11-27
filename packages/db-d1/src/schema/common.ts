/**
 * Gemeinsame Spalten für alle Tabellen.
 * SQLite-Mapping: UUID v7 als text, Zeitstempel als ISO-8601 text, Geld als integer (Cent).
 * Audit-Spalten werden in jedem Service beim Insert/Update gesetzt (keine DB-Trigger auf D1).
 */
import { sql } from 'drizzle-orm';
import { integer, text } from 'drizzle-orm/sqlite-core';

export const pk = () => text('id').primaryKey();

export const audit = () => ({
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
  createdBy: text('created_by'),
  updatedBy: text('updated_by'),
});

export const activeFlag = () => integer('active', { mode: 'boolean' }).notNull().default(true);
