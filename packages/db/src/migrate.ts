import { notInArray, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { PERMISSIONS } from '@pulse/domain';
import { fileURLToPath } from 'node:url';
import type { Db } from './client';
import { permission, rolePermission, tenant } from './schema/index';
import { convertLegacyAddenda } from './services/addenda';
import { ensureFeeRuleSets, ensureTimeSystemData, ensureTravelRates, syncCostTypes, syncSystemRoles } from './tenant-setup';

export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../migrations', import.meta.url));

/** Migrationen anwenden und Kataloge aus dem Code synchronisieren. Läuft als pulse_owner. */
export async function runMigrations(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  await syncPermissionCatalog(db);
  // 2.2 Kostenrahmen-Vorlage in alle Mandanten übernehmen (Vorlage gilt verbindlich für alle)
  const tenants = await db.select({ id: tenant.id }).from(tenant);
  for (const t of tenants) {
    await syncCostTypes(db, t.id);
    await syncSystemRoles(db, t.id);
    await ensureTimeSystemData(db, t.id);
    // 2.4 Regelwerke des Honorarmoduls (Gerüst)
    await ensureFeeRuleSets(db, t.id);
    await ensureTravelRates(db, t.id);
    // 4.3 Spec-Update 25.11.2026: bestehende Nachträge auf Nachtrag-Ansätze umstellen
    await convertLegacyAddenda(db, t.id);
  }
}

/** 1.4 Rechtekatalog aus @pulse/domain in die globale Tabelle schreiben. */
export async function syncPermissionCatalog(db: Db): Promise<void> {
  const rows = Object.entries(PERMISSIONS).map(([code, p]) => ({ code, label: p.label, groupName: p.group }));
  await db
    .insert(permission)
    .values(rows)
    .onConflictDoUpdate({ target: permission.code, set: { label: sql`excluded.label`, groupName: sql`excluded.group_name` } });
  // Rechte, die es im Code nicht mehr gibt, verschwinden aus Katalog und Rollen.
  const codes = rows.map((r) => r.code);
  await db.delete(rolePermission).where(notInArray(rolePermission.permissionCode, codes));
  await db.delete(permission).where(notInArray(permission.code, codes));
}

/** Setzt die lokale Entwicklungs- bzw. Testdatenbank komplett zurück. Läuft als pulse_owner. */
export async function resetSchema(db: Db): Promise<void> {
  await db.execute(sql.raw('drop schema if exists drizzle cascade'));
  await db.execute(sql.raw('drop schema if exists public cascade'));
  await db.execute(sql.raw('create schema public'));
  await db.execute(sql.raw('grant usage on schema public to pulse_app'));
}
