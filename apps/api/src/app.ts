import cookie from '@fastify/cookie';
import type { Db } from '@pulse/db';
import { disabledModuleForApiPath, ForbiddenError, MODULES, resolveModules } from '@pulse/domain';
import Fastify, { type FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { z, ZodError } from 'zod';

// Meldungen der Eingabeprüfung auf Deutsch (11.1)
z.config(z.locales.de());
import type { Config } from './config';
import { HttpError } from './context';
import { serveWeb } from './lib/web-static';
import { absenceRoutes } from './routes/absences';
import { addressRoutes } from './routes/addresses';
import { authRoutes } from './routes/auth';
import { closingRoutes } from './routes/closing';
import { controllingRoutes } from './routes/controlling';
import { costRoutes } from './routes/costs';
import { feeCatalogRoutes } from './routes/fee-catalog';
import { feeRoutes } from './routes/fees';
import { offerRoutes } from './routes/offers';
import { gobdRoutes } from './routes/gobd';
import { subcontractRoutes } from './routes/subcontracts';
import { invoiceRoutes } from './routes/invoices';
import { liquidityRoutes } from './routes/liquidity';
import { meRoutes } from './routes/me';
import { employeeRoutes } from './routes/employees';
import { masterdataRoutes } from './routes/masterdata';
import { organizationRoutes } from './routes/organization';
import { phaseRoutes } from './routes/phases';
import { projectRoutes } from './routes/projects';
import { reportRoutes } from './routes/reports';
import { settingsRoutes } from './routes/settings';
import { targetRoutes } from './routes/targets';
import { timeRoutes } from './routes/time';
import { taskPlanRoutes } from './routes/taskplan';
import { travelRoutes } from './routes/travel';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
export const API_VERSION = pkg.version;

export async function buildApp(opts: { db: Db; config: Config; logger?: boolean }): Promise<FastifyInstance> {
  const { db, config } = opts;
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: true });

  await app.register(cookie, { secret: config.SESSION_SECRET });

  // MVP-Zuschnitt: Routen abgeschalteter Module antworten mit 404 (vor Anmeldung und Rechteprüfung)
  const enabledModules = resolveModules(config.PULSE_MODULES);
  app.addHook('onRoute', (route) => {
    const off = disabledModuleForApiPath(route.url.replace(/^\/api\/v1(?=\/)/, ''), enabledModules);
    if (!off || !route.url.startsWith('/api/v1/')) return;
    const deny = async () => {
      throw new HttpError(404, 'module_disabled', `Das Modul „${MODULES[off].label}“ ist in dieser Installation nicht freigeschaltet.`);
    };
    const existing = route.onRequest ? [route.onRequest].flat() : [];
    route.onRequest = [deny, ...existing];
  });

  // Betrieb: Sicherheits-Header für alle Antworten (11.4); HTTPS terminiert der vorgeschaltete Proxy
  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'same-origin');
  });

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof ZodError) {
      const first = error.issues[0];
      const where = first?.path.length ? ` (${first.path.join('.')})` : '';
      return reply.status(400).send({ error: 'validation', message: first ? `Ungültige Eingabe: ${first.message}${where}` : 'Ungültige Eingabe.', issues: error.issues });
    }
    if (error instanceof ForbiddenError) {
      return reply.status(403).send({ error: 'forbidden', message: 'Dafür fehlt Ihnen die Berechtigung.', permission: error.permission });
    }
    if (error instanceof HttpError) {
      const findings = (error as HttpError & { findings?: unknown }).findings;
      return reply.status(error.statusCode).send({ error: error.code, message: error.message, ...(findings ? { findings } : {}) });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.status(status).send({ error: 'bad_request', message: (error as Error).message });
    }
    req.log.error(error);
    return reply.status(500).send({ error: 'internal', message: 'Interner Fehler.' });
  });

  await app.register(
    async (api) => {
      api.get('/health', async () => ({ ok: true, version: API_VERSION }));
      await api.register(authRoutes, { db, config });
      await api.register(meRoutes, { db, config, version: API_VERSION });
      await api.register(organizationRoutes, { db, config });
      await api.register(employeeRoutes, { db, config });
      await api.register(masterdataRoutes, { db, config });
      await api.register(addressRoutes, { db, config });
      await api.register(settingsRoutes, { db, config });
      await api.register(projectRoutes, { db, config });
      await api.register(phaseRoutes, { db, config });
      await api.register(timeRoutes, { db, config });
      await api.register(absenceRoutes, { db, config });
      await api.register(costRoutes, { db, config });
      await api.register(controllingRoutes, { db, config });
      await api.register(targetRoutes, { db, config });
      await api.register(invoiceRoutes, { db, config });
      await api.register(liquidityRoutes, { db, config });
      await api.register(feeRoutes, { db, config });
      await api.register(feeCatalogRoutes, { db, config });
      await api.register(offerRoutes, { db, config });
      await api.register(gobdRoutes, { db, config });
      await api.register(subcontractRoutes, { db, config });
      await api.register(reportRoutes, { db, config });
      await api.register(travelRoutes, { db, config });
      await api.register(closingRoutes, { db, config });
      await api.register(taskPlanRoutes, { db, config });
    },
    { prefix: '/api/v1' },
  );

  if (config.WEB_DIST) serveWeb(app, config.WEB_DIST);

  return app;
}
