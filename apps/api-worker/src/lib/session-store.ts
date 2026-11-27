/**
 * SessionStore – Durable Object für Sessions UND Login-Throttle.
 *
 * Session: Schlüssel = session id (random 32 Byte base64url).
 *   Wert = { userId, tenantId, createdAt, lastSeen }
 *
 * Throttle: Schlüssel = `throttle:<ip>` oder `throttle:<tenant>:<shortcode>`.
 *   Wert = { attempts, blockedUntil }. 5 Fehlversuche je Kennung/IP in 15 min, 20 je IP.
 *
 * Alle Methoden sind strong-consistent (Durable Object).
 */
import type { TenantCtx } from '@pulse/db-d1';

export interface SessionRecord {
  id: string;
  userId: string;
  tenantId: string;
  createdAt: string;
  lastSeen: string;
}

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 h Inaktivität
const THROTTLE_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS_SHORTCODE = 5;
const MAX_ATTEMPTS_IP = 20;

export class SessionStore {
  private state: DurableObjectState;
  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const op = url.pathname.slice(1);
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
    switch (op) {
      case 'create':
        return this.create(body as { userId: string; tenantId: string });
      case 'get':
        return this.get(body as { id: string });
      case 'destroy':
        return this.destroy(body as { id: string });
      case 'throttle-check':
        return this.throttleCheck(body as { key: string; kind: 'shortcode' | 'ip' });
      case 'throttle-note-fail':
        return this.throttleNoteFail(body as { key: string; kind: 'shortcode' | 'ip' });
      case 'throttle-reset':
        return this.throttleReset(body as { key: string });
      default:
        return new Response(JSON.stringify({ error: 'unknown_op', op }), { status: 404 });
    }
  }

  private async create(body: { userId: string; tenantId: string }): Promise<Response> {
    const id = toB64Url(crypto.getRandomValues(new Uint8Array(32)));
    const now = new Date().toISOString();
    const rec: SessionRecord = { id, userId: body.userId, tenantId: body.tenantId, createdAt: now, lastSeen: now };
    await this.state.storage.put(`s:${id}`, rec);
    return json(rec);
  }

  private async get(body: { id: string }): Promise<Response> {
    const rec = await this.state.storage.get<SessionRecord>(`s:${body.id}`);
    if (!rec) return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
    const age = Date.now() - new Date(rec.lastSeen).getTime();
    if (age > SESSION_TTL_MS) {
      await this.state.storage.delete(`s:${body.id}`);
      return new Response(JSON.stringify({ error: 'expired' }), { status: 401 });
    }
    rec.lastSeen = new Date().toISOString();
    await this.state.storage.put(`s:${body.id}`, rec);
    return json(rec);
  }

  private async destroy(body: { id: string }): Promise<Response> {
    await this.state.storage.delete(`s:${body.id}`);
    return json({ ok: true });
  }

  private async throttleCheck(body: { key: string; kind: 'shortcode' | 'ip' }): Promise<Response> {
    const t = await this.state.storage.get<{ attempts: number; windowStart: number; blockedUntil: number | null }>(`t:${body.key}`);
    if (t?.blockedUntil && t.blockedUntil > Date.now()) {
      return json({ blocked: true, retryAfterMs: t.blockedUntil - Date.now() });
    }
    return json({ blocked: false });
  }

  private async throttleNoteFail(body: { key: string; kind: 'shortcode' | 'ip' }): Promise<Response> {
    const max = body.kind === 'shortcode' ? MAX_ATTEMPTS_SHORTCODE : MAX_ATTEMPTS_IP;
    const now = Date.now();
    const cur = await this.state.storage.get<{ attempts: number; windowStart: number; blockedUntil: number | null }>(`t:${body.key}`);
    const inWindow = cur && now - cur.windowStart < THROTTLE_WINDOW_MS;
    const next = inWindow
      ? { attempts: cur.attempts + 1, windowStart: cur.windowStart, blockedUntil: cur.blockedUntil }
      : { attempts: 1, windowStart: now, blockedUntil: null as number | null };
    if (next.attempts >= max) next.blockedUntil = now + THROTTLE_WINDOW_MS;
    await this.state.storage.put(`t:${body.key}`, next);
    return json(next);
  }

  private async throttleReset(body: { key: string }): Promise<Response> {
    await this.state.storage.delete(`t:${body.key}`);
    return json({ ok: true });
  }
}

function toB64Url(buf: Uint8Array): string {
  return btoa(String.fromCharCode(...buf)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

/** RPC-Helper für Routen. */
export function sessionStoreStub(ns: DurableObjectNamespace): {
  create(userId: string, tenantId: string): Promise<SessionRecord>;
  get(id: string): Promise<SessionRecord | null>;
  destroy(id: string): Promise<void>;
  throttleCheck(key: string, kind: 'shortcode' | 'ip'): Promise<{ blocked: boolean; retryAfterMs?: number }>;
  throttleNoteFail(key: string, kind: 'shortcode' | 'ip'): Promise<void>;
  throttleReset(key: string): Promise<void>;
} {
  // Ein einziger DO-Instance-Name "main" – reicht für MVP (ein Mandant, mittlere Last).
  const stub = ns.get(ns.idFromName('main'));
  const call = async (op: string, body: unknown) => {
    const res = await stub.fetch(`http://do/${op}`, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    });
    return res;
  };
  return {
    async create(userId, tenantId) {
      const r = await call('create', { userId, tenantId });
      return (await r.json()) as SessionRecord;
    },
    async get(id) {
      const r = await call('get', { id });
      if (r.status !== 200) return null;
      return (await r.json()) as SessionRecord;
    },
    async destroy(id) {
      await call('destroy', { id });
    },
    async throttleCheck(key, kind) {
      const r = await call('throttle-check', { key, kind });
      return (await r.json()) as { blocked: boolean; retryAfterMs?: number };
    },
    async throttleNoteFail(key, kind) {
      await call('throttle-note-fail', { key, kind });
    },
    async throttleReset(key) {
      await call('throttle-reset', { key });
    },
  };
}

/** Request-Kontext Helper. */
export function buildCtx(session: SessionRecord | null, permissions: readonly string[]): TenantCtx | null {
  if (!session) return null;
  return { userId: session.userId, tenantId: session.tenantId, permissions };
}
