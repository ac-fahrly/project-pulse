/** Setzt die lokale Datenbank zurück: Schema neu, Migrationen, Demo-Seed. Nie in Produktion. */
import { createDb } from '../client';
import { loadRootEnv, requireEnv } from '../env';
import { resetSchema, runMigrations } from '../migrate';
import { seedDemo } from '../seed/demo';

loadRootEnv();
if (process.env.NODE_ENV === 'production') throw new Error('db:reset ist in Produktion gesperrt.');
const url = requireEnv('DATABASE_OWNER_URL');
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) throw new Error('db:reset läuft nur gegen eine lokale Datenbank.');
const handle = createDb(url, 1);
try {
  await resetSchema(handle.db);
  await runMigrations(handle.db);
  await seedDemo(handle.db);
  console.log('Datenbank zurückgesetzt, migriert und mit Demo-Daten befüllt.');
} finally {
  await handle.close();
}
