import type { VatRateRow } from '@pulse/domain';
import { queryOptions } from '@tanstack/react-query';
import { api, type OrgStructure, type RolesOverview } from './api';
import type {
  ActivityRow,
  Address,
  CompanySettings,
  Contact,
  CostType,
  EmployeeDetail,
  EmployeeListItem,
  HolidayRegions,
  Lookups,
  AbsenceRow,
  BookableProject,
  ClosingCheck,
  Dashboard,
  DunningProposalRow,
  InvoiceDetail,
  InvoiceListRow,
  Liquidity,
  OpenItem,
  ForecastList,
  OfferRow,
  TargetControl,
  TargetsYear,
  CostBookingRow,
  CostLookups,
  ProjectDetail,
  ProjectListItem,
  ProjectControlling,
  ProjectLookups,
  RateMonth,
  StatusRow,
  TimeMonth,
  WarningRow,
} from './types';

/** Abfragen; beim Firmenwechsel werden alle außer „me“ verworfen (session.ts). */
export const q = {
  org: queryOptions({ queryKey: ['org-structure'], queryFn: () => api<OrgStructure>('/org/structure') }),
  roles: queryOptions({ queryKey: ['roles'], queryFn: () => api<RolesOverview>('/access/roles') }),
  lookups: queryOptions({ queryKey: ['lookups'], queryFn: () => api<Lookups>('/employees-lookups') }),
  holidayRegions: queryOptions({
    queryKey: ['holiday-regions'],
    queryFn: () => api<HolidayRegions>('/templates/holiday-regions'),
    staleTime: Infinity,
  }),
  holidays: (country: string, region: string | null, year: number) =>
    queryOptions({
      queryKey: ['holidays', country, region, year],
      queryFn: () =>
        api<{ date: string; name: string; fraction: number }[]>(
          `/templates/holidays?country=${country}&year=${year}${region ? `&region=${region}` : ''}`,
        ),
    }),
  measureTypes: queryOptions({
    queryKey: ['measure-types'],
    queryFn: () => api<{ key: string; name: string; unit: string }[]>('/templates/measure-types'),
    staleTime: Infinity,
  }),
  employees: queryOptions({ queryKey: ['employees'], queryFn: () => api<EmployeeListItem[]>('/employees') }),
  employee: (id: string) => queryOptions({ queryKey: ['employees', id], queryFn: () => api<EmployeeDetail>(`/employees/${id}`) }),
  categories: queryOptions({
    queryKey: ['categories'],
    queryFn: () => api<(Lookups['categories'][number] & { systemKey: string | null })[]>('/master/categories'),
  }),
  qualificationGroups: queryOptions({
    queryKey: ['qualification-groups'],
    queryFn: () => api<Lookups['qualificationGroups']>('/master/qualification-groups'),
  }),
  costTypes: queryOptions({ queryKey: ['cost-types'], queryFn: () => api<CostType[]>('/master/cost-types') }),
  addresses: queryOptions({ queryKey: ['addresses'], queryFn: () => api<Address[]>('/addresses') }),
  /** 7.1/2.4 USt-Sätze je Land (zentral) und Sitzland des Mandanten */
  vatRates: queryOptions({ queryKey: ['vat-rates'], queryFn: () => api<{ tenantCountry: string; rates: VatRateRow[] }>('/vat-rates'), staleTime: 3_600_000 }),
  address: (id: string) =>
    queryOptions({
      queryKey: ['addresses', id],
      queryFn: () => api<Address & { contacts: Contact[]; canEdit: boolean }>(`/addresses/${id}`),
    }),
  activities: (orgUnitId: string | null) =>
    queryOptions({
      queryKey: ['activities', orgUnitId],
      queryFn: () =>
        api<{
          global: ActivityRow[];
          level: ActivityRow[];
          inherited: { id: string; name: string }[];
          effective: { id: string; name: string }[];
          canEdit: boolean;
        }>(`/activities${orgUnitId ? `?orgUnitId=${orgUnitId}` : ''}`),
    }),
  markers: queryOptions({
    queryKey: ['markers'],
    queryFn: () => api<{ id: string; name: string; color: string }[]>('/markers'),
  }),
  company: queryOptions({ queryKey: ['company'], queryFn: () => api<CompanySettings>('/settings/company') }),
  projects: queryOptions({ queryKey: ['projects'], queryFn: () => api<ProjectListItem[]>('/projects') }),
  project: (id: string) => queryOptions({ queryKey: ['projects', id], queryFn: () => api<ProjectDetail>(`/projects/${id}`) }),
  projectLookups: queryOptions({ queryKey: ['project-lookups'], queryFn: () => api<ProjectLookups>('/projects-lookups') }),
  projectActivities: (id: string) =>
    queryOptions({
      queryKey: ['projects', id, 'activities'],
      queryFn: () =>
        api<{ inherited: { id: string; name: string }[]; level: ActivityRow[]; effective: { id: string; name: string }[]; canEdit: boolean }>(
          `/projects/${id}/activities`,
        ),
    }),
  projectProgress: (id: string) =>
    queryOptions({
      queryKey: ['projects', id, 'progress'],
      queryFn: () => api<{ entries: { id: string; phaseId: string | null; date: string; pct: string }[] }>(`/projects/${id}/progress`),
    }),
  margins: queryOptions({
    queryKey: ['margins'],
    queryFn: () =>
      api<{ defaultMarginPct: string; canEditDefault: boolean; teams: { id: string; name: string; marginPct: string | null; canEdit: boolean }[] }>('/margins'),
  }),
  timeMonth: (employeeId: string | null, month: string) =>
    queryOptions({
      queryKey: ['time-month', employeeId, month],
      queryFn: () => api<TimeMonth>(`/time/month?month=${month}${employeeId ? `&employeeId=${employeeId}` : ''}`),
    }),
  timeEmployees: queryOptions({ queryKey: ['time-employees'], queryFn: () => api<{ id: string; shortcode: string; name: string; own: boolean }[]>('/time/employees') }),
  timeProjects: queryOptions({ queryKey: ['time-projects'], queryFn: () => api<BookableProject[]>('/time/projects') }),
  clock: queryOptions({ queryKey: ['clock'], queryFn: () => api<{ running: { startedAt: string; projectId: string; phaseId: string | null } | null }>('/time/clock') }),
  approvals: queryOptions({
    queryKey: ['approvals'],
    queryFn: () =>
      api<{
        timesheets: { employeeId: string; employee: string; month: string; submittedAt: string; gaps: number; findings: number; totals: { soll: number; ist: number } | null }[];
        absences: { id: string; employeeId: string; employee: string; type: string; dateFrom: string; dateTo: string; halfDayStart: boolean; halfDayEnd: boolean; comment: string | null }[];
      }>('/approvals'),
  }),
  counters: queryOptions({ queryKey: ['counters'], queryFn: () => api<{ freigaben: number }>('/counters'), refetchInterval: 60_000 }),
  absences: (year: number) =>
    queryOptions({
      queryKey: ['absences', year],
      queryFn: () => api<{ employees: { id: string; shortcode: string; name: string; teamName: string | null; own: boolean }[]; absences: AbsenceRow[] }>(`/absences?year=${year}`),
    }),
  absenceBalance: (employeeId: string | null, year: number) =>
    queryOptions({
      queryKey: ['absence-balance', employeeId, year],
      queryFn: () =>
        api<{ entitlement: number; carriedIn: number; carriedExpiresOn: string | null; expiredCarry: number; taken: number; requested: number; specialDays: number; remaining: number; note: string | null }>(`/absences/balance?year=${year}${employeeId ? `&employeeId=${employeeId}` : ''}`),
    }),
  absenceTypes: queryOptions({ queryKey: ['absence-types'], queryFn: () => api<{ id: string; name: string; kind: string; requiresApproval: boolean }[]>('/absence-types') }),
  costs: (year: number) => queryOptions({ queryKey: ['costs', year], queryFn: () => api<CostBookingRow[]>(`/costs?from=${year}-01-01&to=${year}-12-31`) }),
  costLookups: queryOptions({ queryKey: ['cost-lookups'], queryFn: () => api<CostLookups>('/costs-lookups') }),
  postingSummary: (year: number) =>
    queryOptions({
      queryKey: ['posting-summary', year],
      queryFn: () => api<{ month: string; number: number; name: string; planned: boolean; amountCents: number }[]>(`/postings/summary?year=${year}`),
    }),
  violations: (month: string) =>
    queryOptions({
      queryKey: ['violations', month],
      queryFn: () => api<{ employeeId: string; employee: string; team: string | null; date: string; rule: string; ruleLabel: string; severity: string; message: string }[]>(`/time/violations?month=${month}`),
    }),
  /* Phase 5: Rechenkern und Projektstände */
  projectStatus: queryOptions({
    queryKey: ['controlling', 'projects'],
    queryFn: () => api<{ options: { trafficYellowPct: number; trafficRedPct: number }; rows: StatusRow[] }>('/controlling/projects'),
  }),
  projectControlling: (id: string, from: string, to: string) =>
    queryOptions({
      queryKey: ['controlling', 'project', id, from, to],
      queryFn: () => api<ProjectControlling>(`/projects/${id}/controlling?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`),
    }),
  closingCheck: (id: string) =>
    queryOptions({
      queryKey: ['controlling', 'closing', id],
      queryFn: () => api<{ checks: ClosingCheck[] }>(`/projects/${id}/closing-check`),
    }),
  warnings: (scope: 'mine' | 'all') =>
    queryOptions({ queryKey: ['controlling', 'warnings', scope], queryFn: () => api<{ warnings: WarningRow[] }>(`/warnings?scope=${scope}`) }),
  warningCount: queryOptions({ queryKey: ['controlling', 'warning-count'], queryFn: () => api<{ mine: number }>('/warnings/count'), refetchInterval: 120_000 }),
  employeeRates: (id: string) =>
    queryOptions({ queryKey: ['employees', id, 'rates'], queryFn: () => api<{ windowMonths: number; months: RateMonth[] }>(`/employees/${id}/rates?months=6`) }),
  controllingSettings: queryOptions({
    queryKey: ['settings-controlling'],
    queryFn: () =>
      api<{ rateWindowMonths: number; warnBudgetHoursPct: number; warnBudgetProgressPct: number; warnProgressStaleDays: number; trafficYellowPct: number; trafficRedPct: number }>('/settings/controlling'),
  }),
  /* Phase 6: Ziele, Forecast, Zielkontrolle, Dashboard */
  targets: (year: number) => queryOptions({ queryKey: ['targets', year], queryFn: () => api<TargetsYear>(`/targets/${year}`) }),
  targetControl: (year: number) => queryOptions({ queryKey: ['target-control', year], queryFn: () => api<TargetControl>(`/target-control/${year}`) }),
  targetControlTeam: (year: number, teamId: string) =>
    queryOptions({
      queryKey: ['target-control', year, teamId],
      queryFn: () => api<{ months: string[]; rows: { projectId: string; number: string; name: string; status: string; orderIntake: Record<string, number>; forecast: Record<string, number>; orderIntakeSum: number; forecastSum: number }[] }>(`/target-control/${year}/teams/${teamId}`),
    }),
  forecast: queryOptions({ queryKey: ['forecast'], queryFn: () => api<ForecastList>('/forecast') }),
  projectForecast: (id: string) =>
    queryOptions({ queryKey: ['forecast', id], queryFn: () => api<{ versions: { id: string; createdOn: string; note: string | null; lines: Record<string, number> }[] }>(`/projects/${id}/forecast`) }),
  offers: queryOptions({ queryKey: ['offers'], queryFn: () => api<{ offers: OfferRow[] }>('/offers') }),
  dashboard: (from: string, to: string) => queryOptions({ queryKey: ['dashboard', from, to], queryFn: () => api<Dashboard>(`/dashboard?from=${from}&to=${to}`) }),
  /* Phase 7: Abrechnung und Zahlung, Liquidität */
  invoices: queryOptions({ queryKey: ['invoices'], queryFn: () => api<InvoiceListRow[]>('/invoices') }),
  invoice: (id: string) => queryOptions({ queryKey: ['invoices', id], queryFn: () => api<InvoiceDetail>(`/invoices/${id}`) }),
  incomingCount: queryOptions({ queryKey: ['incoming-invoices', 'count'], queryFn: () => api<{ approvals: number }>('/incoming-invoices-count'), refetchInterval: 120_000 }),
  invoiceCount: queryOptions({ queryKey: ['invoices', 'count'], queryFn: () => api<{ approvals: number }>('/invoices-count'), refetchInterval: 120_000 }),
  openItems: queryOptions({ queryKey: ['open-items'], queryFn: () => api<{ canManage: boolean; lastBalanceDate: string | null; items: OpenItem[] }>('/open-items') }),
  payments: (year: number) =>
    queryOptions({
      queryKey: ['payments', year],
      queryFn: () =>
        api<{ id: string; date: string; amountCents: number; reference: string | null; receiptNo: string | null; payer: string | null; bank: string | null; source: string; allocations: { invoiceId: string; number: string | null; amountCents: number; differenceCents: number; differenceLabel: string | null }[] }[]>(`/payments?year=${year}`),
    }),
  bankBalances: queryOptions({
    queryKey: ['bank-balances'],
    queryFn: () => api<{ accounts: { id: string; name: string; iban: string; isDefault: boolean; latest: { date: string; balanceCents: number } | null }[] }>('/bank-balances'),
  }),
  dunningProposal: queryOptions({
    queryKey: ['dunning', 'proposal'],
    queryFn: () => api<{ lastBalanceDate: string | null; paymentsCurrent: boolean; halfYear: string; baseRateMissing: boolean; rows: DunningProposalRow[] }>('/dunning/proposal'),
  }),
  interestRates: queryOptions({
    queryKey: ['dunning', 'interest-rates'],
    queryFn: () =>
      api<{ canEdit: boolean; halfYear: string; missing: boolean; rates: { validFrom: string; ratePct: string; updatedAt: string }[]; template: { validFrom: string; ratePct: string }[] }>('/interest-rates'),
  }),
  dunnings: queryOptions({
    queryKey: ['dunning', 'list'],
    queryFn: () => api<{ id: string; invoiceId: string; level: number; label: string; date: string; number: string | null; invoiceNumber: string; project: string; client: string | null; openCents: number; feeCents: number; interestCents: number; flatFeeCents: number }[]>('/dunnings'),
  }),
  dunning: (id: string) =>
    queryOptions({
      queryKey: ['dunning', id],
      queryFn: () => api<{ id: string; level: number; label: string; date: string; openCents: number; feeCents: number; interestCents: number; flatFeeCents: number; interestBasis: { days: number; periods: { from: string; to: string; ratePct: string; days: number }[] } | null; number: string | null; invoice: InvoiceDetail; others: { id: string; level: number; label: string; openCents: number; feeCents: number; interestCents: number; flatFeeCents: number; invoice: { id: string; number: string | null; invoiceDate: string; dueDate: string | null } }[] }>(`/dunnings/${id}`),
    }),
  dunningBlocks: queryOptions({
    queryKey: ['dunning', 'blocks'],
    queryFn: () => api<{ id: string; invoiceId: string | null; addressId: string | null; number: string | null; client: string | null; reason: string; until: string | null }[]>('/dunning-blocks'),
  }),
  dunningSettings: queryOptions({
    queryKey: ['settings-dunning'],
    queryFn: () =>
      api<{
        canEdit: boolean;
        levels: { level: number; label: string; daysAfterPrevious: number; feeCents: number }[];
        baseRates: { validFrom: string; ratePct: string }[];
        invoiceApprovalLimitCents: number;
        incomingApprovalLimitCents: number;
        invoiceNumberPattern: string;
        invoiceNumberPerUnit: boolean;
        offerNumberPattern: string;
        offerValidDays: number;
        dunningNumberPattern: string;
        paymentTermDays: number;
        warnBillableCents: number;
        warnBillableDays: number;
        vatTaxation: 'accrual' | 'cash';
        vatPeriod: 'month' | 'quarter';
        vatExtension: boolean;
        vatSpecialPrepaymentCents: number;
      }>('/settings/dunning'),
  }),
  liquidity: (params: string) => queryOptions({ queryKey: ['liquidity', params], queryFn: () => api<Liquidity>(`/liquidity?${params}`) }),
};
