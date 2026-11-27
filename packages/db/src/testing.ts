/** Hilfen für Tests in db und api: Testdatenbank neu aufsetzen (Migrationen + Demo-Seed). */
import { createDb } from './client';
import { loadRootEnv, requireEnv } from './env';
import { resetSchema, runMigrations } from './migrate';
import { seedDemo } from './seed/demo';

export async function setupTestDatabase(): Promise<void> {
  loadRootEnv();
  const url = requireEnv('TEST_DATABASE_OWNER_URL');
  if (!url.includes('_test')) throw new Error('TEST_DATABASE_OWNER_URL muss auf eine *_test-Datenbank zeigen.');
  const handle = createDb(url, 1);
  try {
    await resetSchema(handle.db);
    await runMigrations(handle.db);
    await seedDemo(handle.db);
  } finally {
    await handle.close();
  }
}
