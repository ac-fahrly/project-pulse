/**
 * ProjectPulse API – Cloudflare Workers (Phase 0: Health only).
 * Hono als Router, Zod für Validierung. Weitere Routen folgen phasenweise.
 * Dokumentation der Zielarchitektur: docs/cloudflare-rewrite.md
 */
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import type { Env } from './env';
import { health } from './routes/health';

const app = new Hono<{ Bindings: Env }>().basePath('/api/v1');

app.use('*', logger());
app.use('*', cors({
  origin: (origin) => origin, // in Phase 10: Liste der zulässigen Pages-Domains
  credentials: true,
}));

app.route('/health', health);

app.notFound((c) => c.json({ error: 'not_found', path: c.req.path }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'internal', message: err.message }, 500);
});

export default app;
