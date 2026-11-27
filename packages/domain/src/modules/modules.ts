/**
 * Modulkatalog (MVP-Zuschnitt 26.11.2026): Bereiche, die je Installation abgeschaltet werden können.
 * Ein abgeschaltetes Modul verschwindet aus Menü, Projekt-Reitern und Freigaben; seine API-Pfade antworten mit 404
 * und seine eigenen Rechte gelten nicht. Daten und Code bleiben erhalten, das Modul lässt sich wieder zuschalten.
 * Alles, was hier nicht steht, gehört zum Kern und ist immer aktiv.
 */
import type { PermissionCode } from '../authz/permissions';

export interface ModuleDefinition {
  label: string;
  /** Menüpunkte (ids aus der Navigation der Web-App) */
  nav: readonly string[];
  /** Reiter im Projekt */
  projectTabs: readonly string[];
  /** API-Pfade unter /api/v1 als Segment-Präfix; `:x` steht für einen beliebigen Pfadparameter */
  api: readonly string[];
  /** Rechte, die nur dieses Modul nutzt; bei abgeschaltetem Modul gelten sie nicht */
  permissions: readonly PermissionCode[];
}

const mod = (m: Partial<ModuleDefinition> & { label: string }): ModuleDefinition => ({ nav: [], projectTabs: [], api: [], permissions: [], ...m });

export const MODULES = {
  time: mod({
    label: 'Zeiterfassung und Arbeitszeitprüfung (6.1)',
    nav: ['zeiterfassung', 'arbeitszeit'],
    projectTabs: ['zeiterfassung'],
    api: ['/time'],
    permissions: ['time.own', 'time.correct', 'timesheet.approve'],
  }),
  costs: mod({ label: 'Kostenbuchung (6.3)', nav: ['kosten'], api: ['/costs', '/costs-lookups', '/postings/summary'], permissions: ['costs.book'] }),
  travel: mod({
    label: 'Reisekosten (6.4)',
    nav: ['reisekosten', 'reisekosten-verwaltung'],
    api: ['/travel', '/documents'],
    permissions: ['travel.approve', 'travel.manage'],
  }),
  controlling: mod({
    label: 'Projektstände, Meldungen und Projektcontrolling (8, 9.3)',
    nav: ['projektstaende', 'meldungen'],
    projectTabs: ['controlling'],
    api: ['/controlling', '/projects/:x/controlling', '/warnings'],
  }),
  fees: mod({
    label: 'Honorarberechnung HOAI und Nachträge (4.2, 4.3)',
    projectTabs: ['honorar'],
    api: ['/hoai', '/projects/:x/fees', '/fee-calculations', '/projects/:x/cost-estimates'],
  }),
  offers: mod({ label: 'Angebotsbelege (4.2.3)', nav: ['angebote'], api: ['/offer-documents', '/projects/:x/offer-documents'] }),
  subcontracts: mod({
    label: 'Nachunternehmer und Eingangsrechnungen (5.4)',
    nav: ['nachunternehmer', 'eingangsrechnungen'],
    projectTabs: ['nachunternehmer'],
    api: ['/projects/:x/subcontracts', '/subcontracts', '/incoming-invoices', '/incoming-invoices-count', '/documents'],
    permissions: ['subcontract.manage', 'invoice_in.approve', 'invoice_in.approve_large'],
  }),
  dunning: mod({ label: 'Mahnwesen (7.4)', nav: ['mahnwesen'], api: ['/dunning', '/dunnings', '/dunning-blocks', '/interest-rates'] }),
  gobd: mod({ label: 'GoBD und Export (7.5)', nav: ['gobd'], api: ['/gdpdu-export', '/gobd', '/gobd-export.csv'] }),
  liquidity: mod({ label: 'Liquiditätsplan (9.4)', nav: ['liquiditaet'], api: ['/liquidity'] }),
  reports: mod({ label: 'Honorarstatistik und Berichte (9.5)', nav: ['honorarstatistik', 'berichte'], api: ['/reports'] }),
  closing: mod({
    label: 'Periodenabschluss (10)',
    nav: ['monatsabschluss', 'quartal', 'jahresabschluss'],
    api: ['/closing'],
    permissions: ['closing.manage', 'closing.unlock'],
  }),
  catalogs: mod({ label: 'Kostenarten, Vorlagen und Kataloge (2.2, 2.4)', nav: ['kostenarten', 'vorlagen'], api: ['/fee-catalog', '/fee-text-templates'] }),
  projectExtras: mod({ label: 'Messgrößen, Marker und Foto im Projekt (4.1)', projectTabs: ['messgroessen', 'foto'] }),
} as const satisfies Record<string, ModuleDefinition>;

export type ModuleId = keyof typeof MODULES;
export const MODULE_IDS = Object.keys(MODULES) as ModuleId[];

/** MVP: nur der Kern (Übersicht, Ziele, Forecast, Projekte, Quartalsplan, Abwesenheiten, Rechnungen, Dashboard, Stammdaten). */
export const MVP_MODULES: readonly ModuleId[] = [];

export function isModuleId(value: string): value is ModuleId {
  return Object.hasOwn(MODULES, value);
}

/**
 * Aktive Module aus der Einstellung `PULSE_MODULES`: `mvp` (nur Kern), `all` (alles) oder eine
 * kommagetrennte Liste von Modul-ids (leer = nur Kern). Unbekannte ids sind ein Konfigurationsfehler.
 */
export function resolveModules(setting: string): ModuleId[] {
  const value = setting.trim();
  if (value === 'all') return [...MODULE_IDS];
  if (value === 'mvp') return [...MVP_MODULES];
  const ids = value.split(',').map((s) => s.trim()).filter(Boolean);
  const unknown = ids.filter((id) => !isModuleId(id));
  if (unknown.length) throw new Error(`Unbekannte Module in PULSE_MODULES: ${unknown.join(', ')} (bekannt: mvp, all, ${MODULE_IDS.join(', ')})`);
  return MODULE_IDS.filter((id) => ids.includes(id));
}

const segments = (path: string) => path.split('?')[0]!.split('/').filter(Boolean);

function matchesPrefix(pattern: string, path: string): boolean {
  const p = segments(pattern);
  const s = segments(path);
  if (s.length < p.length) return false;
  return p.every((seg, i) => (seg.startsWith(':') ? s[i]!.length > 0 : seg === s[i]));
}

/**
 * Abgeschaltetes Modul zu einem API-Pfad (ohne `/api/v1`), sonst null. Ein Pfad, den mehrere Module nutzen
 * (z. B. `/documents`), bleibt offen, solange eines davon aktiv ist.
 */
export function disabledModuleForApiPath(path: string, enabled: readonly ModuleId[]): ModuleId | null {
  const owners = MODULE_IDS.filter((id) => MODULES[id].api.some((p) => matchesPrefix(p, path)));
  if (owners.length === 0 || owners.some((id) => enabled.includes(id))) return null;
  return owners[0]!;
}

function ownerOf(key: 'nav' | 'projectTabs', id: string): ModuleId | null {
  return MODULE_IDS.find((m) => (MODULES[m][key] as readonly string[]).includes(id)) ?? null;
}

/** Ist der Menüpunkt aktiv? Kern-Menüpunkte immer. */
export function isNavEnabled(navId: string, enabled: readonly ModuleId[]): boolean {
  const owner = ownerOf('nav', navId);
  return owner === null || enabled.includes(owner);
}

/** Ist der Projekt-Reiter aktiv? Kern-Reiter immer. */
export function isProjectTabEnabled(tab: string, enabled: readonly ModuleId[]): boolean {
  const owner = ownerOf('projectTabs', tab);
  return owner === null || enabled.includes(owner);
}

/** Rechte abgeschalteter Module: gelten nicht und erscheinen nicht im Rollen-Editor. */
export function disabledPermissions(enabled: readonly ModuleId[]): Set<PermissionCode> {
  return new Set(MODULE_IDS.filter((id) => !enabled.includes(id)).flatMap((id) => MODULES[id].permissions));
}
