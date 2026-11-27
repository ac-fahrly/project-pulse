/**
 * Worker-Bindings und Umgebungswerte. Jede Phase hängt hier neue Bindings an
 * (D1 in Phase 1, Durable Objects in Phase 2, R2 in Phase 9).
 */
export interface Env {
  ENVIRONMENT: 'dev' | 'preview' | 'production';
  PULSE_MODULES: string; // "mvp" | "all" | "modul,modul,..."
  AUTH_MODE: 'password' | 'dev';

  // Secrets (via `wrangler secret put`):
  SESSION_SECRET?: string;
  SETUP_TOKEN?: string;

  // Bindings (schrittweise ergänzt):
  // DB: D1Database;
  // SESSIONS: DurableObjectNamespace;
  // DOCS: R2Bucket;
}
