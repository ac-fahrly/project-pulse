/**
 * Modul-Gate: bestimmte Pfade sind nur mit passendem Modul im `PULSE_MODULES` erreichbar.
 * MVP-Zuschnitt siehe CLAUDE.md ("mvp"). Mit `all` sind alle Module aktiv.
 */
import type { MiddlewareHandler } from 'hono';
import type { Env } from '../env';

const MVP_MODULES = new Set([
  'core', 'organization', 'employees', 'addresses',
  'projects', 'phases', 'taskplan',
  'targets', 'forecast', 'control', 'dashboard',
  'absences',
  'invoices-out', 'open-items',
  'settings',
]);

/** Prüft, ob ein Modul aktiv ist. */
export function moduleActive(env: Env, moduleId: string): boolean {
  const spec = (env.PULSE_MODULES || 'mvp').toLowerCase();
  if (spec === 'all') return true;
  if (spec === 'mvp') return MVP_MODULES.has(moduleId);
  return spec.split(',').map((s) => s.trim()).includes(moduleId);
}

export function moduleGate(moduleId: string): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    if (!moduleActive(c.env, moduleId)) return c.json({ error: 'module_disabled', module: moduleId }, 404);
    await next();
  };
}
