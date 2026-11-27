/**
 * ProjectPulse API – Cloudflare Worker.
 * Zielarchitektur: docs/cloudflare-rewrite.md.
 */
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import type { TenantCtx } from '@pulse/db-d1';
import type { Env } from './env';
import { sessionMiddleware } from './lib/auth';
import { moduleGate } from './lib/modules';
import { absences } from './routes/absences';
import { addresses } from './routes/addresses';
import { auth } from './routes/auth-routes';
import { employees } from './routes/employees';
import { health } from './routes/health';
import { invoices } from './routes/invoices';
import { me } from './routes/me';
import { organization } from './routes/organization';
import { projects } from './routes/projects';
import { setup } from './routes/setup';
import { targets } from './routes/targets';

export { SessionStore } from './lib/session-store';

type V = { Variables: { ctx: TenantCtx | null } };

const app = new Hono<{ Bindings: Env } & V>().basePath('/api/v1');

app.use('*', logger());
app.use('*', cors({
  origin: (origin) => origin, // Phase 10: Allowlist der Pages-Domains
  credentials: true,
}));

app.route('/health', health);
app.route('/setup', setup);
app.route('/auth', auth);

// Ab hier: Session lesen, dann nach Modul und Rechten gestaffelt.
app.use('*', sessionMiddleware);

app.route('/me', me);
app.use('/organization/*', moduleGate('organization'));
app.route('/organization', organization);
app.use('/employees/*', moduleGate('employees'));
app.route('/employees', employees);
app.use('/addresses/*', moduleGate('addresses'));
app.route('/addresses', addresses);
app.use('/projects/*', moduleGate('projects'));
app.route('/projects', projects);
app.use('/absences/*', moduleGate('absences'));
app.route('/absences', absences);
app.use('/invoices-out/*', moduleGate('invoices-out'));
app.route('/invoices-out', invoices);
app.use('/targets/*', moduleGate('targets'));
app.route('/targets', targets);

app.notFound((c) => c.json({ error: 'not_found', path: c.req.path }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'internal', message: err.message }, 500);
});

export default app;
