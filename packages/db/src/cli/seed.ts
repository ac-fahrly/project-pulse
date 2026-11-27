import { createDb } from '../client';
import { loadRootEnv, requireEnv } from '../env';
import { DEMO_PASSWORD, DEMO_USERS, seedDemo } from '../seed/demo';

loadRootEnv();
if (process.env.NODE_ENV === 'production') throw new Error('Demo-Daten sind im Produktionsbetrieb gesperrt.');
const handle = createDb(requireEnv('DATABASE_OWNER_URL'), 1);
try {
  await seedDemo(handle.db);
  console.log(`Demo-Mandanten angelegt. Anmeldung: ${DEMO_USERS.map((u) => u.shortcode).join(', ')} / Passwort „${DEMO_PASSWORD}“`);
} finally {
  await handle.close();
}
