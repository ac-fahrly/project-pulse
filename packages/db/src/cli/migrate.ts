import { createDb } from '../client';
import { loadRootEnv, requireEnv } from '../env';
import { runMigrations } from '../migrate';

loadRootEnv();
const handle = createDb(requireEnv('DATABASE_OWNER_URL'), 1);
try {
  await runMigrations(handle.db);
  console.log('Migrationen angewendet.');
} finally {
  await handle.close();
}
