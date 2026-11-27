/** Schlanker Fetch-Wrapper für die REST-API (/api/v1). Sitzung läuft über ein httpOnly-Cookie. */
import type { ModuleId, PermissionCode } from '@pulse/domain';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** zusätzliche Prüfergebnisse der API (z. B. Abschlussprüfung 9.3) */
    readonly findings?: unknown,
  ) {
    super(message);
  }
}

/**
 * Demo-Version als einzelne HTML-Datei (`pnpm demo:html`): Lesezugriffe kommen aus einem eingebetteten Snapshot der
 * Demo-Daten, Änderungen sind abgeschaltet. Im normalen Build ist `IS_DEMO` false und der Zweig fällt weg.
 */
export const IS_DEMO = import.meta.env.VITE_DEMO === '1';
declare global {
  interface Window {
    __PULSE_DEMO__?: { generatedAt: string; user: string; responses: Record<string, unknown> };
  }
}

function demoResponse<T>(path: string, method: string): T {
  if (method !== 'GET') {
    // Anzeige-Einstellungen (Seitenleiste, Theme) nur im Browser merken
    if (path.startsWith('/me/preferences')) return { ok: true } as T;
    throw new ApiError(403, 'demo', 'Demo-Version: Änderungen sind hier nicht möglich (nur Ansicht der Demo-Daten).');
  }
  const responses = window.__PULSE_DEMO__?.responses ?? {};
  const key = path.replace(/\?$/, '');
  if (key in responses) return structuredClone(responses[key]) as T;
  // gleicher Pfad mit anderen Parametern (z. B. anderer Monat oder Filter): aufgezeichnete Fassung zeigen
  const base = key.split('?')[0]!;
  const alt = Object.keys(responses).find((k) => k.split('?')[0] === base);
  if (alt) return structuredClone(responses[alt]) as T;
  throw new ApiError(404, 'demo_missing', 'Diese Ansicht ist in der Demo-Version nicht enthalten.');
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  if (IS_DEMO) return demoResponse<T>(path, init.method ?? 'GET');
  const res = await fetch(`/api/v1${path}`, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    headers: init.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!res.ok) {
    const err = (data ?? {}) as { error?: string; message?: string; findings?: unknown };
    throw new ApiError(res.status, err.error ?? 'error', err.message ?? `Fehler ${res.status}`, err.findings);
  }
  return data as T;
}

export type Theme = 'light' | 'dark' | 'system';

export interface Preferences {
  lastRoute: string | null;
  sidebarCollapsed: boolean;
  sidebarOpenGroup: string | null;
  theme: Theme;
}

export interface Me {
  user: { id: string; displayName: string; shortcode: string };
  tenants: { id: string; name: string; isDemo: boolean }[];
  activeTenantId: string;
  permissions: PermissionCode[];
  /** aktive Zusatzmodule (MVP-Zuschnitt); fehlt die Angabe, gelten alle */
  modules?: ModuleId[];
  preferences: Preferences;
  version: string;
  today: string;
}

export interface AuthConfig {
  mode: 'dev' | 'password' | 'oidc';
  /** nur Dev-Login: Auswahl der Kürzel */
  users?: { shortcode: string; displayName: string }[];
  /** Passwort-Anmeldung: leere Installation, Ersteinrichtung nötig / im Browser freigeschaltet */
  setupRequired?: boolean;
  setupEnabled?: boolean;
}

export interface LeaderEntry {
  id: string;
  employeeId: string | null;
  name: string | null;
  validFrom: string;
}

export interface OrgTeam {
  id: string;
  name: string;
  isOverhead: boolean;
  active: boolean;
  members: number;
  leader: { current: LeaderEntry | null; history: LeaderEntry[] };
}

export interface OrgUnit {
  id: string;
  parentId: string | null;
  name: string;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
  isProfitCenter: boolean;
  shortCode: string | null;
  holidayCountry: string | null;
  holidayRegion: string | null;
  notes: string | null;
  canEdit: boolean;
  teams: OrgTeam[];
}

export interface OrgStructure {
  tenant: { id: string; name: string; country: string; region: string | null };
  orgUnits: OrgUnit[];
}

export interface RolesOverview {
  roles: {
    id: string;
    name: string;
    systemKey: string | null;
    defaultScope: string;
    permissions: { code: string; label: string }[];
    assignments: { id: string; user: string; scope: string; scopeName: string | null; validFrom: string; validTo: string | null }[];
  }[];
}
