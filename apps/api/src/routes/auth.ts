/**
 * Anmeldung (1.5.2, 11.1): lokal Dev-Login mit Nutzerkürzel + Passwort; im Betrieb Passwort-Anmeldung mit Kennung
 * (Kürzel oder E-Mail) oder OpenID Connect. Ersteinrichtung einer leeren Installation (Betrieb ohne Demodaten).
 */
import { hashPassword, schema, SetupDoneError, setupFirstTenant, setupRequired, verifyPassword, withContext, type Db } from '@pulse/db';
import { HOLIDAY_REGIONS } from '@pulse/domain';
import { timingSafeEqual } from 'node:crypto';
import { and, asc, eq, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { HttpError, todayBerlin } from '../context';
import { LoginThrottle } from '../lib/login-throttle';
import { zPassword } from '../lib/validation';
import { createOidcFlow } from '../oidc';
import { clearSession, writeSession } from '../session';

const OIDC_FLOW_COOKIE = 'pulse_oidc';

/** Wählt den Start-Mandanten: zuletzt genutzter, sonst der erste (alphabetisch). */
async function pickTenant(db: Db, userId: string): Promise<string | null> {
  return withContext(db, { userId, tenantId: null }, async (tx) => {
    const memberships = await tx
      .select({ tenantId: schema.tenantMembership.tenantId, name: schema.tenant.name })
      .from(schema.tenantMembership)
      .innerJoin(schema.tenant, eq(schema.tenant.id, schema.tenantMembership.tenantId))
      .where(and(eq(schema.tenantMembership.userId, userId), eq(schema.tenantMembership.active, true)))
      .orderBy(asc(schema.tenant.name));
    const [pref] = await tx
      .select({ lastTenantId: schema.userPreference.lastTenantId })
      .from(schema.userPreference)
      .where(eq(schema.userPreference.userId, userId));
    const last = memberships.find((m) => m.tenantId === pref?.lastTenantId);
    return (last ?? memberships[0])?.tenantId ?? null;
  });
}

async function startSession(db: Db, config: Config, reply: FastifyReply, userId: string): Promise<void> {
  const tenantId = await pickTenant(db, userId);
  if (!tenantId) throw new HttpError(403, 'no_membership', 'Für dieses Konto ist keine Firma freigeschaltet.');
  writeSession(reply, config, { uid: userId, tid: tenantId });
}

const LoginBody = z.object({
  login: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(200),
});

const SetupBody = z
  .object({
    setupToken: z.string().min(1).max(200),
    company: z
      .object({
        name: z.string().trim().min(2).max(200),
        street: z.string().trim().max(200).nullable().optional(),
        postalCode: z.string().trim().max(20).nullable().optional(),
        city: z.string().trim().max(100).nullable().optional(),
        region: z.string().refine((r) => (HOLIDAY_REGIONS.DE ?? []).some((x) => x.code === r), 'Bitte ein Bundesland wählen.'),
        firstFiscalYear: z.number().int().min(2000).max(2100),
      })
      .strict(),
    admin: z
      .object({
        firstName: z.string().trim().min(1).max(100),
        lastName: z.string().trim().min(1).max(100),
        shortcode: z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9]+$/, 'Nur Buchstaben und Ziffern.'),
        email: z.email('Bitte eine gültige E-Mail-Adresse.').max(200),
        password: zPassword,
      })
      .strict(),
  })
  .strict();

/** Vergleich in konstanter Zeit (Einrichtungscode) */
function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// Hash eines Zufallspassworts: gleiche Rechenzeit, wenn die Kennung unbekannt ist
let dummyHash: Promise<string> | null = null;

const DevLoginBody = z.object({
  shortcode: z.string().trim().min(1).max(20),
  password: z.string().min(1).max(200),
});

export async function authRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  const { db, config } = opts;

  const throttle = new LoginThrottle();

  app.get('/auth/config', async () => {
    if (config.AUTH_MODE === 'oidc') return { mode: 'oidc' as const };
    if (config.AUTH_MODE === 'password') {
      return { mode: 'password' as const, setupRequired: await setupRequired(db), setupEnabled: !!config.SETUP_TOKEN };
    }
    // 11.1: Anmeldeseite mit Auswahl des Nutzerkürzels (nur im Dev-Login)
    const users = await db
      .select({ shortcode: schema.userAccount.loginShortcode, displayName: schema.userAccount.displayName })
      .from(schema.userAccount)
      .where(eq(schema.userAccount.active, true))
      .orderBy(asc(schema.userAccount.loginShortcode));
    return { mode: 'dev' as const, users };
  });

  app.post('/auth/dev-login', async (req, reply) => {
    if (config.AUTH_MODE !== 'dev') throw new HttpError(404, 'not_found', 'Nicht verfügbar.');
    const body = DevLoginBody.parse(req.body);
    const [user] = await db
      .select()
      .from(schema.userAccount)
      .where(and(eq(schema.userAccount.loginShortcode, body.shortcode.toUpperCase()), eq(schema.userAccount.active, true)));
    const ok = user ? await verifyPassword(body.password, user.devPasswordHash) : false;
    if (!user || !ok) throw new HttpError(401, 'invalid_credentials', 'Kürzel oder Passwort ist falsch.');
    await startSession(db, config, reply, user.id);
    return { ok: true };
  });

  /** Anmeldung mit Kennung (Login-Kürzel oder E-Mail) und Passwort; Sperre nach Fehlversuchen. */
  app.post('/auth/login', async (req, reply) => {
    if (config.AUTH_MODE !== 'password') throw new HttpError(404, 'not_found', 'Nicht verfügbar.');
    const body = LoginBody.parse(req.body);
    const blocked = throttle.blockedMinutes(req.ip, body.login);
    if (blocked) throw new HttpError(429, 'too_many_attempts', `Zu viele Fehlversuche. Bitte in ${blocked} Minuten erneut versuchen.`);
    const login = body.login.trim();
    const candidates = await db
      .select()
      .from(schema.userAccount)
      .where(and(eq(schema.userAccount.active, true), or(eq(schema.userAccount.loginShortcode, login.toUpperCase()), sql`lower(${schema.userAccount.email}) = ${login.toLowerCase()}`)));
    // Kürzel geht vor; eine E-Mail zählt nur, wenn sie eindeutig ist
    const user = candidates.find((u) => u.loginShortcode === login.toUpperCase()) ?? (candidates.length === 1 ? candidates[0] : undefined);
    dummyHash ??= hashPassword(Math.random().toString(36));
    const ok = await verifyPassword(body.password, user?.devPasswordHash ?? (await dummyHash));
    if (!user || !ok) {
      throttle.fail(req.ip, body.login);
      throw new HttpError(401, 'invalid_credentials', 'Kennung oder Passwort ist falsch.');
    }
    throttle.succeed(req.ip, body.login);
    await startSession(db, config, reply, user.id);
    return { ok: true };
  });

  /** Ersteinrichtung: erste Firma und erster Zugang (Geschäftsführung); nur bei leerer Installation mit Einrichtungscode. */
  app.post('/setup', async (req, reply) => {
    if (config.AUTH_MODE !== 'password' || !config.SETUP_TOKEN) throw new HttpError(404, 'not_found', 'Die Einrichtung im Browser ist nicht freigeschaltet.');
    const body = SetupBody.parse(req.body);
    const blocked = throttle.blockedMinutes(req.ip, '#setup');
    if (blocked) throw new HttpError(429, 'too_many_attempts', `Zu viele Fehlversuche. Bitte in ${blocked} Minuten erneut versuchen.`);
    if (!sameSecret(body.setupToken, config.SETUP_TOKEN)) {
      throttle.fail(req.ip, '#setup');
      throw new HttpError(403, 'invalid_setup_token', 'Der Einrichtungscode ist falsch.');
    }
    if (!(await setupRequired(db))) throw new HttpError(409, 'setup_done', 'Die Installation ist bereits eingerichtet.');
    try {
      const { userId } = await setupFirstTenant(db, {
        company: body.company,
        admin: { ...body.admin, shortcode: body.admin.shortcode.toUpperCase(), email: body.admin.email.toLowerCase(), passwordHash: await hashPassword(body.admin.password) },
        today: todayBerlin(),
      });
      await startSession(db, config, reply, userId);
    } catch (err) {
      if (err instanceof SetupDoneError) throw new HttpError(409, 'setup_done', err.message);
      throw err;
    }
    return { ok: true };
  });

  if (config.AUTH_MODE === 'oidc') {
    const flow = createOidcFlow(config);

    app.get('/auth/oidc/login', async (_req, reply) => {
      const { url, state, codeVerifier } = await flow.authorizationUrl();
      reply.setCookie(OIDC_FLOW_COOKIE, JSON.stringify({ state, codeVerifier }), {
        signed: true,
        httpOnly: true,
        sameSite: 'lax',
        secure: config.NODE_ENV === 'production',
        path: '/',
        maxAge: 600,
      });
      return reply.redirect(url);
    });

    app.get('/auth/oidc/callback', async (req, reply) => {
      const raw = req.cookies[OIDC_FLOW_COOKIE];
      const unsigned = raw ? req.unsignCookie(raw) : null;
      if (!unsigned?.valid || !unsigned.value) throw new HttpError(400, 'oidc_state', 'Anmeldung abgelaufen. Bitte erneut versuchen.');
      const expected = JSON.parse(unsigned.value) as { state: string; codeVerifier: string };
      const callbackUrl = new URL(config.OIDC_REDIRECT_URI!);
      callbackUrl.search = new URL(req.url, 'http://localhost').search;
      const { subject } = await flow.callback(callbackUrl, expected);
      reply.clearCookie(OIDC_FLOW_COOKIE, { path: '/' });
      const [user] = await db
        .select({ id: schema.userAccount.id })
        .from(schema.userAccount)
        .where(and(eq(schema.userAccount.oidcSubject, subject), eq(schema.userAccount.active, true)));
      if (!user) return reply.redirect('/anmelden?fehler=unbekannt');
      try {
        await startSession(db, config, reply, user.id);
      } catch {
        return reply.redirect('/anmelden?fehler=keine-firma');
      }
      return reply.redirect('/');
    });
  }

  app.post('/auth/logout', async (_req, reply) => {
    clearSession(reply);
    return { ok: true };
  });
}
