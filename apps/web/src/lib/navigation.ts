/**
 * Navigation der Seitenleiste (11.1): aufklappbare Gruppen, Menüpunkte je nach Rolle (1.4).
 * Bereiche späterer Phasen sind bereits eingetragen und zeigen bis dahin einen Platzhalter.
 */
import { isNavEnabled, type ModuleId, type PermissionCode } from '@pulse/domain';
import {
  ArchiveIcon,
  BanknoteIcon,
  BarChart3Icon,
  BellIcon,
  BuildingIcon,
  CalendarCheckIcon,
  CalendarIcon,
  CalendarRangeIcon,
  CalendarOffIcon,
  CheckCheckIcon,
  ClockIcon,
  CogIcon,
  ContactIcon,
  FileSignatureIcon,
  FileTextIcon,
  FolderKanbanIcon,
  GaugeIcon,
  HardHatIcon,
  InboxIcon,
  LandmarkIcon,
  LayoutDashboardIcon,
  ListTreeIcon,
  MailWarningIcon,
  ReceiptIcon,
  ShieldCheckIcon,
  TableIcon,
  TargetIcon,
  TrendingUpIcon,
  UsersIcon,
  WalletIcon,
  type LucideIcon,
  PieChartIcon,
  PlaneIcon,
  BriefcaseIcon,
} from 'lucide-react';

/** Phase, die aktuell umgesetzt ist (CLAUDE.md, Phasenstatus). */
export const CURRENT_PHASE = 8;

export interface NavItem {
  id: string;
  path: string;
  title: string;
  icon: LucideIcon;
  /** Recht, das in irgendeinem Geltungsbereich vorhanden sein muss; null = alle angemeldeten Nutzer */
  permission: PermissionCode | null;
  /** alternativ eines dieser Rechte (z. B. Rechnungen: erstellen oder freigeben) */
  anyOf?: PermissionCode[];
  phase: number;
  chapter: string;
}

export interface NavGroup {
  id: string;
  title: string;
  icon: LucideIcon;
  items: NavItem[];
}

export const HOME: NavItem = {
  id: 'home',
  path: '/',
  title: 'Übersicht',
  icon: LayoutDashboardIcon,
  permission: null,
  phase: 1,
  chapter: '9.1',
};

export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'ziele',
    title: 'Ziele',
    icon: TargetIcon,
    items: [
      { id: 'zielkontrolle', path: '/ziele/kontrolle', title: 'Zielkontrolle', icon: GaugeIcon, permission: 'targets.view', phase: 6, chapter: '9.2' },
      { id: 'jahresziele', path: '/ziele/jahresziele', title: 'Jahresziele', icon: TargetIcon, permission: 'targets.edit', phase: 6, chapter: '3' },
    ],
  },
  {
    id: 'projekte',
    title: 'Projekte',
    icon: FolderKanbanIcon,
    items: [
      { id: 'quartalsplan', path: '/projekte/quartalsplan', title: 'Quartalsplan', icon: CalendarRangeIcon, permission: null, phase: 8, chapter: '5.3' },
      { id: 'projektliste', path: '/projekte', title: 'Projektliste', icon: FolderKanbanIcon, permission: 'project.view', phase: 3, chapter: '4.1' },
      { id: 'projektstaende', path: '/projekte/staende', title: 'Projektstände', icon: TableIcon, permission: 'project.view', phase: 5, chapter: '9.3' },
      { id: 'meldungen', path: '/projekte/meldungen', title: 'Meldungen', icon: BellIcon, permission: 'project.view', phase: 5, chapter: '9.3' },
      { id: 'forecast', path: '/projekte/forecast', title: 'Forecast', icon: TrendingUpIcon, permission: 'forecast.edit', phase: 6, chapter: '5.6' },
      { id: 'angebote', path: '/projekte/angebote', title: 'Angebote', icon: FileSignatureIcon, permission: 'fee.view', phase: 8, chapter: '4.2.3' },
      { id: 'nachunternehmer', path: '/projekte/nachunternehmer', title: 'Nachunternehmer', icon: HardHatIcon, permission: 'subcontract.manage', anyOf: ['invoice_in.approve', 'invoice_in.approve_large'], phase: 8, chapter: '5.4' },
    ],
  },
  {
    id: 'erfassung',
    title: 'Erfassung',
    icon: ClockIcon,
    items: [
      { id: 'zeiterfassung', path: '/erfassung/zeiten', title: 'Zeiterfassung', icon: ClockIcon, permission: 'time.own', phase: 4, chapter: '6.1' },
      { id: 'abwesenheiten', path: '/erfassung/abwesenheiten', title: 'Abwesenheiten', icon: CalendarOffIcon, permission: 'absence.view', phase: 4, chapter: '6.2' },
      { id: 'kosten', path: '/erfassung/kosten', title: 'Kostenbuchung', icon: WalletIcon, permission: 'costs.book', phase: 4, chapter: '6.3' },
      { id: 'reisekosten', path: '/erfassung/reisekosten', title: 'Reisekosten', icon: PlaneIcon, permission: 'time.own', anyOf: ['travel.approve', 'travel.manage'], phase: 8, chapter: '6.4' },
      { id: 'reisekosten-verwaltung', path: '/erfassung/reisekosten-verwaltung', title: 'Reisekosten verwalten', icon: BriefcaseIcon, permission: 'travel.manage', phase: 8, chapter: '6.4' },
      { id: 'freigaben', path: '/erfassung/freigaben', title: 'Freigaben', icon: CheckCheckIcon, permission: 'timesheet.approve', anyOf: ['travel.approve', 'absence.approve'], phase: 4, chapter: '6.1' },
      { id: 'arbeitszeit', path: '/erfassung/arbeitszeit', title: 'Arbeitszeitprüfung', icon: GaugeIcon, permission: 'time.view', phase: 4, chapter: '6.1' },
    ],
  },
  {
    id: 'abrechnung',
    title: 'Abrechnung',
    icon: ReceiptIcon,
    items: [
      { id: 'rechnungen', path: '/abrechnung/rechnungen', title: 'Rechnungen', icon: ReceiptIcon, permission: 'invoice_out.create', anyOf: ['invoice_out.approve'], phase: 7, chapter: '7.1' },
      { id: 'eingangsrechnungen', path: '/abrechnung/eingangsrechnungen', title: 'Eingangsrechnungen', icon: InboxIcon, permission: 'subcontract.manage', anyOf: ['invoice_in.approve', 'invoice_in.approve_large', 'payments.manage'], phase: 8, chapter: '5.4.3' },
      { id: 'offene-posten', path: '/abrechnung/offene-posten', title: 'Offene Posten', icon: BanknoteIcon, permission: 'payments.manage', phase: 7, chapter: '7.3' },
      { id: 'mahnwesen', path: '/abrechnung/mahnwesen', title: 'Mahnwesen', icon: MailWarningIcon, permission: 'payments.manage', phase: 7, chapter: '7.4' },
      { id: 'gobd', path: '/abrechnung/gobd', title: 'GoBD und Export', icon: ArchiveIcon, permission: 'payments.manage', anyOf: ['settings.edit'], phase: 8, chapter: '7.5' },
    ],
  },
  {
    id: 'auswertung',
    title: 'Auswertung',
    icon: BarChart3Icon,
    items: [
      { id: 'dashboard', path: '/auswertung/dashboard', title: 'Dashboard', icon: LayoutDashboardIcon, permission: 'reports.view', phase: 6, chapter: '9.1' },
      { id: 'liquiditaet', path: '/auswertung/liquiditaet', title: 'Liquiditätsplan', icon: LandmarkIcon, permission: 'reports.view', phase: 7, chapter: '9.4' },
      { id: 'honorarstatistik', path: '/auswertung/honorarstatistik', title: 'Honorarstatistik', icon: PieChartIcon, permission: 'fee.view', phase: 8, chapter: '9.5' },
      { id: 'berichte', path: '/auswertung/berichte', title: 'Berichte', icon: FileTextIcon, permission: 'reports.view', phase: 8, chapter: '9.5' },
    ],
  },
  {
    id: 'abschluss',
    title: 'Abschluss',
    icon: CalendarCheckIcon,
    items: [
      { id: 'monatsabschluss', path: '/abschluss/monat', title: 'Monatsabschluss', icon: CalendarIcon, permission: 'closing.manage', phase: 8, chapter: '10.1' },
      { id: 'quartal', path: '/abschluss/quartal', title: 'Quartalszyklus', icon: CalendarIcon, permission: 'closing.manage', phase: 8, chapter: '10.2' },
      { id: 'jahresabschluss', path: '/abschluss/jahr', title: 'Jahresabschluss', icon: CalendarCheckIcon, permission: 'closing.manage', phase: 8, chapter: '10.3' },
    ],
  },
  {
    id: 'stammdaten',
    title: 'Stammdaten',
    icon: ListTreeIcon,
    items: [
      { id: 'organisation', path: '/stammdaten/organisation', title: 'Organisation', icon: BuildingIcon, permission: 'org.view', phase: 1, chapter: '1.2' },
      { id: 'mitarbeiter', path: '/stammdaten/mitarbeiter', title: 'Mitarbeiter', icon: UsersIcon, permission: 'employee.view', phase: 2, chapter: '2.1' },
      { id: 'adressen', path: '/stammdaten/adressen', title: 'Adressen', icon: ContactIcon, permission: 'project.view', phase: 2, chapter: '2.3' },
      { id: 'kostenarten', path: '/stammdaten/kostenarten', title: 'Kostenarten', icon: ListTreeIcon, permission: 'master.edit', phase: 2, chapter: '2.2' },
      { id: 'vorlagen', path: '/stammdaten/vorlagen', title: 'Vorlagen und Kataloge', icon: FileTextIcon, permission: 'master.edit', phase: 2, chapter: '2.4' },
    ],
  },
  {
    id: 'einstellungen',
    title: 'Einstellungen',
    icon: CogIcon,
    items: [
      { id: 'rollen', path: '/einstellungen/rollen', title: 'Rollen und Rechte', icon: ShieldCheckIcon, permission: 'users.manage', phase: 1, chapter: '1.4' },
      { id: 'einrichtung', path: '/einstellungen/einrichtung', title: 'Einrichtung', icon: CogIcon, permission: 'settings.edit', phase: 2, chapter: '11.2' },
    ],
  },
];

export const ALL_ITEMS: NavItem[] = [HOME, ...NAV_GROUPS.flatMap((g) => g.items)];

/** Menüpunkt sichtbar: Modul aktiv (MVP-Zuschnitt; `modules` null = alle) und Recht vorhanden (1.4). */
export function isAllowed(item: NavItem, permissions: readonly PermissionCode[], modules: readonly ModuleId[] | null = null): boolean {
  if (modules !== null && !isNavEnabled(item.id, modules)) return false;
  return item.permission === null || permissions.includes(item.permission) || (item.anyOf ?? []).some((p) => permissions.includes(p));
}

/** Menüpunkte je nach Rolle (1.4); leere Gruppen entfallen. */
export function visibleGroups(permissions: readonly PermissionCode[], modules: readonly ModuleId[] | null = null): NavGroup[] {
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => isAllowed(i, permissions, modules)) })).filter(
    (g) => g.items.length > 0,
  );
}

/** Menüpunkt zur Adresse; Unterseiten (z. B. /stammdaten/mitarbeiter/…) gehören zum längsten passenden Pfad. */
export function findItem(pathname: string): NavItem | undefined {
  const exact = ALL_ITEMS.find((i) => i.path === pathname);
  if (exact) return exact;
  return ALL_ITEMS.filter((i) => i.path !== '/' && pathname.startsWith(`${i.path}/`)).sort((a, b) => b.path.length - a.path.length)[0];
}

export function groupOf(pathname: string): NavGroup | undefined {
  const item = findItem(pathname);
  return NAV_GROUPS.find((g) => g.items.some((i) => i.id === item?.id));
}
