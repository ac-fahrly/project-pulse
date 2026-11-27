import { createDb, loadRootEnv } from '@pulse/db';
import { buildApp } from './app';
import { loadConfig } from './config';

loadRootEnv();
const config = loadConfig();
const { db, close } = createDb(config.DATABASE_URL);
const app = await buildApp({ db, config, logger: true });

const shutdown = async () => {
  await app.close();
  await close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.API_PORT, host: config.HOST });
