/**
 * Worker-Bindings und Umgebungswerte. Weitere Bindings werden pro Phase ergänzt.
 */
export interface Env {
  ENVIRONMENT: 'dev' | 'preview' | 'production';
  PULSE_MODULES: string; // "mvp" | "all" | "modul,modul,..."
  AUTH_MODE: 'password' | 'dev';

  // Secrets (via `wrangler secret put`):
  SESSION_SECRET?: string;
  SETUP_TOKEN?: string;

  // Bindings:
  DB: D1Database;
  SESSIONS: DurableObjectNamespace;
  // R2 (Phase 9, MVP übersprungen):
  // DOCS: R2Bucket;
}
