import { Hono } from 'hono';
import type { Env } from '../env';

export const health = new Hono<{ Bindings: Env }>();

health.get('/', (c) =>
  c.json({
    status: 'ok',
    service: 'project-pulse-api',
    environment: c.env.ENVIRONMENT,
    modules: c.env.PULSE_MODULES,
    timestamp: new Date().toISOString(),
  }),
);
