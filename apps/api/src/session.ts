/**
 * Sitzung als signiertes, httpOnly-Cookie (Nutzer + aktiver Mandant).
 * Automatische Abmeldung nach Leerlauf (11.4): Ablauf wird bei jeder Anfrage verlängert.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from './config';

export const SESSION_COOKIE = 'pulse_session';

export interface SessionData {
  uid: string;
  tid: string | null;
  exp: number;
}

export function readSession(req: FastifyRequest, now = Date.now()): SessionData | null {
  const raw = req.cookies[SESSION_COOKIE];
  if (!raw) return null;
  const unsigned = req.unsignCookie(raw);
  if (!unsigned.valid || !unsigned.value) return null;
  try {
    const data = JSON.parse(Buffer.from(unsigned.value, 'base64url').toString('utf8')) as SessionData;
    if (typeof data.uid !== 'string' || typeof data.exp !== 'number' || data.exp < now) return null;
    return data;
  } catch {
    return null;
  }
}

export function writeSession(reply: FastifyReply, config: Config, data: { uid: string; tid: string | null }): void {
  const exp = Date.now() + config.SESSION_IDLE_MINUTES * 60_000;
  const value = Buffer.from(JSON.stringify({ ...data, exp } satisfies SessionData)).toString('base64url');
  reply.setCookie(SESSION_COOKIE, value, {
    signed: true,
    httpOnly: true,
    sameSite: 'lax',
    secure: config.NODE_ENV === 'production',
    path: '/',
    maxAge: config.SESSION_IDLE_MINUTES * 60,
  });
}

export function clearSession(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}
