import type { QueryClient } from '@tanstack/react-query';
import { createHashHistory, createRootRouteWithContext, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router';
import { AppShell } from '@/components/shell/app-shell';
import { IS_DEMO } from '@/lib/api';
import { ALL_ITEMS, CURRENT_PHASE, HOME, isAllowed } from '@/lib/navigation';
import { meQuery } from '@/lib/session';
import { LoginPage } from '@/pages/login-page';
import { isNavEnabled } from '@pulse/domain';
import type { Me } from '@/lib/api';
import { enabledModules, useModules } from '@/lib/modules';
import { ModuleDisabledPage, NotFoundPage, OverviewPage, PlaceholderPage, RolesPage } from '@/pages/content-pages';
import { DunningPrintPage, InvoicePrintPage } from '@/pages/abrechnung/druck';
import { IncomingDetailPage, IncomingInvoicesPage } from '@/pages/abrechnung/eingangsrechnungen';
import { DunningPage } from '@/pages/abrechnung/mahnwesen';
import { OpenItemsPage } from '@/pages/abrechnung/offene-posten';
import { InvoiceDetailPage } from '@/pages/abrechnung/rechnung-detail';
import { InvoicesPage } from '@/pages/abrechnung/rechnungen';
import { DashboardPage } from '@/pages/auswertung/dashboard';
import { LiquidityPage } from '@/pages/auswertung/liquiditaet';
import { SetupPage } from '@/pages/einstellungen/einrichtung';
import { AbsencesPage } from '@/pages/erfassung/abwesenheiten';
import { WorkTimeReportPage } from '@/pages/erfassung/arbeitszeit';
import { ApprovalsPage } from '@/pages/erfassung/freigaben';
import { CostsPage } from '@/pages/erfassung/kosten';
import { TimeTrackingPage } from '@/pages/erfassung/zeiterfassung';
import { GobdPage } from '@/pages/abrechnung/gobd';
import { MonthClosingPage, QuarterCyclePage } from '@/pages/abschluss/monatsabschluss';
import { YearClosingPage } from '@/pages/abschluss/jahresabschluss';
import { TravelPage, TravelReportPage } from '@/pages/erfassung/reisekosten';
import { TravelAdminPage, TravelReceiptsPage } from '@/pages/erfassung/reisekosten-verwaltung';
import { FeeStatisticsPage } from '@/pages/auswertung/honorarstatistik';
import { OfferDocumentPage } from '@/pages/projekte/angebot-beleg';
import { OfferPrintPage } from '@/pages/projekte/angebot-druck';
import { OfferOverviewPage } from '@/pages/projekte/angebote';
import { ProjectDetailPage } from '@/pages/projekte/projekt-detail';
import { ForecastPage } from '@/pages/projekte/forecast';
import { SubcontractOverviewPage } from '@/pages/projekte/nachunternehmer';
import { WarningsPage } from '@/pages/projekte/meldungen';
import { ProjectListPage } from '@/pages/projekte/projektliste';
import { QuarterPlanPage } from '@/pages/projekte/quartalsplan';
import { ProjectStatusPage } from '@/pages/projekte/projektstaende';
import { AddressesPage } from '@/pages/stammdaten/adressen';
import { CostTypesPage } from '@/pages/stammdaten/kostenarten';
import { EmployeeDetailPage } from '@/pages/stammdaten/mitarbeiter-detail';
import { EmployeeListPage } from '@/pages/stammdaten/mitarbeiter-liste';
import { OrganizationPage } from '@/pages/stammdaten/organisation';
import { TemplatesPage } from '@/pages/stammdaten/vorlagen';
import { AnnualTargetsPage } from '@/pages/ziele/jahresziele';
import { TargetControlPage } from '@/pages/ziele/zielkontrolle';

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Outlet,
  notFoundComponent: NotFoundPage,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/anmelden',
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (me) throw redirect({ to: '/' });
  },
  component: LoginPage,
});

/** Angemeldeter Bereich: ohne Sitzung zur Anmeldeseite. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async ({ context, location }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) {
      throw redirect({ to: '/anmelden', search: location.pathname === '/' ? {} : { redirect: location.href } });
    }
    return { me };
  },
  component: AppShell,
  notFoundComponent: NotFoundPage,
});

const IMPLEMENTED: Record<string, () => React.ReactNode> = {
  home: OverviewPage,
  projektliste: ProjectListPage,
  projektstaende: ProjectStatusPage,
  meldungen: WarningsPage,
  forecast: ForecastPage,
  zielkontrolle: TargetControlPage,
  jahresziele: AnnualTargetsPage,
  dashboard: DashboardPage,
  rechnungen: InvoicesPage,
  eingangsrechnungen: IncomingInvoicesPage,
  nachunternehmer: SubcontractOverviewPage,
  angebote: OfferOverviewPage,
  gobd: GobdPage,
  monatsabschluss: MonthClosingPage,
  quartal: QuarterCyclePage,
  quartalsplan: QuarterPlanPage,
  jahresabschluss: YearClosingPage,
  reisekosten: TravelPage,
  'reisekosten-verwaltung': TravelAdminPage,
  honorarstatistik: FeeStatisticsPage,
  'offene-posten': OpenItemsPage,
  mahnwesen: DunningPage,
  liquiditaet: LiquidityPage,
  zeiterfassung: TimeTrackingPage,
  abwesenheiten: AbsencesPage,
  kosten: CostsPage,
  freigaben: ApprovalsPage,
  arbeitszeit: WorkTimeReportPage,
  organisation: OrganizationPage,
  mitarbeiter: EmployeeListPage,
  adressen: AddressesPage,
  kostenarten: CostTypesPage,
  vorlagen: TemplatesPage,
  rollen: RolesPage,
  einrichtung: SetupPage,
};

/** MVP-Zuschnitt: Seiten abgeschalteter Module zeigen einen Hinweis statt des Inhalts. */
const moduleOn = (navId: string, me: Me) => isNavEnabled(navId, enabledModules(me));
const moduleGate = (navId: string, Page: () => React.ReactNode) =>
  function ModuleGate() {
    return isNavEnabled(navId, useModules()) ? <Page /> : <ModuleDisabledPage />;
  };

const pageRoutes = ALL_ITEMS.map((item) =>
  createRoute({
    getParentRoute: () => appRoute,
    path: item.path,
    // Menüpunkte je nach Rolle (1.4): ohne Recht keine Seite. Die eigentliche Prüfung macht die API.
    // Abgeschaltete Module zeigen „Nicht verfügbar“ (moduleGate) statt umzuleiten.
    beforeLoad: ({ context }) => {
      if (moduleOn(item.id, context.me) && !isAllowed(item, context.me.permissions)) throw redirect({ to: HOME.path });
    },
    component: moduleGate(item.id, (item.phase <= CURRENT_PHASE && IMPLEMENTED[item.id]) || PlaceholderPage),
  }),
);

const employeeItem = ALL_ITEMS.find((i) => i.id === 'mitarbeiter')!;
const employeeDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/stammdaten/mitarbeiter/$employeeId',
  beforeLoad: ({ context }) => {
    if (!isAllowed(employeeItem, context.me.permissions)) throw redirect({ to: HOME.path });
  },
  component: EmployeeDetailPage,
});

const projectItem = ALL_ITEMS.find((i) => i.id === 'projektliste')!;
const projectDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/projekte/$projectId',
  validateSearch: (search: Record<string, unknown>): { tab?: string } => (typeof search.tab === 'string' ? { tab: search.tab } : {}),
  beforeLoad: ({ context }) => {
    if (!isAllowed(projectItem, context.me.permissions)) throw redirect({ to: HOME.path });
  },
  component: ProjectDetailPage,
});

const invoiceItem = ALL_ITEMS.find((i) => i.id === 'rechnungen')!;
const dunningItem = ALL_ITEMS.find((i) => i.id === 'mahnwesen')!;
const incomingItem = ALL_ITEMS.find((i) => i.id === 'eingangsrechnungen')!;
const travelItem = ALL_ITEMS.find((i) => i.id === 'reisekosten')!;
const offerItem = ALL_ITEMS.find((i) => i.id === 'angebote')!;
const guarded = (path: string, item: typeof invoiceItem, component: () => React.ReactNode, moduleItem = item) =>
  createRoute({
    getParentRoute: () => appRoute,
    path,
    beforeLoad: ({ context }) => {
      if (moduleOn(moduleItem.id, context.me) && !isAllowed(item, context.me.permissions)) throw redirect({ to: HOME.path });
    },
    component: moduleGate(moduleItem.id, component),
  });
const invoiceRoutes = [
  guarded('/abrechnung/rechnungen/$invoiceId', invoiceItem, InvoiceDetailPage),
  guarded('/abrechnung/rechnungen/$invoiceId/druck', invoiceItem, InvoicePrintPage),
  guarded('/abrechnung/mahnwesen/$dunningId/druck', dunningItem, DunningPrintPage),
  guarded('/projekte/$projectId/angebot/$calcId', projectItem, OfferPrintPage, offerItem),
  guarded('/projekte/$projectId/angebote/$offerId', projectItem, OfferDocumentPage, offerItem),
  guarded('/abrechnung/eingangsrechnungen/$incomingId', incomingItem, IncomingDetailPage),
  createRoute({
    getParentRoute: () => appRoute,
    path: '/erfassung/reisekosten/belege',
    validateSearch: (search: Record<string, unknown>): { ids?: string } => (typeof search.ids === 'string' ? { ids: search.ids } : {}),
    beforeLoad: ({ context }) => {
      if (moduleOn(travelItem.id, context.me) && !isAllowed(travelItem, context.me.permissions)) throw redirect({ to: HOME.path });
    },
    component: moduleGate(travelItem.id, TravelReceiptsPage),
  }),
  guarded('/erfassung/reisekosten/$reportId', travelItem, TravelReportPage),
];

const routeTree = rootRoute.addChildren([loginRoute, appRoute.addChildren([...pageRoutes, employeeDetailRoute, projectDetailRoute, ...invoiceRoutes])]);

export function createAppRouter(queryClient: QueryClient) {
  // Demo-Datei (file://): Routen im Hash, damit Neuladen und Links ohne Server funktionieren
  return createRouter({ routeTree, context: { queryClient }, defaultPreload: 'intent', scrollRestoration: true, ...(IS_DEMO ? { history: createHashHistory() } : {}) });
}
