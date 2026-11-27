/**
 * Rechtekatalog und vorbelegte Rollen (1.4). Ein Rollenmodell für alle Rechte:
 * Eine Rolle bündelt Einzelrechte und gilt für einen Geltungsbereich.
 * Der Katalog wird per Seed in die globale Tabelle `permission` geschrieben.
 */
export const PERMISSIONS = {
  'org.view': { label: 'Organisation sehen', group: 'Organisation' },
  'org.edit': { label: 'Organisation pflegen', group: 'Organisation' },
  'users.manage': { label: 'Nutzer, Rollen und Rechte verwalten', group: 'Organisation' },
  'settings.edit': { label: 'Einrichtung und Optionen ändern', group: 'Organisation' },
  'master.edit': { label: 'Stammdaten pflegen', group: 'Stammdaten' },
  'employee.view': { label: 'Mitarbeiter sehen', group: 'Stammdaten' },
  'project.view': { label: 'Projekte sehen', group: 'Projekte' },
  'project.create': { label: 'Projekte anlegen', group: 'Projekte' },
  'project.edit': { label: 'Projekte pflegen', group: 'Projekte' },
  'fee.view': { label: 'Honorare sehen', group: 'Projekte' },
  'forecast.edit': { label: 'Forecast pflegen', group: 'Projekte' },
  'budget.margin': { label: 'Zielmarge festlegen', group: 'Projekte' },
  'subcontract.manage': { label: 'Nachunternehmer beauftragen und Eingangsrechnungen erfassen', group: 'Projekte' },
  'taskplan.edit': { label: 'Quartalsplan bearbeiten', group: 'Projekte' },
  'taskplan.approve': { label: 'Aufgaben im Quartalsplan freigeben', group: 'Projekte' },
  'time.own': { label: 'Eigene Zeiten erfassen', group: 'Erfassung' },
  'time.view': { label: 'Zeiten sehen', group: 'Erfassung' },
  'time.correct': { label: 'Zeiten korrigieren', group: 'Erfassung' },
  'timesheet.approve': { label: 'Stundenzettel freigeben', group: 'Erfassung' },
  'absence.view': { label: 'Urlaub sehen', group: 'Erfassung' },
  'absence.approve': { label: 'Urlaub genehmigen', group: 'Erfassung' },
  'absence.self_approve': { label: 'Urlaub selbst genehmigen', group: 'Erfassung' },
  'costs.book': { label: 'Kosten buchen', group: 'Erfassung' },
  'travel.approve': { label: 'Reisekosten freigeben', group: 'Erfassung' },
  'travel.manage': { label: 'Reisekosten verwalten (Erstattung, Export)', group: 'Erfassung' },
  'invoice_out.create': { label: 'Ausgangsrechnungen erstellen', group: 'Abrechnung' },
  'invoice_out.approve': { label: 'Ausgangsrechnungen freigeben', group: 'Abrechnung' },
  'invoice_out.approve_large': { label: 'Ausgangsrechnungen über der Betragsgrenze freigeben', group: 'Abrechnung' },
  'invoice_in.approve': { label: 'Eingangsrechnungen freigeben', group: 'Abrechnung' },
  'invoice_in.approve_large': { label: 'Eingangsrechnungen über der Betragsgrenze freigeben', group: 'Abrechnung' },
  'payments.manage': { label: 'Zahlungen und Mahnungen bearbeiten', group: 'Abrechnung' },
  'targets.view': { label: 'Zielkontrolle sehen', group: 'Ziele' },
  'targets.edit': { label: 'Ziele festlegen und freigeben', group: 'Ziele' },
  'reports.view': { label: 'Auswertungen sehen', group: 'Auswertung' },
  'closing.manage': { label: 'Abschlüsse durchführen', group: 'Abschluss' },
  'closing.unlock': { label: 'Wirtschaftsjahr entsperren', group: 'Abschluss' },
} as const satisfies Record<string, { label: string; group: string }>;

export type PermissionCode = keyof typeof PERMISSIONS;
export const PERMISSION_CODES = Object.keys(PERMISSIONS) as PermissionCode[];

export function isPermissionCode(value: string): value is PermissionCode {
  return Object.hasOwn(PERMISSIONS, value);
}

export const SCOPE_TYPES = ['tenant', 'org_unit', 'team', 'project', 'self'] as const;
export type ScopeType = (typeof SCOPE_TYPES)[number];

export const SCOPE_LABELS: Record<ScopeType, string> = {
  tenant: 'Mandant',
  org_unit: 'Organisationseinheit',
  team: 'Team',
  project: 'Projekt',
  self: 'eigene Daten',
};

export type SystemRoleKey = 'management' | 'administration' | 'team_lead' | 'project_lead' | 'employee';

export interface SystemRoleDefinition {
  key: SystemRoleKey;
  name: string;
  defaultScope: ScopeType;
  permissions: readonly PermissionCode[];
}

/** Vorbelegte Rollen (1.4). Projektleiter und Teamleiter werden zusätzlich aus den Zuordnungen abgeleitet. */
export const SYSTEM_ROLES: readonly SystemRoleDefinition[] = [
  {
    key: 'management',
    name: 'Geschäftsführung',
    defaultScope: 'tenant',
    permissions: PERMISSION_CODES,
  },
  {
    // Entscheidung Phase 3: Projekte anlegen dürfen Verwaltung, Geschäftsführung und Teamleiter
    key: 'administration',
    name: 'Verwaltung',
    defaultScope: 'tenant',
    // Entscheidung Phase 4/5: Verwaltung gibt Stundenzettel frei (auch die der Teamleiter);
    // Entscheidung Phase 7: Verwaltung gibt Ausgangsrechnungen bis zur Betragsgrenze frei, erfasst Zahlungen und mahnt
    // Entscheidung Punkt 4: Verwaltung erfasst Eingangsrechnungen und markiert sie als bezahlt; die Freigabe macht der PL
    // Entscheidung Punkt 5b: Verwaltung erstattet Reisekosten und exportiert sie (Lohn, DATEV)
    permissions: ['org.view', 'employee.view', 'project.view', 'project.create', 'project.edit', 'costs.book', 'time.view', 'timesheet.approve', 'invoice_out.approve', 'payments.manage', 'subcontract.manage', 'travel.manage'],
  },
  {
    key: 'team_lead',
    name: 'Teamleiter',
    defaultScope: 'team',
    permissions: [
      'org.view',
      'employee.view',
      'project.view',
      'fee.view',
      'time.view',
      'time.correct',
      'timesheet.approve',
      'absence.view',
      'absence.approve',
      'travel.approve',
      'targets.view',
      'reports.view',
      'budget.margin',
      'project.create',
      // Entscheidung Phase 7: Teamleiter geben Ausgangsrechnungen ihres Teams bis zur Betragsgrenze frei
      'invoice_out.approve',
      // Entscheidung Punkt 4: Nachunternehmer im Team beauftragen, Eingangsrechnungen bis zur Grenze freigeben
      'subcontract.manage',
      'invoice_in.approve',
      // Entscheidung 26.11.2026 Quartalsplan: Teamleiter planen ihr Team, geben Aufgaben ohne Projekt frei, sehen Vermerke
      'taskplan.edit',
      'taskplan.approve',
    ],
  },
  {
    key: 'project_lead',
    name: 'Projektleiter',
    defaultScope: 'project',
    // Entscheidung 26.11.2026 Quartalsplan: PL plant Aufgaben seiner Projekte und gibt sie frei
    // Entscheidung Punkt 4: PL beauftragt Nachunternehmer, prüft Eingangsrechnungen sachlich und gibt sie bis zur Grenze frei
    permissions: ['project.view', 'project.edit', 'fee.view', 'forecast.edit', 'time.view', 'invoice_out.create', 'reports.view', 'subcontract.manage', 'invoice_in.approve', 'taskplan.edit', 'taskplan.approve'],
  },
  {
    key: 'employee',
    name: 'Mitarbeiter',
    defaultScope: 'self',
    permissions: ['org.view', 'time.own', 'time.view', 'absence.view'],
  },
];
