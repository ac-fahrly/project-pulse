/** Antworttypen der Stammdaten-API (Phase 2). */
export interface EmployeeListItem {
  id: string;
  shortcode: string;
  firstName: string;
  lastName: string;
  personnelNo: string | null;
  teamId: string | null;
  teamName: string | null;
  orgUnitId: string | null;
  orgUnitName: string | null;
  categoryName: string | null;
  fte: string | null;
  employmentKind: 'Vollzeit' | 'Teilzeit' | null;
  status: 'aktiv' | 'künftig' | 'ausgetreten' | 'ohne Zeitraum';
  hasLogin: boolean;
  canEdit: boolean;
}

export interface BreakModel {
  statutory: boolean;
  windows: { start: string; end: string; minMinutes: number; maxMinutes: number }[];
}

export interface EmploymentPeriod {
  id: string;
  validFrom: string;
  validTo: string | null;
  categoryId: string;
  categoryName: string;
  isFreelancer: boolean;
  weekMinutes: number[];
  fte: string;
  employmentKind: string;
  vacationDaysPerYear: string | null;
  vacationDaysFirstYear: string | null;
  vacationDaysLastYear: string | null;
  shortDayMode: 'full_day' | 'hours';
  overtimeModel: 'none' | 'fixed_inclusive' | 'percent_inclusive';
  overtimeInclusiveValue: string | null;
  overtimeCapMinutes: number | null;
  breakModel: BreakModel | null;
  holidayCountry: string | null;
  holidayRegion: string | null;
}

export interface VersionRow {
  id: string;
  validFrom: string;
  validTo: string | null;
  [key: string]: unknown;
}

export interface EmployeeDetail {
  id: string;
  shortcode: string;
  personnelNo: string | null;
  firstName: string;
  lastName: string;
  title: string | null;
  businessEmail: string | null;
  businessPhone: string | null;
  businessMobile: string | null;
  privateStreet: string | null;
  privatePostalCode: string | null;
  privateCity: string | null;
  privatePhone: string | null;
  privateEmail: string | null;
  photo: string | null;
  notes: string | null;
  qualificationGroupIds: string[];
  user: { loginShortcode: string; displayName: string; email: string | null } | null;
  status: EmployeeListItem['status'];
  teamAssignments: { id: string; teamId: string; teamName: string; orgUnitName: string; validFrom: string }[];
  employmentPeriods: EmploymentPeriod[];
  salaryPeriods: (VersionRow & { grossMonthlyCents: number; employerSocialMonthlyCents: number })[] | null;
  freelancerRates: (VersionRow & { agreedRateCents: number; addOverheadShare: boolean })[] | null;
  hourlyRates: (VersionRow & { kind: 'project' | 'employee_cost'; orgUnitId: string | null; rateCents: number })[] | null;
  externalRates: (VersionRow & { scope: string; rateCents: number })[] | null;
  warnings: string[];
  access: { canEdit: boolean; canSeeSalary: boolean; canSeeExternalRates: boolean; canManageLogin: boolean };
}

export interface Lookups {
  categories: { id: string; name: string; countsAs: 'operative' | 'overhead' | 'none'; isFreelancer: boolean; active: boolean }[];
  qualificationGroups: { id: string; name: string; active: boolean }[];
  orgUnits: { id: string; name: string; parentId: string | null }[];
  teams: { id: string; name: string; orgUnitId: string; isOverhead: boolean; active: boolean }[];
}

export interface HolidayRegions {
  countries: { code: string; name: string; regions: { code: string; name: string }[] }[];
}

export interface CostType {
  id: string;
  templateNumber: number | null;
  parentId: string | null;
  number: number;
  name: string;
  kpiType: string;
  isImputed: boolean;
  isPassThrough: boolean;
  excludedFromRate: boolean;
  active: boolean;
}

export interface Address {
  id: string;
  kind: 'company' | 'person';
  name: string;
  name2: string | null;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  country: string;
  email: string | null;
  phone: string | null;
  website: string | null;
  vatId: string | null;
  roles: ('client' | 'participant' | 'subcontractor')[];
  paymentTermDays: number | null;
  clientType: 'private' | 'commercial' | 'public' | null;
  eInvoiceFormat: 'pdf' | 'xrechnung' | 'zugferd' | null;
  salutation: string | null;
  notes: string | null;
  active: boolean;
  contactCount?: number;
}

export interface Contact {
  id: string;
  salutation: string | null;
  firstName: string | null;
  lastName: string;
  function: string | null;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  isPrimary: boolean;
}

export interface ActivityRow {
  id: string;
  name: string;
  orgUnitId: string | null;
  hidesActivityId: string | null;
  active: boolean;
}

export interface CompanySettings {
  tenant: { name: string; country: string; region: string | null; firstFiscalYear: number | null; isDemo: boolean };
  profile: {
    street: string | null;
    postalCode: string | null;
    city: string | null;
    phone: string | null;
    email: string | null;
    website: string | null;
    taxNumber: string | null;
    vatId: string | null;
  } | null;
  options: { halfDayDec24: boolean; halfDayDec31: boolean };
  bankAccounts: { id: string; name: string; iban: string; bic: string | null; isDefault: boolean }[];
  workTimeStandards: { id: string; validFrom: string; weeklyMinutes: number }[];
}

export const ROLE_LABELS: Record<Address['roles'][number], string> = {
  client: 'Auftraggeber',
  participant: 'Projektbeteiligter',
  subcontractor: 'Nachunternehmer',
};

export const CLIENT_TYPE_LABELS = { private: 'privat', commercial: 'gewerblich', public: 'öffentlich' } as const;
export const E_INVOICE_LABELS = { pdf: 'PDF', xrechnung: 'XRechnung', zugferd: 'ZUGFeRD' } as const;
export const COUNTS_AS_LABELS = { operative: 'operativ (FTE des Teams)', overhead: 'Overhead (verteilt)', none: 'zählt nicht' } as const;

/* Phase 3: Projekte ------------------------------------------------------------------------------- */
export type ProjectStatus =
  | 'offer_preparation'
  | 'offer_submitted'
  | 'rejected'
  | 'commissioned'
  | 'in_progress'
  | 'paused'
  | 'warranty'
  | 'completed'
  | 'other';

export interface ProjectListItem {
  id: string;
  number: string;
  name: string;
  status: ProjectStatus;
  priority: 'low' | 'normal' | 'high';
  isOverheadProject: boolean;
  clientName: string | null;
  manager: { id: string; shortcode: string; name: string } | null;
  teamId: string | null;
  teamName: string | null;
  orgUnitId: string | null;
  orgUnitName: string | null;
  agreedFeeCents: number | null;
  planMinutes: number;
  markerIds: string[];
  favorite: boolean;
  canEdit: boolean;
}

export interface PhaseRow {
  id: string;
  parentId: string | null;
  sort: number;
  code: string | null;
  name: string;
  activeMode: 'locked' | 'time_only' | 'costs_revenue_only' | 'all';
  inPlanning: boolean;
  feeSource: 'manual' | 'fee_calc';
  isLeaf: boolean;
  depth: number;
  agreedFeeCents: number | null;
  planMinutes: number;
  progressWeight: string | null;
  subcontractorCents: number | null;
  /** NU-Wert aus Auftragspositionen (5.4.2), an der Phase gesperrt */
  subcontractLocked?: boolean;
  otherExternalCents: number | null;
  marginCents: number | null;
  budgetRateCents: number | null;
  budgetRateDate: string | null;
  budgetTeamLeaderName: string | null;
  progressPct: string | null;
  progressDate: string | null;
  markerIds: string[];
}

export interface ProjectDetail {
  id: string;
  /** 7.1/9.4 Umsatzsteuersatz (Standard 19 %) */
  vatRatePct: string;
  /** 7.1 USt nach Leistungszeitraum: Regelsatz, ermäßigt, 0 % oder fester Satz */
  vatMode: 'standard' | 'reduced' | 'reduced2' | 'zero' | 'manual';
  vatCountry: string | null;
  number: string;
  name: string;
  constructionProject: string | null;
  startDate: string | null;
  endDate: string | null;
  contractType: string | null;
  folderUrl: string | null;
  siteStreet: string | null;
  sitePostalCode: string | null;
  siteCity: string | null;
  siteCountry: string | null;
  clientAddressId: string | null;
  clientContactId: string | null;
  salutationOverride: string | null;
  photo: string | null;
  isOverheadProject: boolean;
  status: ProjectStatus;
  priority: 'low' | 'normal' | 'high';
  progressMode: 'phase_fee_weighted' | 'phase_custom_weighted' | 'total';
  timeBookingRule: 'project_and_phase' | 'phase_required' | 'locked';
  remarkRequired: boolean;
  profitMarginPct: string;
  notes: string | null;
  client: { id: string; name: string; salutation: string | null; paymentTermDays: number | null } | null;
  manager: { current: { employeeId: string; name: string } | null; history: { id: string; employeeId: string; name: string; validFrom: string }[] };
  team: { id: string; name: string } | null;
  orgUnit: { id: string; name: string } | null;
  statusHistory: { id: string; status: ProjectStatus; effectiveDate: string; rejectionReason: string | null; comment: string | null }[];
  commissioned: boolean;
  orderIntakes: { id: string; date: string; amountCents: number; kind: 'commission' | 'addendum'; description: string | null; addendumId: string | null; addendumNumber: string | null; lines: { phaseId: string; amountCents: number }[] }[] | null;
  /** 4.3 Nachträge des Projekts (eigene Ansätze mit Nummer und Status) */
  addenda: { id: string; number: string; name: string; status: 'draft' | 'sent' | 'commissioned' | 'rejected' | 'withdrawn'; acceptedOn: string | null }[];
  phases: PhaseRow[];
  totals: { agreedFeeCents: number | null; planMinutes: number; progressPct: string | null; earnedValueCents: number | null; totalProgress: { pct: string; date: string } | null };
  budgetBasis: { leader: { id: string; name: string } | null; rateCents: number | null; reason: string | null; date: string };
  measures: { key: string; value: string }[];
  markerIds: string[];
  externalRates: { id: string; scope: string; employeeId: string | null; qualificationGroupId: string | null; phaseId: string | null; validFrom: string; validTo: string | null; rateCents: number }[] | null;
  access: { canEdit: boolean; canSeeFees: boolean; canEditMargin: boolean; canDelete: boolean };
}

export interface ProjectLookups {
  nextNumber: string;
  employees: { id: string; shortcode: string; name: string; teamName: string | null }[];
  clients: { id: string; name: string; salutation: string | null }[];
  templates: { id: string; name: string }[];
  markers: { id: string; name: string; color: string }[];
  measureTypes: { key: string; name: string; unit: string }[];
  qualificationGroups: { id: string; name: string }[];
}

export const STATUS_LABELS: Record<ProjectStatus, string> = {
  offer_preparation: 'Angebotserstellung',
  offer_submitted: 'Angebot abgegeben',
  rejected: 'abgelehnt',
  commissioned: 'beauftragt',
  in_progress: 'in Bearbeitung',
  paused: 'ruht',
  warranty: 'Gewährleistung',
  completed: 'abgeschlossen',
  other: 'sonstiges',
};
export const CLOSED_STATUSES: ProjectStatus[] = ['completed', 'rejected'];
export const REJECTION_LABELS = { price: 'Preis', deadline: 'Termin', capacity: 'Kapazität', competitor: 'Mitbewerber', other: 'sonstiger Grund' } as const;
export const ACTIVE_MODE_LABELS = { all: 'alles erlaubt', time_only: 'nur Zeiterfassung', costs_revenue_only: 'nur Kosten und Leistungen', locked: 'gesperrt' } as const;
export const PRIORITY_LABELS = { low: 'niedrig', normal: 'normal', high: 'hoch' } as const;

/* Phase 4: Erfassung ------------------------------------------------------------------------------ */
export interface TimeEntryRow {
  id: string;
  date: string;
  projectId: string;
  projectNumber: string;
  projectName: string;
  systemKind: string | null;
  phaseId: string | null;
  phaseName: string | null;
  activityId: string | null;
  activityName: string | null;
  startTime: string | null;
  endTime: string | null;
  breakMinutes: number;
  durationMinutes: number;
  isAdditionalService: boolean;
  remark: string | null;
  source: 'manual' | 'holiday' | 'absence' | 'monthly_total';
  absenceId: string | null;
  editable: boolean;
}

export interface FindingRow {
  date: string;
  rule: string;
  ruleLabel: string;
  severity: 'notice' | 'warning' | 'violation';
  message: string;
}

export type MonthStatus = 'open' | 'submitted' | 'returned' | 'approved' | 'reopened';

export interface TimeMonth {
  employee: { id: string; shortcode: string; name: string; isFreelancer: boolean };
  month: string;
  status: MonthStatus;
  statusComment: string | null;
  days: { date: string; soll: number; ist: number; diff: number; holiday: string | null; weekday: number }[];
  entries: TimeEntryRow[];
  findings: FindingRow[];
  gaps: { missing: string[]; short: string[] };
  totals: {
    soll: number;
    ist: number;
    diff: number;
    sollToDate: number;
    istToDate: number;
    diffToDate: number;
    monthComplete: boolean;
    overtime: { raw: number; inclusive: number; credited: number } | null;
  };
  events: { action: string; reason: string | null; at: string }[];
  access: { editableFrom: string | null; canCorrect: boolean; canEditOwn: boolean; canSubmit: boolean; canApprove: boolean; canReopen: boolean; own: boolean };
}

export interface BookableProject {
  id: string;
  number: string;
  name: string;
  systemKind: string | null;
  favorite: boolean;
  rule: 'project_and_phase' | 'phase_required' | 'locked';
  remarkRequired: boolean;
  phases: { id: string; name: string; planMinutes: number | null; istMinutes: number | null }[];
  activities: { id: string; name: string }[];
}

export const MONTH_STATUS_LABELS: Record<MonthStatus, string> = {
  open: 'offen',
  submitted: 'eingereicht',
  returned: 'zurückgegeben',
  approved: 'freigegeben',
  reopened: 'wiedereröffnet',
};

export interface AbsenceRow {
  id: string;
  employeeId: string;
  absenceTypeId: string;
  typeName: string;
  kind: string;
  dateFrom: string;
  dateTo: string;
  halfDayStart: boolean;
  halfDayEnd: boolean;
  status: 'requested' | 'approved' | 'rejected' | 'cancelled';
  comment: string | null;
  decisionComment: string | null;
  canDecide: boolean;
  canCancel: boolean;
}

export const ABSENCE_STATUS_LABELS = { requested: 'beantragt', approved: 'genehmigt', rejected: 'abgelehnt', cancelled: 'storniert' } as const;
export const ABSENCE_COLORS: Record<string, string> = {
  vacation: '#0f766e',
  sick: '#dc2626',
  training: '#2563eb',
  special_leave: '#7c3aed',
  overtime_compensation: '#d97706',
  child_sick: '#db2777',
};

export interface CostBookingRow {
  id: string;
  text: string;
  documentNo: string | null;
  documentDate: string;
  costTypeId: string;
  costType: string;
  amountCents: number;
  isPlanned: boolean;
  isImputed: boolean;
  mode: 'once' | 'spread' | 'recurring';
  interval: string;
  periodFrom: string | null;
  periodTo: string | null;
  recurrenceUntil: string | null;
  vatRatePct: string | null;
  dueDate: string | null;
  source: 'manual' | 'import';
  importRef: string | null;
  splits: { id: string; orgUnitId: string | null; projectId: string | null; phaseId: string | null; sharePct: string; label: string }[];
}

export interface CostLookups {
  costTypes: { id: string; number: number; name: string; kpiType: string; isImputed: boolean; isPassThrough: boolean; bookable: boolean }[];
  orgUnits: { id: string; name: string }[];
  projects: { id: string; number: string; name: string; status: string }[];
  phases: { id: string; projectId: string; name: string }[];
}

/* Phase 5: Rechenkern und Projektstände (8.1–8.3, 9.3) ------------------------------------------- */

export type TrafficLight = 'green' | 'yellow' | 'red' | 'none';
export type RateSource = 'manual' | 'calculated' | 'org_unit_average' | 'freelancer' | 'none' | 'missing';

export interface Kpis {
  personnelCostCents: number | null;
  directCostCents: number | null;
  costSumCents: number | null;
  earnedValueCents: number | null;
  billedCents: number | null;
  billingPct: string | null;
  billableCents: number | null;
  orderReserveCents: number | null;
  hoursForecastMinutes: number | null;
  hoursReserveMinutes: number | null;
  costForecastCents: number | null;
  resultForecastCents: number | null;
  resultCurrentCents: number | null;
  costReserveCents: number | null;
  progressResultCents: number | null;
  progressResultPct: string | null;
  hoursPct: string | null;
  profitabilityCurrentPct: string | null;
  profitabilityForecastPct: string | null;
}

export interface Figures {
  agreedFeeCents: number | null;
  planMinutes: number;
  actualMinutes: number;
  unratedMinutes: number;
  progressPct: string | null;
  progressDate: string | null;
  firstEntryDate: string | null;
  lastEntryDate: string | null;
  personnelCents: number | null;
  directCents: number | null;
  subcontractorCents: number | null;
  otherExternalCents: number | null;
  marginCents: number | null;
  budgetRateCents: number | null;
  kpis: Kpis;
  light: TrafficLight;
}

export interface PhaseFigures extends Figures {
  id: string | null;
  parentId: string | null;
  code: string | null;
  name: string;
  depth: number;
  isLeaf: boolean;
}

export type WarningKind = 'hours_reserve_negative' | 'budget_consumed' | 'hours_without_budget' | 'progress_stale';

export interface StatusRow {
  id: string;
  number: string;
  name: string;
  status: ProjectStatus;
  isOverheadProject: boolean;
  progressMode: 'phase_fee_weighted' | 'phase_custom_weighted' | 'total';
  clientName: string | null;
  manager: string | null;
  teamId: string | null;
  teamName: string | null;
  orgUnitName: string | null;
  markerIds: string[];
  favorite: boolean;
  canEdit: boolean;
  canSeeFees: boolean;
  canSeeCosts: boolean;
  offerSumCents: number | null;
  orderSumCents: number | null;
  mainOrderCents: number | null;
  addendaOrderCents: number | null;
  openAddendaCents: number | null;
  openAddendaCount: number;
  totals: Figures & { lastProgressDate: string | null };
  phases: PhaseFigures[];
  warnings: { phaseId: string | null; kind: WarningKind; label: string; detail: string }[];
}

export interface ProjectControlling {
  project: { id: string; number: string; name: string; status: ProjectStatus; progressMode: StatusRow['progressMode']; isOverheadProject: boolean; profitMarginPct: string | null; teamName: string | null };
  canSeeFees: boolean;
  canSeeCosts: boolean;
  canEdit: boolean;
  options: { trafficYellowPct: number; trafficRedPct: number; rateWindowMonths: number };
  offerSumCents: number | null;
  orderSumCents: number | null;
  mainOrderCents: number | null;
  addendaOrderCents: number | null;
  openAddendaCents: number | null;
  openAddendaCount: number;
  totals: Figures & { lastProgressDate: string | null };
  phases: PhaseFigures[];
  period: {
    from: string | null;
    to: string | null;
    hours: { employeeId: string; employee: string; month: string; phaseId: string | null; minutes: number; rateCents: number | null; rateKind: string; rateSource: RateSource; amountCents: number | null }[];
    postings: { id: string; date: string; phaseId: string | null; amountCents: number; isImputed: boolean; sourceId: string; text: string | null; documentNo: string | null; costType: string }[];
    totals: { minutes: number; personnelCents: number | null; directCents: number | null };
  };
  hoursMatrix: { employeeId: string; employee: string; byPhase: Record<string, number>; total: number }[];
  measures: { key: string; label: string; unit: string; value: string; planHoursPer: string | null; actualHoursPer: string | null }[];
  openReceivablesCents: number | null;
  invoices: { id: string; number: string; invoiceDate: string; dueDate: string | null; grossCents: number; openCents: number; overdue: boolean; dunningLevel: number }[];
  closing: ClosingCheck[];
  warnings: { id: string; phaseId: string | null; kind: WarningKind; label: string; detail: string | null; detectedOn: string; acknowledgedAt: string | null }[];
}

export interface ClosingCheck {
  key: 'final_invoice' | 'open_items' | 'subcontractors' | 'progress' | 'timesheets';
  label: string;
  ok: boolean | null;
  detail?: string;
}

export interface WarningRow {
  id: string;
  projectId: string;
  projectNumber: string;
  projectName: string;
  phaseId: string | null;
  phaseName: string | null;
  kind: WarningKind;
  label: string;
  detail: string | null;
  detectedOn: string;
  acknowledgedAt: string | null;
  escalated: boolean;
  recipient: 'project_lead' | 'team_lead' | null;
  manager: string | null;
  canAcknowledge: boolean;
}

export interface RateMonth {
  month: string;
  window: string[];
  kind: 'operative' | 'overhead' | 'none' | 'freelancer';
  derivation: {
    inputs: { grossCents: number; socialCents: number; projectMinutes: number; overheadMinutes: number; materialCents: number; overheadSalaryCents: number; totalProjectMinutes: number };
    projectSharePct: string;
    terms: { grossProject: number; grossOverhead: number; social: number; office: number };
    projectRateCents: number;
    employeeCostRateCents: number | null;
  } | null;
  project: { rateCents: number | null; source: RateSource };
  employeeCost: { rateCents: number | null; source: RateSource };
  officeShareCents: number;
}

/* Phase 6: Ziele, Forecast, Zielkontrolle, Dashboard (Kap. 3, 5.6, 8.4, 8.5, 9.1, 9.2) ------------------ */

export type TargetKpi = 'revenue' | 'payments' | 'order_intake';
export const TARGET_KPI_LABELS: Record<TargetKpi, string> = { revenue: 'Umsatz', payments: 'Zahlungseingang', order_intake: 'Auftragseingang' };
export type Light = 'green' | 'yellow' | 'red' | 'none';
export interface Deviation { cents: number; pct: string | null }

export interface TargetsYear {
  year: number;
  canEdit: boolean;
  currentMonth: string;
  sets: { id: string; versionNo: number; status: 'draft' | 'released'; validFrom: string; reason: string | null; releasedAt: string | null }[];
  shownSetId: string | null;
  teams: {
    teamId: string;
    teamName: string;
    orgUnitId: string;
    avgTargetFte: string;
    fteMonths: { month: string; operativeFte: string; overheadShare: string; targetFte: string; storedFte: string | null; frozen: boolean }[];
    values: Record<TargetKpi, { perFteCents: number | null; yearCents: number; monthly: number[] }>;
    acquisition: { revenueTargetCents: number; plannedFeeCents: number; needCents: number; proposalPerFteCents: number | null };
  }[];
  log: { at: string; month: string; teamName: string; cause: string; causeLabel: string; employee: string | null; oldFte: string | null; newFte: string; oldAmountCents: number | null; newAmountCents: number }[];
}

export interface KpiControl {
  label: string;
  actualAvailable: boolean;
  months: { month: string; targetCents: number; actualCents: number; forecastCents: number | null; forecastAtQuarterStartCents: number | null; targetFte: string | null }[];
  targetToDate: number;
  actualToDate: number;
  targetDeviation: Deviation;
  forecastToDate: number | null;
  forecastDeviation: Deviation | null;
  yearTarget: number;
  projection: number;
  expectation: Deviation;
  targetPerFte: number | null;
  actualPerFte: number | null;
  light: Light;
  expectationLight: Light;
}

export interface Acquisition { openOffersCents: number; weightedOffersCents: number; offers: number; dueFollowUps: number; decided: number; won: number; hitRatePct: string | null }

export interface OfferRow {
  projectId: string;
  number: string;
  name: string;
  status: ProjectStatus;
  teamId: string | null;
  teamName: string | null;
  amountCents: number | null;
  probabilityPct: string;
  probabilityIsProposal: boolean;
  weightedCents: number | null;
  followUpDate: string | null;
  followUpDue: boolean;
  responsibleEmployeeId: string | null;
  responsible: string | null;
  expectedDecisionMonth: string | null;
  note: string | null;
  mine?: boolean;
  canEdit?: boolean;
}

export interface TargetControl {
  year: number;
  stichtag: string;
  options: { greenPct: number; redPct: number };
  released: boolean;
  version: { versionNo: number; releasedAt: string } | null;
  teams: { teamId: string; teamName: string; orgUnitId: string; avgTargetFteYtd: string | null; avgTargetFteYear: string | null; hasTargets: boolean; kpis: Record<TargetKpi, KpiControl>; acquisition: Acquisition }[];
  totals: { level: 'tenant' | 'org_unit'; id: string; name: string; kpis: Record<TargetKpi, Omit<KpiControl, 'label' | 'months' | 'targetPerFte' | 'actualPerFte'>> }[];
  offers: OfferRow[];
}

export interface ForecastList {
  today: string;
  horizon: string[];
  nextQuarter: string[];
  quarterStart: string;
  rows: { projectId: string; number: string; name: string; status: ProjectStatus; teamName: string | null; canEdit: boolean; orderReserveCents: number | null; billableCents: number | null; latest: { createdOn: string; lines: Record<string, number>; note: string | null } | null; versions: number; hasNextQuarter: boolean; missing: boolean }[];
}

export interface OfficeRow {
  level: 'tenant' | 'org_unit' | 'team';
  id: string;
  name: string;
  base: { orderIntakeCents: number; revenueCents: number | null; paymentsCents: number | null; payoutsCents: number | null; totalCostsCents: number | null; laborCostsCents: number | null; directCostsCents: number | null; subcontractorCostsCents: number | null; earnedValueChangeCents: number | null; projectMinutes: number; totalMinutes: number; fte: string; decidedOffers: number; wonOffers: number };
  kpis: { orderIntakePerFte: number | null; hitRatePct: string | null; revenuePerFte: number | null; officeResultCents: number | null; returnOnSalesPct: string | null; laborCostRatioPct: string | null; overheadFactor: string | null; avgOfficeRateCents: number | null; projectSharePct: string | null; paymentsPerFte: number | null; cashflowCents: number | null; cashflowPerFte: number | null };
  measures: { key: string; name: string; unit: string; hoursPerUnit: string }[];
}

export interface Dashboard {
  from: string;
  to: string;
  office: OfficeRow[];
  control: { year: number; stichtag: string; released: boolean; teams: { teamId: string; teamName: string; avgTargetFteYtd: string | null; kpis: Record<TargetKpi, Pick<KpiControl, 'label' | 'actualAvailable' | 'targetToDate' | 'actualToDate' | 'targetDeviation' | 'yearTarget' | 'projection' | 'expectation' | 'light' | 'expectationLight'>>; acquisition: Acquisition }[]; totals: TargetControl['totals'] } | null;
}

/* Phase 7: Abrechnung und Zahlung (Kap. 7), Liquiditätsplan (9.4) ------------------------------------- */

export type InvoiceKind = 'progress' | 'partial' | 'final' | 'cancellation' | 'partial_cancellation';
export type InvoiceStatus = 'draft' | 'in_approval' | 'released' | 'cancelled';
export const INVOICE_KIND_LABELS: Record<InvoiceKind, string> = { progress: 'Abschlagsrechnung', partial: 'Teilrechnung', final: 'Schlussrechnung', cancellation: 'Stornorechnung', partial_cancellation: 'Teilstornorechnung' };
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = { draft: 'Entwurf', in_approval: 'in Freigabe', released: 'freigegeben', cancelled: 'storniert' };

export interface InvoiceListRow {
  id: string;
  number: string | null;
  kind: InvoiceKind;
  status: InvoiceStatus;
  invoiceDate: string;
  dueDate: string | null;
  projectId: string;
  project: string;
  client: string | null;
  netCents: number;
  grossCents: number;
  payableCents: number;
  /** 4.3 Nachtragsnummer der Rechnungsfolge, null = Hauptvertrag */
  contract: string | null;
  paymentStatus: 'open' | 'partial' | 'overpaid' | 'paid' | 'paid_retention_open' | null;
  /** 7.3 Rechnungsstatus inkl. Mahnstufe, Inkasso, Zahlungsausfall, storniert, erledigt */
  docStatus: string | null;
  docStatusLabel: string | null;
  openCents: number;
  overdue: boolean;
  dunningLevel: number;
  createdBy: string | null;
  canApprove: boolean;
}

export interface InvoiceDetail {
  id: string;
  number: string | null;
  kind: InvoiceKind;
  kindLabel: string;
  status: InvoiceStatus;
  statusLabel: string;
  invoiceDate: string;
  dueDate: string | null;
  serviceFrom: string | null;
  serviceUntil: string | null;
  vatRatePct: string;
  /** USt-Satz von Hand (sonst nach Leistungszeitraum aus der zentralen Tabelle) */
  vatManual: boolean;
  vatAdjustmentCents: number | null;
  grossAdjustmentCents: number | null;
  passThroughCents: number | null;
  isManual: boolean;
  externalNumber: string | null;
  dunningDays: number | null;
  collectionSince: string | null;
  collectionNote: string | null;
  partialCancellations: { id: string; number: string | null; invoiceDate: string; grossCents: number | null; note: string | null }[];
  writeOffs: { id: string; date: string; amountCents: number | null; reason: string }[];
  carryOpenItems: boolean;
  previousOpen: { id: string; number: string | null; invoiceDate: string; openCents: number }[];
  passThroughAvailable: { id: string; date: string; description: string; receiptNo: string | null; amountCents: number; selected: boolean }[];
  /** 7.1 weiterberechenbare Reisekosten (6.4) */
  travelAvailable: { id: string; date: string; kind: string; description: string; netCents: number; employee: string; reportTitle: string; selected: boolean }[];
  netCents: number | null;
  vatCents: number | null;
  grossCents: number | null;
  /** Sicherheitseinbehalt aus der Honorarberechnung (4.2); nicht bei Schlussrechnungen */
  retentionPct: string;
  retentionCents: number | null;
  retentionMode: 'none' | 'cumulative' | 'invoice' | 'flat';
  retentionModeLabel: string;
  previousRetentionCents: number | null;
  /** Zahlbetrag = Brutto − Einbehalt (Schlussrechnung: + aufgelöster Einbehalt) */
  payableCents: number | null;
  /** 4.3 Rechnungsfolge */
  contract: { addendumId: string | null; number: string | null; name: string; label: string };
  /** 7.5 Empfänger am freigegebenen Beleg festgeschrieben */
  recipientFrozen: boolean;
  intro: string | null;
  note: string | null;
  format: string;
  returnComment: string | null;
  cancelsInvoiceId: string | null;
  lockedAt: string | null;
  createdBy: string | null;
  submittedBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  project: { id: string; number: string; name: string; status: ProjectStatus; teamName: string | null };
  client: { id: string; name: string; name2: string | null; street: string | null; postalCode: string | null; city: string | null; salutation: string | null; clientType: string | null; eInvoiceFormat: string | null; paymentTermDays: number | null } | null;
  issuer: { name: string; street?: string | null; postalCode?: string | null; city?: string | null; phone?: string | null; email?: string | null; taxNumber?: string | null; vatId?: string | null; bank: { name: string; iban: string; bic: string | null } | null };
  lines: { id: string; phaseId: string | null; kind: 'fee' | 'additional_cost' | 'time_fee' | 'deduction' | 'gross_adjustment' | 'pass_through'; description: string; cumulativeCents: number | null; previousCents: number | null; netCents: number | null; travelItemId?: string | null }[];
  basis: { phaseId: string; code: string | null; name: string; agreedFeeCents: number; previousCents: number; earnedCents: number; proposalCents: number }[];
  payments: { id: string; paymentId: string; date: string; reference: string | null; receiptNo: string | null; printNote: string | null; internalNote: string | null; amountCents: number; differenceCents: number; differenceReason: string | null; differenceLabel: string | null }[];
  dunnings: { id: string; level: number; label: string; date: string; number: string | null; feeCents: number; interestCents: number; flatFeeCents: number; openCents: number }[];
  state: {
    openCents: number;
    paidCents: number;
    paidVatCents: number;
    differenceCents: number;
    overdue: boolean;
    dunningLevel: number;
    blocked: boolean;
    docStatus: string | null;
    docStatusLabel: string | null;
    writeOffCents: number;
    partialCancelledCents: number;
  } | null;
  checks: { agreedFeeCents: number; earnedValueCents: number | null; billedCents: number; clientOpenCents: number; clientOpenCount: number; clientOverdueCount: number } | null;
  approvalLimitCents: number;
  needsManagement: boolean;
  access: { canEdit: boolean; canSubmit: boolean; canApprove: boolean; approveBlockedReason: string | null; canCancel: boolean; canPartialCancel: boolean; canManagePayments: boolean };
}

export interface OpenItem {
  id: string;
  projectId: string;
  clientAddressId: string | null;
  number: string;
  invoiceDate: string;
  dueDate: string | null;
  grossCents: number;
  paidCents: number;
  differenceCents: number;
  openCents: number;
  overdue: boolean;
  daysOverdue: number;
  dunningLevel: number;
  blocked: boolean;
  project: string;
  client: string | null;
  /** 7.3 Rechnungsstatus (Spec-Update 3b) */
  docStatus: string | null;
  docStatusLabel: string | null;
  payableCents: number;
  paidVatCents: number;
  writeOffCents: number;
  collectionSince: string | null;
}

export interface DunningProposalRow {
  invoiceId: string;
  number: string;
  projectId: string;
  project: string;
  client: string | null;
  consumer: boolean;
  dueDate: string;
  daysOverdue: number;
  openCents: number;
  currentLevel: number;
  lastDunningDate: string | null;
  blocked: boolean;
  next: { level: number; label: string; feeCents: number; interestCents: number; flatFeeCents: number } | null;
}

export interface Liquidity {
  view: 'payments' | 'accrual';
  months: string[];
  current: string;
  filtered: boolean;
  showOffice: boolean;
  rows: { key: string; label: string; group: 'in' | 'out' | 'result'; values: number[] }[];
  result: number[];
  balance: (number | null)[] | null;
  startBalance: { cents: number; date: string } | null;
}
