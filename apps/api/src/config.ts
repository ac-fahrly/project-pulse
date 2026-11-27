import { resolveModules } from '@pulse/domain';
import { z } from 'zod';

const ConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().default(3101),
    /** Adresse, an die der Server bindet (Docker/Server: 0.0.0.0) */
    HOST: z.string().default('127.0.0.1'),
    DATABASE_URL: z.string().min(1),
    SESSION_SECRET: z.string().min(32, 'SESSION_SECRET muss mindestens 32 Zeichen haben'),
    SESSION_IDLE_MINUTES: z.coerce.number().int().positive().default(480),
    /** dev: Kürzelauswahl + Demo-Passwort (nur lokal); password: Kennung + Passwort (Betrieb); oidc: zentraler Login-Dienst (1.5.2) */
    AUTH_MODE: z.enum(['dev', 'password', 'oidc']).default('dev'),
    /** Einrichtungscode für die Ersteinrichtung einer leeren Installation (leer = Einrichtung im Browser gesperrt) */
    SETUP_TOKEN: z.string().optional(),
    /** Gebaute Oberfläche (apps/web/dist), die der Server mit ausliefert; leer = nur API */
    WEB_DIST: z.string().optional(),
    OIDC_ISSUER: z.string().optional(),
    OIDC_CLIENT_ID: z.string().optional(),
    OIDC_CLIENT_SECRET: z.string().optional(),
    OIDC_REDIRECT_URI: z.string().optional(),
    /** Aktive Module (MVP-Zuschnitt): mvp, all oder kommagetrennte Modul-ids, siehe packages/domain/src/modules */
    PULSE_MODULES: z.string().default('mvp'),
  })
  .superRefine((c, ctx) => {
    try {
      resolveModules(c.PULSE_MODULES);
    } catch (e) {
      ctx.addIssue({ code: 'custom', path: ['PULSE_MODULES'], message: (e as Error).message });
    }
    if (c.AUTH_MODE === 'oidc') {
      for (const key of ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_REDIRECT_URI'] as const) {
        if (!c[key]) ctx.addIssue({ code: 'custom', path: [key], message: `${key} ist bei AUTH_MODE=oidc Pflicht` });
      }
    }
    if (c.NODE_ENV === 'production' && c.AUTH_MODE === 'dev') {
      ctx.addIssue({ code: 'custom', path: ['AUTH_MODE'], message: 'Der Dev-Login ist in Produktion nicht erlaubt' });
    }
    if (c.NODE_ENV === 'production' && /dev-only|change-me/i.test(c.SESSION_SECRET)) {
      ctx.addIssue({ code: 'custom', path: ['SESSION_SECRET'], message: 'In Produktion ein eigenes, zufälliges SESSION_SECRET setzen' });
    }
    if (c.SETUP_TOKEN !== undefined && c.SETUP_TOKEN !== '' && c.SETUP_TOKEN.length < 12) {
      ctx.addIssue({ code: 'custom', path: ['SETUP_TOKEN'], message: 'SETUP_TOKEN muss mindestens 12 Zeichen haben' });
    }
  });

export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return ConfigSchema.parse(env);
}
