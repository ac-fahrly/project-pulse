/**
 * Anmeldung und Abmeldung. Passwort-Modus (MVP); OIDC später.
 */
import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { connect, userAccount } from '@pulse/db-d1';
import type { Env } from '../env';
import { SESSION_COOKIE } from '../lib/auth';
import { verifyPassword } from '../lib/password';
import { sessionStoreStub } from '../lib/session-store';

export const auth = new Hono<{ Bindings: Env }>();

const LoginBody = z.object({
  shortcode: z.string().min(1).max(100), // Kürzel oder E-Mail
  password: z.string().min(1),
});

auth.post('/login', async (c) => {
  const parsed = LoginBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid' }, 400);
  const { shortcode, password } = parsed.data;
  const ip = c.req.header('cf-connecting-ip') ?? 'unknown';
  const store = sessionStoreStub(c.env.SESSIONS);

  const ipCheck = await store.throttleCheck(`ip:${ip}`, 'ip');
  if (ipCheck.blocked) return c.json({ error: 'throttled', retryAfterMs: ipCheck.retryAfterMs }, 429);
  const codeCheck = await store.throttleCheck(`code:${shortcode}`, 'shortcode');
  if (codeCheck.blocked) return c.json({ error: 'throttled', retryAfterMs: codeCheck.retryAfterMs }, 429);

  const db = connect(c.env.DB);
  const isEmail = shortcode.includes('@');
  const [row] = await db
    .select()
    .from(userAccount)
    .where(
      and(
        eq(userAccount.isLocked, false),
        isEmail ? eq(userAccount.email, shortcode) : eq(userAccount.shortcode, shortcode),
      ),
    )
    .limit(1);

  const ok = row?.passwordHash ? await verifyPassword(password, row.passwordHash) : false;
  if (!ok || !row) {
    await store.throttleNoteFail(`ip:${ip}`, 'ip');
    await store.throttleNoteFail(`code:${shortcode}`, 'shortcode');
    return c.json({ error: 'bad_credentials' }, 401);
  }

  await store.throttleReset(`code:${shortcode}`);
  const session = await store.create(row.id, row.tenantId);
  await db
    .update(userAccount)
    .set({ lastLoginAt: new Date().toISOString() })
    .where(eq(userAccount.id, row.id));

  setCookie(c, SESSION_COOKIE, session.id, {
    httpOnly: true,
    secure: c.env.ENVIRONMENT !== 'dev',
    sameSite: 'lax',
    path: '/',
    maxAge: 8 * 60 * 60,
  });
  return c.json({ ok: true });
});

auth.post('/logout', async (c) => {
  const sid = c.req.header('cookie')?.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`))?.[1];
  if (sid) {
    const store = sessionStoreStub(c.env.SESSIONS);
    await store.destroy(sid);
  }
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});
