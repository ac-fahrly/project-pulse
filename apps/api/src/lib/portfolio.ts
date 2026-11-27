/**
 * 8.3/9.3 Kennzahlen je Projekt und Phase aus Rechenkern (bewertete Stunden), direkten Kosten (Hauptbuch) und
 * Phasen/Fortschritt (5.1, 5.5); aktive Warnungen und Ampel nach den Optionen des Mandanten.
 * Abgerechnetes Honorar ist bis Phase 7 (Rechnungen) immer 0.
 */
import { schema, inSeries, type Tx } from '@pulse/db';
import {
  addMonths,
  AFTER_COMMISSION,
  billableNotInvoiced,
  monthStart,
  performanceMissing,
  Decimal,
  forecastMissing,
  nextQuarterMonths,
  versionAt,
  hoursTrafficLight,
  phaseWarnings,
  projectKpis,
  type IsoDate,
  type ProgressMode,
  type ProjectKpis,
  type ProjectStatus,
  type TrafficLight,
  type WarningKind,
  type WarningOptions,
} from '@pulse/domain';
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { loadCore, type CoreData, type ValuedGroup } from './core';
import { billedByProject, loadInvoiceStates } from './billing';
import { loadForecasts } from './targets';
import { buildPhaseView } from './projects';

/** Warnungen nur für laufende Kundenprojekte (nicht Gemeinkosten-/Sonderprojekte). */
export const WARN_STATUSES: readonly ProjectStatus[] = ['commissioned', 'in_progress', 'warranty'];

export interface ControllingOptions {
  warn: WarningOptions;
  trafficYellowPct: number;
  trafficRedPct: number;
  rateWindowMonths: number;
  billableLimitCents: number;
  billableDays: number;
}

export async function controllingOptions(tx: Tx): Promise<ControllingOptions> {
  const [o] = await tx.select().from(schema.tenantOptions);
  return {
    warn: {
      budgetConsumedHoursPct: o?.warnBudgetHoursPct ?? 80,
      budgetConsumedProgressPct: o?.warnBudgetProgressPct ?? 80,
      progressStaleDays: o?.warnProgressStaleDays ?? 30,
    },
    trafficYellowPct: o?.trafficYellowPct ?? 80,
    trafficRedPct: o?.trafficRedPct ?? 100,
    rateWindowMonths: o?.rateWindowMonths ?? 3,
    billableLimitCents: o?.warnBillableCents ?? 1_000_000,
    billableDays: o?.warnBillableDays ?? 30,
  };
}

export interface PhaseFigures {
  /** null = Stunden/Kosten ohne Phase */
  id: string | null;
  parentId: string | null;
  code: string | null;
  name: string;
  depth: number;
  isLeaf: boolean;
  agreedFeeCents: number;
  planMinutes: number;
  actualMinutes: number;
  /** Stunden, für die kein Satz bestimmbar war (8.2, „Satz fehlt“) */
  unratedMinutes: number;
  progressPct: string | null;
  progressDate: string | null;
  firstEntryDate: IsoDate | null;
  lastEntryDate: IsoDate | null;
  personnelCents: number;
  directCents: number;
  subcontractorCents: number;
  otherExternalCents: number;
  marginCents: number | null;
  budgetRateCents: number | null;
  kpis: ProjectKpis;
  light: TrafficLight;
}

export interface WarningFinding {
  phaseId: string | null;
  kind: WarningKind;
  detail: string;
}

export interface ProjectFigures {
  project: typeof schema.project.$inferSelect;
  phases: PhaseFigures[];
  totals: Omit<PhaseFigures, 'id' | 'parentId' | 'code' | 'name' | 'depth' | 'isLeaf'> & { lastProgressDate: string | null };
  warnings: WarningFinding[];
  offerSumCents: number;
  orderSumCents: number;
  /** 9.3 Auftragssumme getrennt: Hauptvertrag und beauftragte Nachträge (Phasen mit Nachtrag), Summe = orderSumCents */
  mainOrderCents: number;
  addendaOrderCents: number;
  /** 9.3 offene Nachträge: versendetes Nachtragsangebot ohne Entscheidung (Betrag aus dem Angebotsbeleg, Stufe 4b) */
  openAddendaCents: number;
  openAddendaCount: number;
}

const hours = (m: number) => (m / 60).toLocaleString('de-DE', { maximumFractionDigits: 1 });

function kpisFor(fee: number, plan: number, actual: number, progress: string | null, personnel: number, direct: number, billedCents: number) {
  return projectKpis({
    agreedFeeCents: fee,
    billedCents,
    planMinutes: plan,
    actualMinutes: actual,
    progressPct: progress === null ? null : new Decimal(progress),
    personnelCostCents: personnel,
    directCostCents: direct,
  });
}

function describe(kind: WarningKind, plan: number, actual: number, progress: string | null, progressDate: string | null): string {
  switch (kind) {
    case 'hours_reserve_negative': {
      const forecast = progress ? Math.round((actual * 100) / Number(progress)) : actual;
      return `Prognose ${hours(forecast)} h über Plan ${hours(plan)} h`;
    }
    case 'budget_consumed':
      return `${Math.round((actual * 100) / plan)} % der Planstunden verbraucht bei ${progress === null ? 0 : Number(progress).toLocaleString('de-DE', { maximumFractionDigits: 1 })} % Fortschritt`;
    case 'hours_without_budget':
      return `${hours(actual)} h ohne Planstunden`;
    case 'progress_stale':
      return progressDate ? `letzte Meldung am ${progressDate.split('-').reverse().join('.')}` : 'noch kein Fortschritt erfasst';
    case 'forecast_missing':
      return 'kein Forecast für das nächste Quartal';
    case 'billable_not_invoiced':
      return 'Leistung nicht abgerechnet';
    case 'invoice_overdue':
      return 'Rechnung überfällig';
    case 'performance_missing':
      return 'Leistungsstand fehlt';
  }
}

/**
 * Lädt Kennzahlen für die angegebenen (oder alle Kunden- und Gemeinkosten-)Projekte.
 * `core` kann übergeben werden, wenn ein Aufrufer ihn schon geladen hat.
 */
export async function loadPortfolio(
  tx: Tx,
  today: IsoDate,
  opts: { projectIds?: readonly string[]; core?: CoreData; options?: ControllingOptions } = {},
): Promise<{ figures: ProjectFigures[]; core: CoreData; options: ControllingOptions }> {
  const ids = opts.projectIds;
  const projectFilter = ids ? inArray(schema.project.id, [...ids]) : sql`${schema.project.systemKind} is null`;
  if (ids && ids.length === 0) {
    return { figures: [], core: opts.core ?? (await loadCore(tx, { projectIds: [] })), options: opts.options ?? (await controllingOptions(tx)) };
  }
  const [projects, phases, progress, direct, intakes] = await inSeries(
    () => tx.select().from(schema.project).where(projectFilter),
    () => tx.select().from(schema.phase).where(ids ? inArray(schema.phase.projectId, [...ids]) : sql`true`),
    () =>
      tx
        .select({ projectId: schema.progressEntry.projectId, phaseId: schema.progressEntry.phaseId, progressPct: schema.progressEntry.progressPct, date: schema.progressEntry.date })
        .from(schema.progressEntry)
        .where(ids ? inArray(schema.progressEntry.projectId, [...ids]) : sql`true`)
        .orderBy(desc(schema.progressEntry.date), desc(schema.progressEntry.createdAt)),
    () =>
      tx
        .select({ projectId: schema.posting.projectId, phaseId: schema.posting.phaseId, cents: sql<number>`sum(${schema.posting.amountCents})::bigint` })
        .from(schema.posting)
        .where(
          and(
            isNotNull(schema.posting.projectId),
            eq(schema.posting.isPlanned, false),
            sql`${schema.posting.sourceType} <> 'invoice'`,
            ids ? inArray(schema.posting.projectId, [...ids]) : sql`true`,
          ),
        )
        .groupBy(schema.posting.projectId, schema.posting.phaseId),
    () => tx.select({ projectId: schema.orderIntake.projectId, date: schema.orderIntake.date }).from(schema.orderIntake),
  );
  // offene Nachträge: Angebot versendet, Nachtrag noch nicht entschieden
  const openOffers = await tx
    .select({ projectId: schema.offer.projectId, netCents: schema.offer.netCents })
    .from(schema.offer)
    .innerJoin(schema.feeCalculation, eq(schema.feeCalculation.id, schema.offer.calculationId))
    .where(
      and(
        eq(schema.offer.status, 'sent'),
        eq(schema.feeCalculation.kind, 'addendum'),
        eq(schema.feeCalculation.status, 'sent'),
        ids ? inArray(schema.offer.projectId, [...ids]) : sql`true`,
      ),
    );
  const projectIds = projects.map((p) => p.id);
  const core = opts.core ?? (await loadCore(tx, { projectIds }));
  const options = opts.options ?? (await controllingOptions(tx));
  const commissioned = new Set(intakes.map((i) => i.projectId));
  // 7.2/8.3 abgerechnetes Honorar aus den Erlösbuchungen; 7.3 offene Posten für die Warnungen
  const billed = await billedByProject(tx, ids);
  const invoiceStates = await loadInvoiceStates(tx, today, ids);
  // 9.3/10.2 „Forecast fehlt“: kein Forecast für das nächste Quartal 10 Tage vor Quartalsende
  const forecasts = await loadForecasts(tx);
  const nextQ = nextQuarterMonths(today);

  const valuedBy = new Map<string, ValuedGroup[]>();
  for (const v of core.valued) valuedBy.set(v.projectId, [...(valuedBy.get(v.projectId) ?? []), v]);
  const phasesBy = new Map<string, typeof phases>();
  for (const p of phases) phasesBy.set(p.projectId, [...(phasesBy.get(p.projectId) ?? []), p]);
  const progressBy = new Map<string, typeof progress>();
  for (const p of progress) progressBy.set(p.projectId, [...(progressBy.get(p.projectId) ?? []), p]);
  const directBy = new Map<string, typeof direct>();
  for (const d of direct) directBy.set(d.projectId!, [...(directBy.get(d.projectId!) ?? []), d]);

  const figures = projects.map((project): ProjectFigures => {
    const mode = project.progressMode as ProgressMode;
    // Gemeinkostenprojekte haben kein Budget: keine Ampel
    const light = (actual: number, plan: number): TrafficLight =>
      project.isOverheadProject ? 'none' : hoursTrafficLight(actual, plan, options.trafficYellowPct, options.trafficRedPct);
    const view = buildPhaseView(phasesBy.get(project.id) ?? [], progressBy.get(project.id) ?? [], [], mode);
    const valued = valuedBy.get(project.id) ?? [];
    const postings = directBy.get(project.id) ?? [];
    const known = new Set(view.rows.map((r) => r.id));
    const phaseKey = (id: string | null) => (id && known.has(id) ? id : null);

    // eigene Werte je Phase (Stunden, Personalkosten, direkte Kosten, erste/letzte Buchung)
    type Acc = { minutes: number; unrated: number; personnel: number; direct: number; billed: number; first: IsoDate | null; last: IsoDate | null };
    const empty = (): Acc => ({ minutes: 0, unrated: 0, personnel: 0, direct: 0, billed: 0, first: null, last: null });
    const own = new Map<string | null, Acc>();
    const acc = (id: string | null) => {
      let o = own.get(id);
      if (!o) own.set(id, (o = empty()));
      return o;
    };
    for (const v of valued) {
      const o = acc(phaseKey(v.phaseId));
      o.minutes += v.minutes;
      if (v.source === 'missing') o.unrated += v.minutes;
      o.personnel += v.amountCents;
      if (!o.first || v.firstDate < o.first) o.first = v.firstDate;
      if (!o.last || v.lastDate > o.last) o.last = v.lastDate;
    }
    for (const d of postings) acc(phaseKey(d.phaseId)).direct += Number(d.cents);
    for (const [phaseId, cents] of billed.get(project.id) ?? []) acc(phaseKey(phaseId)).billed += cents;

    const children = new Map<string | null, string[]>();
    for (const r of view.rows) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r.id]);
    const subtree = (id: string): Acc => {
      const base = { ...(own.get(id) ?? empty()) };
      for (const k of children.get(id) ?? []) {
        const s = subtree(k);
        base.minutes += s.minutes;
        base.unrated += s.unrated;
        base.personnel += s.personnel;
        base.direct += s.direct;
        base.billed += s.billed;
        if (s.first && (!base.first || s.first < base.first)) base.first = s.first;
        if (s.last && (!base.last || s.last > base.last)) base.last = s.last;
      }
      return base;
    };

    const rows: PhaseFigures[] = view.rows.map((r) => {
      const s = subtree(r.id);
      return {
        id: r.id,
        parentId: r.parentId,
        code: r.code,
        name: r.name,
        depth: r.depth,
        isLeaf: r.isLeaf,
        agreedFeeCents: r.agreedFeeCents,
        planMinutes: r.planMinutes,
        actualMinutes: s.minutes,
        unratedMinutes: s.unrated,
        progressPct: r.progressPct,
        progressDate: r.progressDate,
        firstEntryDate: s.first,
        lastEntryDate: s.last,
        personnelCents: s.personnel,
        directCents: s.direct,
        subcontractorCents: r.subcontractorCents,
        otherExternalCents: r.otherExternalCents,
        marginCents: r.marginCents,
        budgetRateCents: r.budgetRateCents,
        kpis: kpisFor(r.agreedFeeCents, r.planMinutes, s.minutes, r.progressPct, s.personnel, s.direct, s.billed),
        light: light(s.minutes, r.planMinutes),
      };
    });
    const loose = own.get(null);
    if (loose && (loose.minutes > 0 || loose.direct !== 0 || loose.billed !== 0)) {
      rows.push({
        id: null,
        parentId: null,
        code: null,
        name: view.rows.length ? 'ohne Phase' : 'Projekt (ohne Phasen)',
        depth: 0,
        isLeaf: true,
        agreedFeeCents: 0,
        planMinutes: 0,
        actualMinutes: loose.minutes,
        unratedMinutes: loose.unrated,
        progressPct: null,
        progressDate: null,
        firstEntryDate: loose.first,
        lastEntryDate: loose.last,
        personnelCents: loose.personnel,
        directCents: loose.direct,
        subcontractorCents: 0,
        otherExternalCents: 0,
        marginCents: null,
        budgetRateCents: null,
        kpis: kpisFor(0, 0, loose.minutes, null, loose.personnel, loose.direct, loose.billed),
        light: light(loose.minutes, 0),
      });
    }

    const all = [...own.values()];
    const totalMinutes = all.reduce((s, o) => s + o.minutes, 0);
    const totalPersonnel = all.reduce((s, o) => s + o.personnel, 0);
    const totalDirect = all.reduce((s, o) => s + o.direct, 0);
    const first = all.reduce<IsoDate | null>((m, o) => (o.first && (!m || o.first < m) ? o.first : m), null);
    const last = all.reduce<IsoDate | null>((m, o) => (o.last && (!m || o.last > m) ? o.last : m), null);
    const t = view.totals;
    const totals = {
      agreedFeeCents: t.agreedFeeCents,
      planMinutes: t.planMinutes,
      actualMinutes: totalMinutes,
      unratedMinutes: all.reduce((s, o) => s + o.unrated, 0),
      progressPct: t.progressPct,
      progressDate: t.totalProgress?.date ?? null,
      lastProgressDate: t.lastProgressDate,
      firstEntryDate: first,
      lastEntryDate: last,
      personnelCents: totalPersonnel,
      directCents: totalDirect,
      subcontractorCents: rows.filter((r) => r.isLeaf).reduce((s, r) => s + r.subcontractorCents, 0),
      otherExternalCents: rows.filter((r) => r.isLeaf).reduce((s, r) => s + r.otherExternalCents, 0),
      marginCents: null,
      budgetRateCents: null,
      kpis: kpisFor(t.agreedFeeCents, t.planMinutes, totalMinutes, t.progressPct, totalPersonnel, totalDirect, all.reduce((s, o) => s + o.billed, 0)),
      light: light(totalMinutes, t.planMinutes),
    };

    // 9.3 aktive Warnungen
    const warnings: WarningFinding[] = [];
    if (!project.isOverheadProject && WARN_STATUSES.includes(project.status as ProjectStatus)) {
      const push = (phaseId: string | null, kinds: WarningKind[], plan: number, actual: number, pct: string | null, pDate: string | null) => {
        for (const kind of kinds) warnings.push({ phaseId, kind, detail: describe(kind, plan, actual, pct, pDate) });
      };
      if (mode === 'total' || view.rows.length === 0) {
        const kinds = phaseWarnings(
          {
            planMinutes: t.planMinutes,
            actualMinutes: totalMinutes,
            progressPct: t.progressPct === null ? null : new Decimal(t.progressPct),
            progressDate: (t.lastProgressDate as IsoDate | null) ?? null,
            firstEntryDate: first,
            lastEntryDate: last,
          },
          today,
          options.warn,
        );
        push(null, kinds, t.planMinutes, totalMinutes, t.progressPct, t.lastProgressDate);
      } else {
        for (const r of rows.filter((x) => x.isLeaf)) {
          const kinds = phaseWarnings(
            {
              planMinutes: r.planMinutes,
              actualMinutes: r.actualMinutes,
              progressPct: r.progressPct === null ? null : new Decimal(r.progressPct),
              progressDate: r.progressDate as IsoDate | null,
              firstEntryDate: r.firstEntryDate,
              lastEntryDate: r.lastEntryDate,
            },
            today,
            options.warn,
          );
          // ohne Phase lässt sich kein Fortschritt melden: dort nur „Stunden ohne Budget“
          push(r.id, r.id === null ? kinds.filter((k) => k === 'hours_without_budget') : kinds, r.planMinutes, r.actualMinutes, r.progressPct, r.progressDate);
        }
      }
    }

    if (!project.isOverheadProject && WARN_STATUSES.includes(project.status as ProjectStatus)) {
      const latest = versionAt(forecasts.get(project.id) ?? [], today);
      const hasNext = !!latest && nextQ.some((m) => latest.lines[m] !== undefined);
      if (forecastMissing(today, hasNext)) warnings.push({ phaseId: null, kind: 'forecast_missing', detail: `kein Forecast für ${nextQ[0]!.slice(5, 7)}–${nextQ[2]!.slice(5, 7)}/${nextQ[0]!.slice(0, 4)}` });
      // Leistungsstand monatlich (Entscheidung Punkt 2): fehlt bis zum 5. der Leistungsstand für den Vormonat → Meldung an den PL
      if (view.rows.length && performanceMissing(t.lastProgressDate as IsoDate | null, today)) {
        const prev = addMonths(monthStart(today), -1);
        warnings.push({
          phaseId: null,
          kind: 'performance_missing',
          detail: `Leistungsstand für ${prev.slice(5, 7)}/${prev.slice(0, 4)} fehlt${t.lastProgressDate ? ` (letzter am ${t.lastProgressDate.split('-').reverse().join('.')})` : ''}`,
        });
      }
      // 9.3 „Leistung nicht abgerechnet“: abrechenbar über Grenze oder seit n Tagen ohne Rechnung (Bezug: letzte Rechnung, sonst Beauftragung)
      const own = invoiceStates.filter((i) => i.projectId === project.id);
      const lastInvoice = own.filter((i) => i.status === 'released' || i.status === 'cancelled').reduce<IsoDate | null>((m, i) => (!m || i.invoiceDate > m ? i.invoiceDate : m), null);
      const commission = intakes.filter((i) => i.projectId === project.id).reduce<string | null>((m, i) => (!m || i.date < m ? i.date : m), null);
      const billable = totals.kpis.billableCents;
      if (billableNotInvoiced(billable, lastInvoice ?? (commission as IsoDate | null), today, { limitCents: options.billableLimitCents, days: options.billableDays })) {
        warnings.push({ phaseId: null, kind: 'billable_not_invoiced', detail: `${(billable! / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })} abrechenbar${lastInvoice ? `, letzte Rechnung ${lastInvoice.split('-').reverse().join('.')}` : ', noch keine Rechnung'}` });
      }
    }
    // 9.3 „Rechnung überfällig“: Zahlungsziel überschritten, keine Mahnsperre (7.4); offene Mahnungen an den Projektleiter
    const overdue = invoiceStates.filter((i) => i.projectId === project.id && i.overdue && !i.blocked);
    if (overdue.length) {
      warnings.push({
        phaseId: null,
        kind: 'invoice_overdue',
        detail: overdue
          .map((i) => `${i.number} offen ${(i.openCents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}, fällig ${i.dueDate!.split('-').reverse().join('.')}${i.dunningLevel ? `, Mahnstufe ${i.dunningLevel}` : ''}`)
          .join('; '),
      });
    }

    const isOrder = AFTER_COMMISSION.includes(project.status as ProjectStatus) || commissioned.has(project.id);
    const isOffer = project.status === 'offer_preparation' || project.status === 'offer_submitted';
    const addendumPhase = new Set((phasesBy.get(project.id) ?? []).filter((p) => p.addendumId).map((p) => p.id));
    const addendaFee = view.rows.filter((r) => r.isLeaf && addendumPhase.has(r.id)).reduce((x, r) => x + r.agreedFeeCents, 0);
    const open = openOffers.filter((o) => o.projectId === project.id);
    return {
      project,
      phases: rows,
      totals,
      warnings,
      offerSumCents: isOffer ? t.agreedFeeCents : 0,
      orderSumCents: isOrder ? t.agreedFeeCents : 0,
      mainOrderCents: isOrder ? t.agreedFeeCents - addendaFee : 0,
      addendaOrderCents: isOrder ? addendaFee : 0,
      openAddendaCents: open.reduce((x, o) => x + o.netCents, 0),
      openAddendaCount: open.length,
    };
  });

  return { figures, core, options };
}

/** Gleicht erkannte Warnungen mit der Tabelle ab: neue anlegen, nicht mehr zutreffende als erledigt markieren. */
export async function syncWarnings(tx: Tx, tenantId: string, today: IsoDate, figures: readonly ProjectFigures[]): Promise<void> {
  const open = await tx.select().from(schema.projectWarning).where(sql`${schema.projectWarning.resolvedOn} is null`);
  const key = (projectId: string, phaseId: string | null, kind: string) => `${projectId}|${phaseId ?? ''}|${kind}`;
  const current = new Map<string, { projectId: string } & WarningFinding>();
  for (const f of figures) for (const w of f.warnings) current.set(key(f.project.id, w.phaseId, w.kind), { projectId: f.project.id, ...w });
  const covered = new Set(figures.map((f) => f.project.id));
  for (const o of open) {
    if (!covered.has(o.projectId)) continue;
    const k = key(o.projectId, o.phaseId, o.kind);
    const now = current.get(k);
    if (!now) await tx.update(schema.projectWarning).set({ resolvedOn: today }).where(eq(schema.projectWarning.id, o.id));
    else if (now.detail !== o.detail) await tx.update(schema.projectWarning).set({ detail: now.detail }).where(eq(schema.projectWarning.id, o.id));
    current.delete(k);
  }
  const rows = [...current.values()].map((w) => ({ tenantId, projectId: w.projectId, phaseId: w.phaseId, kind: w.kind, detail: w.detail, detectedOn: today }));
  if (rows.length) await tx.insert(schema.projectWarning).values(rows);
}
