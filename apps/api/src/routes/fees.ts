/**
 * Honorarmodul (4.2; Spec-Update 25.11.2026, Stufe 2a): Ansätze (Hauptvertrag/Nachtrag) mit Leistungsbildern und ihren
 * Rubriken (Bezugswert aus Kostenquelle oder manuell, Honorarzone frei/Punkte/Objektliste, Satz, Phasen mit
 * Teilleistungen, Zuschläge §§ 6/11/12/56, Erfolg/Malus) und Positionen (Besondere Leistungen, Zu-/Abschläge,
 * Pauschal-, Zeithonorar, Nebenkosten, Sonderpositionen); Rundung; Rechenkern `computeFees` (packages/domain, auch im
 * Browser). „Erbracht“ = Leistungsstand der zugeordneten Phasen (5.5, eine Quelle). Kostenermittlung DIN 276:2018 als
 * Quellen je Projekt (4.2.2). Honorarzuordnung „keine“/„automatisch“ (5.1.2), nach Beauftragung nur Nachträge (4.3).
 * Rechte: sehen mit „Honorare sehen“, ändern zusätzlich mit „Projekte pflegen“.
 */
import { schema, inSeries, type Db, type Tx } from '@pulse/db';
import { catalogFor, freezeCalculations, loadFeeCatalog } from '../lib/fee-catalog';
import {
  ADDENDUM_REASON_LABELS,
  ADDENDUM_REASONS,
  ADDENDUM_STATUS_LABELS,
  addendumNumber,
  addendumShort,
  BASIS_UNIT_LABELS,
  buildFeeInputs,
  canChangeAddendumStatus,
  computeFees,
  COST_STAGE_LABELS,
  defaultCostSource,
  HOAI2021_PROFILES,
  HOAI2021_TABLES,
  ITEM_KIND_LABELS,
  mapCoreLines,
  PHASE_SPANS,
  resolveProfile,
  RETENTION_MODE_LABELS,
  RETENTION_MODES,
  RIFT_TABLES,
  rollupPhases,
  UMBAU_MAX_PCT,
  ZONE_LABELS,
  ZONE_SCHEMES,
  type AddendumReason,
  type AddendumStatus,
  type CostEstimateStage,
  type CostSourceLike,
  type RetentionMode,
} from '@pulse/domain';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { lockedThrough } from '../lib/org';
import { isCommissioned, loadProjectRow, loadProjectScope, projectTarget } from '../lib/projects';
import { IdParams, zDate, zText } from '../lib/validation';

const zDec = (max = 1e13) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(/\./g, (m, i, str) => (str.includes(',') ? '' : m)).replace(',', '.'))
    .refine((v) => /^-?\d+(\.\d+)?$/.test(v) && Math.abs(Number(v)) <= max, 'Zahl ungültig');
const zKg = z.string().regex(/^[1-8][0-9]{2}([.][0-9]{1,2})?$/);
const zCentsAny = z.number().int().min(-100_000_000_00).max(100_000_000_00);

/** Leistungsbild mit Rubriken (Funktionsbeschreibung 4.2.1, Anleitung 4.2) */
const ServiceBody = z
  .object({
    id: z.uuid(),
    kind: z.literal('hoai'),
    profileKey: z.string().regex(/^[a-z0-9_]{1,60}$/),
    label: zText(200),
    shortCode: zText(20),
    printNote: zText(1000),
    internalNote: zText(2000),
    printService: z.boolean().default(true),
    basisMode: z.enum(['manual', 'costs']).default('manual'),
    basis: zDec().nullable().default(null),
    costSourceId: z.uuid().nullable().default(null),
    costOptions: z
      .object({
        chargeability: z.record(zKg, z.number().min(0).max(100)),
        technikSelbstGeplant: z.boolean(),
        mvbCents: z.number().int().min(0),
        tragwerkIngenieurbau: z.boolean(),
        earthworksCents: z.number().int().min(0),
        ibwCents: z.number().int().min(0),
        laneFactor: z.number().min(0.5).max(1),
        anlagengruppen: z.array(z.string().regex(/^4[1-8]0$/)).max(8),
        mvbAssistant: z
          .object({
            rows: z.array(z.object({ label: z.string().max(200), qty: zDec(1e9), unitValueCents: z.number().int().min(0), valueFactor: zDec(10) })).max(50),
            phaseFactors: z.record(z.string(), zDec(10)),
          })
          .nullable(),
      })
      .partial()
      .nullable()
      .default(null),
    zoneMode: z.enum(['free', 'points', 'object']).default('free'),
    zone: z.number().int().min(1).max(5),
    zonePoints: z.record(z.string(), z.number().int().min(0).max(15)).nullable().default(null),
    objectRef: zText(300),
    ratePct: zDec(100),
    fixedBaseFeeCents: z.number().int().min(0).nullable().default(null),
    outsideMode: z.enum(['free', 'rift', 'extrapolate']).default('rift'),
    phases: z
      .array(
        z.object({
          lp: z.number().int().min(1).max(9),
          pct: zDec(100),
          teilleistungen: z.array(z.string().max(4)).max(30).nullable().default(null),
          basis: zDec().nullable().default(null),
          tlPct: z.record(z.string().max(4), zDec(100)).nullable().default(null),
        }),
      )
      .max(9)
      .nullable()
      .default(null),
    extraPhases: z.array(z.object({ key: z.string().min(1).max(20), name: z.string().trim().min(1).max(200), pct: zDec(100) })).max(10).nullable().default(null),
    surchargePct: zDec(100).nullable().default(null),
    adjustPct: zDec(100).nullable().default(null),
    repairLph8Pct: zDec(100).nullable().default(null),
    repetition: z.number().int().min(0).max(99).default(0),
    successPct: zDec(100).nullable().default(null),
    tgaZones: z.array(z.object({ zone: z.number().int().min(1).max(3), costsCents: z.number().int().min(0) })).max(3).nullable().default(null),
    textForm: z.boolean().default(false),
  })
  .strict();

/** Positionen: Besondere Leistungen, Zu-/Abschläge, Pauschal-, Zeithonorar, Nebenkosten, Sonderpositionen */
const ItemBody = z
  .object({
    id: z.uuid(),
    serviceId: z.uuid().nullable().default(null),
    kind: z.enum(['special', 'surcharge', 'deduction', 'additional', 'flat', 'time', 'special_total']),
    label: z.string().trim().min(1).max(200),
    detailText: zText(2000),
    calc: z.enum(['pct', 'qty', 'flat']),
    pct: zDec(1000).nullable().default(null),
    pctBasis: z.enum(['base_fee', 'lph_sum', 'service_total', 'net_total']).nullable().default(null),
    qty: zDec(1e9).nullable().default(null),
    unit: zText(20),
    unitPriceCents: z.number().int().min(0).nullable().default(null),
    amountCents: zCentsAny.nullable().default(null),
    optional: z.boolean().default(false),
    printMode: z.enum(['print', 'no_detail', 'name_only', 'hidden']).default('print'),
  })
  .strict();

const CalcBody = z
  .object({
    name: z.string().trim().min(1).max(200),
    basis: z.enum(['hoai2021', 'free']),
    vatRatePct: zDec(100),
    retentionPct: zDec(100),
    mappingMode: z.enum(['none', 'auto']),
    distributeSurcharges: z.boolean(),
    note: zText(2000),
    retentionMode: z.enum(RETENTION_MODES),
    retentionFlatCents: z.number().int().min(0).max(100_000_000_00),
    reason: z.enum(ADDENDUM_REASONS).nullable(),
    offeredOn: zDate.nullable(),
    roundingStepCents: z.number().int().min(0).max(100_000_00).nullable(),
    roundingTargetCents: z.number().int().min(0).nullable(),
    carryOpenItems: z.boolean(),
  })
  .partial()
  .strict();

type CalcRow = typeof schema.feeCalculation.$inferSelect;

/** Kostenquellen (DIN 276) je Projekt */
async function loadSources(tx: Tx, projectIds: readonly string[]) {
  if (!projectIds.length) return [];
  const estimates = await tx.select().from(schema.costEstimate).where(inArray(schema.costEstimate.projectId, [...projectIds]));
  const lines = estimates.length ? await tx.select().from(schema.costEstimateLine).where(inArray(schema.costEstimateLine.estimateId, estimates.map((e) => e.id))) : [];
  return estimates.map((e) => ({ ...e, stage: e.stage as CostEstimateStage, lines: lines.filter((l) => l.estimateId === e.id) }));
}

/** 5.5 Leistungsstand je Phase (neuester Eintrag) mit Teilleistungen – Quelle für „erbracht“ */
async function latestProgress(tx: Tx, projectIds: readonly string[]) {
  if (!projectIds.length) return new Map<string, { pct: number; items: Record<string, number> | null }>();
  const rows = await tx
    .select({ phaseId: schema.progressEntry.phaseId, pct: schema.progressEntry.progressPct, items: schema.progressEntry.items })
    .from(schema.progressEntry)
    .where(inArray(schema.progressEntry.projectId, [...projectIds]))
    .orderBy(desc(schema.progressEntry.date), desc(schema.progressEntry.createdAt));
  const out = new Map<string, { pct: number; items: Record<string, number> | null }>();
  for (const r of rows) if (r.phaseId && !out.has(r.phaseId)) out.set(r.phaseId, { pct: Number(r.pct), items: (r.items as Record<string, number> | null) ?? null });
  return out;
}

/** Ansätze eines (oder aller) Projekte mit Berechnung; erbracht aus dem Leistungsstand der zugeordneten Phasen. */
export async function loadCalculations(tx: Tx, projectIds?: readonly string[]) {
  if (projectIds && projectIds.length === 0) return [];
  const calcs = await tx
    .select()
    .from(schema.feeCalculation)
    .where(projectIds ? inArray(schema.feeCalculation.projectId, [...projectIds]) : undefined)
    .orderBy(asc(schema.feeCalculation.sort), asc(schema.feeCalculation.createdAt));
  if (!calcs.length) return [];
  const pids = [...new Set(calcs.map((c) => c.projectId))];
  const catalog = await loadFeeCatalog(tx);
  const [positions, sources, phases, progress] = await inSeries(
    () => tx.select().from(schema.feePosition).where(inArray(schema.feePosition.calculationId, calcs.map((c) => c.id))).orderBy(asc(schema.feePosition.sort)),
    () => loadSources(tx, pids),
    () => tx.select({ id: schema.phase.id, feeKey: schema.phase.feeKey, projectId: schema.phase.projectId }).from(schema.phase).where(inArray(schema.phase.projectId, pids)),
    () => latestProgress(tx, pids),
  );
  return calcs.map((c) => {
    const pos = positions.filter((p) => p.calculationId === c.id);
    const srcs = sources.filter((s) => s.projectId === c.projectId) as unknown as CostSourceLike[];
    const inputs = buildFeeInputs(pos, srcs);
    const delivered: Record<string, number> = {};
    const deliveredItems: Record<string, number> = {};
    for (const ph of phases) {
      if (!ph.feeKey?.startsWith(`${c.id}:`)) continue;
      const key = ph.feeKey.slice(c.id.length + 1);
      const pr = progress.get(ph.id);
      if (!pr) continue;
      delivered[key] = pr.pct;
      for (const [k, v] of Object.entries(pr.items ?? {})) deliveredItems[`${key}:${k}`] = v;
    }
    const result = computeFees({
      ...inputs,
      catalog: catalogFor(catalog, c.catalogSnapshot),
      vatRatePct: c.vatRatePct,
      rounding: { stepCents: c.roundingStepCents, targetNetCents: c.roundingTargetCents },
      mode: 'offer',
      delivered,
      deliveredItems,
    });
    return { calc: c, positions: pos, inputs, result, sources: srcs };
  });
}

/** Phasen der automatischen Zuordnung (Schlüssel mit Ansatz-Präfix); Nachtrag-Phasen mit Nachtragsnummer („N01-LP3“). */
function mappingFor(entry: Awaited<ReturnType<typeof loadCalculations>>[number], multiple: boolean) {
  const short = entry.calc.kind === 'addendum' ? addendumShort(entry.calc.addendumNo!) : null;
  const mapped = mapCoreLines(entry.result, entry.calc.distributeSurcharges).map((m) => ({
    ...m,
    code: short ? (m.code ? `${short}-${m.code}` : short) : m.code,
    key: `${entry.calc.id}:${m.key}`,
    parentKey: m.parentKey ? `${entry.calc.id}:${m.parentKey}` : multiple ? `${entry.calc.id}:root` : null,
  }));
  if (multiple) mapped.unshift({ key: `${entry.calc.id}:root`, parentKey: null, code: null, name: entry.calc.name, amountCents: 0, sort: -1 });
  return mapped;
}

/** Einbehalt eines Ansatzes zur Anzeige (Rechnungen rechnen kumulativ, invoices.ts) */
function retentionPreview(c: CalcRow, grossCents: number) {
  if (c.retentionMode === 'none') return 0;
  if (c.retentionMode === 'flat') return Math.min(c.retentionFlatCents, grossCents);
  return Math.round((grossCents * Number(c.retentionPct)) / 100);
}

function serviceRow(tenantId: string, calcId: string, sort: number, s: z.infer<typeof ServiceBody>): typeof schema.feePosition.$inferInsert {
  return {
    id: s.id,
    tenantId,
    calculationId: calcId,
    sort,
    kind: 'hoai',
    label: s.label ?? null,
    profileKey: s.profileKey,
    basis: s.basis ?? '0',
    basisSource: s.basisMode === 'costs' ? 'cost_estimate' : 'manual',
    basisMode: s.basisMode,
    costSourceId: s.costSourceId,
    costOptions: s.costOptions,
    zone: s.zone,
    zoneMode: s.zoneMode,
    zonePoints: s.zonePoints,
    objectRef: s.objectRef ?? null,
    ratePct: s.ratePct,
    fixedBaseFeeCents: s.fixedBaseFeeCents,
    outsideMode: s.outsideMode,
    phases: s.phases,
    extraPhases: s.extraPhases,
    surchargePct: s.surchargePct,
    adjustPct: s.adjustPct,
    repairLph8Pct: s.repairLph8Pct,
    repetition: s.repetition,
    successPct: s.successPct,
    tgaZones: s.tgaZones,
    textForm: s.textForm,
    shortCode: s.shortCode ?? null,
    printNote: s.printNote ?? null,
    internalNote: s.internalNote ?? null,
    printService: s.printService,
  };
}

function itemRow(tenantId: string, calcId: string, sort: number, i: z.infer<typeof ItemBody>): typeof schema.feePosition.$inferInsert {
  return {
    id: i.id,
    tenantId,
    calculationId: calcId,
    sort,
    kind: i.kind,
    serviceId: i.serviceId,
    label: i.label,
    detailText: i.detailText ?? null,
    calc: i.calc,
    pct: i.pct,
    pctBasis: i.pctBasis,
    qty: i.qty,
    unit: i.unit ?? null,
    unitPriceCents: i.unitPriceCents,
    amountCents: i.amountCents,
    optional: i.optional,
    printMode: i.printMode,
  };
}

async function projectAccess(req: FastifyRequest, tx: Tx, projectId: string, edit: boolean) {
  const project = await loadProjectRow(tx, projectId);
  const scope = await loadProjectScope(tx);
  const target = projectTarget(scope, projectId, req.auth.today);
  if (!req.auth.can('project.view', target)) throw new HttpError(404, 'not_found', 'Projekt nicht gefunden.');
  req.auth.require('fee.view', target);
  if (edit) req.auth.require('project.edit', target);
  return { project, target };
}

/** 4.3 Status eines Nachtrags (auch aus dem Angebotsbeleg, 4.2.3): versendet, beauftragt (Phasen, Auftragseingang), abgelehnt, zurückgezogen */
export async function changeAddendumStatus(req: FastifyRequest, tx: Tx, calc: CalcRow, status: AddendumStatus, date: string) {
  if (calc.kind !== 'addendum') throw new HttpError(400, 'validation', 'Nur Nachträge haben einen eigenen Status.');
  const from = calc.status as AddendumStatus;
  if (from === status) return;
  if (!canChangeAddendumStatus(from, status)) throw new HttpError(409, 'conflict', `Von „${ADDENDUM_STATUS_LABELS[from]}“ nach „${ADDENDUM_STATUS_LABELS[status]}“ ist nicht möglich.`);
  if (date > req.auth.today) throw new HttpError(400, 'validation', 'Das Datum liegt in der Zukunft.');
  const set: Partial<typeof schema.feeCalculation.$inferInsert> = { status };
  if (status === 'sent') set.offeredOn = date;
  if (status === 'commissioned') {
    const history = await tx.select({ status: schema.projectStatusHistory.status }).from(schema.projectStatusHistory).where(eq(schema.projectStatusHistory.projectId, calc.projectId));
    if (!isCommissioned(history)) throw new HttpError(409, 'conflict', 'Nachträge werden nach der Beauftragung des Hauptvertrags beauftragt; vorher gehört die Leistung in den Hauptvertrag.');
    const locked = await lockedThrough(tx);
    if (locked && date <= locked) throw new HttpError(409, 'in_locked_period', `Der Zeitraum bis ${locked} ist gesperrt.`);
    const [entry] = (await loadCalculations(tx, [calc.projectId])).filter((c) => c.calc.id === calc.id);
    await commissionAddendum(tx, req.auth.tenantId, entry!, date);
    await freezeCalculations(tx, { calcId: calc.id });
    set.acceptedOn = date;
  }
  await tx.update(schema.feeCalculation).set(set).where(eq(schema.feeCalculation.id, calc.id));
}

export async function calcAccess(req: FastifyRequest, tx: Tx, id: string, edit: boolean) {
  const [calc] = await tx.select().from(schema.feeCalculation).where(eq(schema.feeCalculation.id, id));
  if (!calc) throw new HttpError(404, 'not_found', 'Ansatz nicht gefunden.');
  return { calc, ...(await projectAccess(req, tx, calc.projectId, edit)) };
}

/**
 * 5.1.2 „automatisch“ für den Hauptvertrag: Phasen anlegen bzw. aktualisieren (Schlüssel fee_key), wegfallende
 * Positionen auf 0 setzen. Nach der Beauftragung ändert sich das Honorar nur über Nachträge (4.3, Spec-Update
 * 25.11.2026): dann wird ein Unterschied abgelehnt. Nachtrag-Phasen (addendum_id) bleiben unberührt.
 */
async function applyMapping(tx: Tx, tenantId: string, projectId: string) {
  const all = await loadCalculations(tx, [projectId]);
  const auto = all.filter((c) => c.calc.mappingMode === 'auto' && c.calc.kind === 'main');
  const desired = auto.flatMap((c) => mappingFor(c, auto.length > 1));
  const phases = (await tx.select().from(schema.phase).where(eq(schema.phase.projectId, projectId))).filter((p) => !p.addendumId);
  const history = await tx.select({ status: schema.projectStatusHistory.status }).from(schema.projectStatusHistory).where(eq(schema.projectStatusHistory.projectId, projectId));
  const commissioned = isCommissioned(history);
  const keyed = new Map(phases.filter((p) => p.feeKey).map((p) => [p.feeKey!, p]));
  // Erstübernahme: vorhandene Leistungsphasen (Code LP1…) ohne Schlüssel übernehmen, wenn genau ein Leistungsbild zugeordnet wird
  const lpOnly = desired.filter((d) => d.code?.startsWith('LP'));
  const singleProfile = new Set(lpOnly.map((d) => d.key.split(':').slice(0, 2).join(':'))).size === 1 && !desired.some((d) => d.parentKey);
  if (keyed.size === 0 && singleProfile) {
    for (const d of lpOnly) {
      const match = phases.find((p) => !p.feeKey && p.code === d.code && !phases.some((c) => c.parentId === p.id));
      if (match) keyed.set(d.key, match);
    }
  }
  const diffs: { phaseId: string | null; key: string; amountCents: number }[] = [];
  for (const d of desired) {
    const existing = keyed.get(d.key);
    const delta = d.amountCents - (existing?.agreedFeeCents ?? 0);
    if (delta !== 0) diffs.push({ phaseId: existing?.id ?? null, key: d.key, amountCents: delta });
  }
  for (const p of phases) {
    if (p.feeKey && !desired.some((d) => d.key === p.feeKey) && p.agreedFeeCents !== 0) diffs.push({ phaseId: p.id, key: p.feeKey, amountCents: -p.agreedFeeCents });
  }
  const total = diffs.reduce((s, d) => s + d.amountCents, 0);
  if (commissioned && diffs.length > 0) {
    throw Object.assign(
      new HttpError(409, 'addendum_required', `Das Projekt ist beauftragt: Die Änderung des Honorars (${(total / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })}) wird als Nachtrag angelegt (4.3).`),
      { findings: diffs },
    );
  }
  // Phasen anlegen/aktualisieren (Eltern vor Kindern)
  const idOf = new Map<string, string>();
  let maxSort = Math.max(0, ...phases.map((p) => p.sort));
  for (const d of desired.sort((a, b) => (a.parentKey ? 1 : 0) - (b.parentKey ? 1 : 0) || a.sort - b.sort)) {
    const existing = keyed.get(d.key);
    const parentId = d.parentKey ? (idOf.get(d.parentKey) ?? keyed.get(d.parentKey)?.id ?? null) : null;
    if (existing) {
      await tx
        .update(schema.phase)
        .set({ feeKey: d.key, feeSource: 'fee_calc', agreedFeeCents: d.amountCents, name: existing.feeKey ? d.name : existing.name, parentId: existing.feeKey ? parentId : existing.parentId })
        .where(eq(schema.phase.id, existing.id));
      idOf.set(d.key, existing.id);
    } else {
      maxSort += 1;
      const [row] = await tx
        .insert(schema.phase)
        .values({ tenantId, projectId, parentId, sort: maxSort, code: d.code, name: d.name, feeKey: d.key, feeSource: 'fee_calc', agreedFeeCents: d.amountCents })
        .returning({ id: schema.phase.id });
      idOf.set(d.key, row!.id);
    }
  }
  for (const p of phases) {
    if (p.feeKey && !desired.some((d) => d.key === p.feeKey)) await tx.update(schema.phase).set({ agreedFeeCents: 0 }).where(eq(schema.phase.id, p.id));
  }
  return { changed: diffs.length, totalChangeCents: total };
}

/**
 * 4.3 Beauftragung eines Nachtrags: je Honorarposition eine Phase mit Nachtragsnummer („N01-LP3“), getrennt budgetierbar;
 * Auftragseingang zum Annahmedatum mit Zeilen je Phase. Erst ab hier zählt der Nachtrag im Controlling.
 */
async function commissionAddendum(tx: Tx, tenantId: string, entry: Awaited<ReturnType<typeof loadCalculations>>[number], acceptedOn: string) {
  const mapped = mappingFor(entry, false);
  if (!mapped.length || entry.result.netCents === 0) throw new HttpError(409, 'conflict', 'Der Nachtrag hat noch kein Honorar.');
  const phases = await tx.select().from(schema.phase).where(eq(schema.phase.projectId, entry.calc.projectId));
  let maxSort = Math.max(0, ...phases.map((p) => p.sort));
  const idOf = new Map<string, string>();
  for (const d of mapped.sort((a, b) => (a.parentKey ? 1 : 0) - (b.parentKey ? 1 : 0) || a.sort - b.sort)) {
    maxSort += 1;
    const [row] = await tx
      .insert(schema.phase)
      .values({
        tenantId,
        projectId: entry.calc.projectId,
        parentId: d.parentKey ? (idOf.get(d.parentKey) ?? null) : null,
        sort: maxSort,
        code: d.code,
        name: d.name,
        feeKey: d.key,
        feeSource: 'fee_calc',
        agreedFeeCents: d.amountCents,
        addendumId: entry.calc.id,
      })
      .returning({ id: schema.phase.id });
    idOf.set(d.key, row!.id);
  }
  const total = mapped.reduce((s, m) => s + m.amountCents, 0);
  const [oi] = await tx
    .insert(schema.orderIntake)
    .values({ tenantId, projectId: entry.calc.projectId, date: acceptedOn, amountCents: total, kind: 'addendum', description: `${entry.calc.number} ${entry.calc.name}`, addendumId: entry.calc.id })
    .returning({ id: schema.orderIntake.id });
  const lines = mapped.filter((m) => m.amountCents !== 0).map((m) => ({ tenantId, orderIntakeId: oi!.id, phaseId: idOf.get(m.key)!, amountCents: m.amountCents }));
  if (lines.length) await tx.insert(schema.orderIntakeLine).values(lines);
  return { totalCents: total, phases: mapped.length };
}

/** 4.2.3 Inhalt des Angebotsbelegs eines Ansatzes (Leistungsbilder mit Rechenweg, Positionen, Summen, Kopf) */
export async function offerPayload(req: FastifyRequest, tx: Tx, id: string) {
  const { calc, project } = await calcAccess(req, tx, id, false);
  const [entry] = (await loadCalculations(tx, [calc.projectId])).filter((c) => c.calc.id === id);
  const [client, profile, banks, [tenantRow]] = await inSeries(
    () => (project.clientAddressId ? tx.select().from(schema.address).where(eq(schema.address.id, project.clientAddressId)) : Promise.resolve([])),
    () => tx.select().from(schema.tenantProfile),
    () => tx.select().from(schema.bankAccount),
    () => tx.select({ name: schema.tenant.name }).from(schema.tenant).where(eq(schema.tenant.id, req.auth.tenantId)),
  );
  const c = client[0];
  const rowOf = (pid: string) => entry!.positions.find((p) => p.id === pid);
  const catalog = catalogFor(await loadFeeCatalog(tx), entry!.calc.catalogSnapshot);
  return {
    calc: { ...entry!.calc },
    project: { id: project.id, number: project.number, name: project.name, constructionProject: project.constructionProject },
    client: c ? { name: c.name, name2: c.name2, street: c.street, postalCode: c.postalCode, city: c.city, salutation: project.salutationOverride ?? c.salutation } : null,
    issuer: { name: tenantRow?.name ?? '', ...(profile[0] ?? {}), bank: banks.find((b) => b.isDefault) ?? banks[0] ?? null },
    services: entry!.result.services
      .filter((s) => rowOf(s.id)?.printService !== false)
      .map((s) => {
        const r = resolveProfile(s.profileKey, catalog)!;
        const p = r.profile;
        const row = rowOf(s.id)!;
        // 4.2.3 wahlweise mitgedruckt: Honorarzonenermittlung (Punkte bzw. Objektliste) und Kostenermittlung (Quelle)
        const scheme = ZONE_SCHEMES[s.profileKey];
        const zoneDetail =
          row.zoneMode === 'points' && scheme && row.zonePoints
            ? { mode: 'points' as const, rows: scheme.merkmale.map((m) => ({ text: m.text, max: m.max, points: (row.zonePoints as Record<string, number>)[String(m.nr)] ?? 0 })), objectRef: null }
            : row.zoneMode === 'object' && row.objectRef
              ? { mode: 'object' as const, rows: [], objectRef: row.objectRef.split('|').slice(1).join(' · ') }
              : null;
        return { ...s, section: p.section, profileName: p.name, unitLabel: r.custom?.unitLabel ?? BASIS_UNIT_LABELS[s.unit], ruleSet: r.custom ? 'Regelwerk' : 'HOAI', zoneLabel: ZONE_LABELS[s.zone - 1], printNote: row.printNote, umbauPct: row.surchargePct, zoneDetail, costSourceId: row.basisMode === 'costs' ? (row.costSourceId ?? defaultCostSource(entry!.sources as unknown as { id: string; stage: CostEstimateStage }[])?.id ?? null) : null };
      }),
    items: entry!.positions
      .filter((p) => p.kind !== 'hoai' && p.printMode !== 'hidden')
      .map((p) => ({ id: p.id, serviceId: p.serviceId, kind: p.kind, label: p.label, detailText: p.printMode === 'print' ? p.detailText : null, nameOnly: p.printMode === 'name_only', optional: p.optional, calc: p.calc, pct: p.pct, qty: p.qty, unit: p.unit, unitPriceCents: p.unitPriceCents, amountCents: entry!.result.lines.find((l) => l.key === `item:${p.id}`)?.agreedCents ?? 0 })),
    lines: entry!.result.lines,
    result: { ...entry!.result, retentionCents: retentionPreview(entry!.calc, entry!.result.grossCents) },
    costSources: (entry!.sources as unknown as { id: string; stage: CostEstimateStage; lines: { code: string; amountCents: number; label?: string | null }[] }[]).map((x) => ({ id: x.id, stageLabel: COST_STAGE_LABELS[x.stage], lines: x.lines.map((l) => ({ code: l.code, label: l.label ?? null, amountCents: l.amountCents })) })),
  };
}

export async function feeRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /**
   * Leistungsbilder für die Auswahl: HOAI 2021 (mit Bürotafeln und eigener Teilleistungsbewertung) und die Leistungsbilder
   * der weiteren Regelwerke des Mandanten (2.4, Stufe 2b); Tafelbereich inkl. RifT, Spannen, Umbau-Höchstwert, Punktsystem.
   */
  app.get('/hoai/profiles', async (req) =>
    req.auth.db(async (tx) => {
      const catalog = await loadFeeCatalog(tx);
      const keys = [...HOAI2021_PROFILES.map((p) => p.key), ...(catalog.profiles ?? []).map((p) => p.key)];
      return keys.map((key) => {
        const r = resolveProfile(key, catalog)!;
        const t = r.table;
        return {
          ...r.profile,
          group: r.custom ? catalog.ruleSetNames[r.custom.ruleSet] ?? 'Weitere Regelwerke' : r.profile.group,
          ruleSet: r.custom ? (catalog.ruleSetNames[r.custom.ruleSet] ?? null) : 'HOAI 2021',
          custom: !!r.custom,
          unchecked: r.custom?.unchecked ?? false,
          tableSource: r.tableSource,
          zones: ZONE_LABELS.slice(0, t.zones),
          unit: t.unit,
          unitLabel: r.custom?.unitLabel ?? BASIS_UNIT_LABELS[t.unit],
          tableSection: t.section,
          min: t.rows[0]?.[0] ?? null,
          max: t.rows.at(-1)?.[0] ?? null,
          riftMax: r.rift && r.rift.length > 1 ? r.rift.at(-1)![0] : null,
          spans: r.custom ? {} : (PHASE_SPANS[key] ?? {}),
          umbauMaxPct: r.custom ? null : (UMBAU_MAX_PCT[key] ?? null),
          zoneScheme: r.custom ? null : (ZONE_SCHEMES[key] ?? null),
          teilleistungen: r.teilleistungen,
          teilleistungenChanged: r.teilleistungenChanged,
          costKgs: r.custom?.costKgs ?? null,
        };
      });
    }),
  );

  app.get('/hoai/tables/:key', async (req) => {
    const { key } = z.object({ key: z.string() }).parse(req.params);
    const t = HOAI2021_TABLES.find((x) => x.key === key);
    if (!t) throw new HttpError(404, 'not_found', 'Honorartafel nicht gefunden.');
    return { ...t, rift: RIFT_TABLES[key] ?? null };
  });

  /** Honorarberechnung eines Projekts: Ansätze mit Leistungsbildern, Positionen, Ergebnis, Zuordnung, Kostenquellen. */
  app.get('/projects/:id/fees', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { project, target } = await projectAccess(req, tx, id, false);
      // „Auftrag fest“ (2.4): beauftragter Hauptvertrag hält seine Katalogwerte fest (auch für vor Stufe 2b beauftragte Projekte)
      const history0 = await tx.select({ status: schema.projectStatusHistory.status }).from(schema.projectStatusHistory).where(eq(schema.projectStatusHistory.projectId, id));
      if (isCommissioned(history0)) await freezeCalculations(tx, { projectId: id, kind: 'main' });
      const { ruleSetNames: _names, ...catalog } = await loadFeeCatalog(tx);
      const [all, phases, sources, history, client] = await inSeries(
        () => loadCalculations(tx, [id]),
        () => tx.select().from(schema.phase).where(eq(schema.phase.projectId, id)),
        () => loadSources(tx, [id]),
        () => tx.select({ status: schema.projectStatusHistory.status }).from(schema.projectStatusHistory).where(eq(schema.projectStatusHistory.projectId, id)),
        () => (project.clientAddressId ? tx.select({ clientType: schema.address.clientType }).from(schema.address).where(eq(schema.address.id, project.clientAddressId)) : Promise.resolve([])),
      );
      const autoCount = all.filter((c) => c.calc.mappingMode === 'auto' && c.calc.kind === 'main').length;
      const { rollup } = rollupPhases(phases);
      const relevant = defaultCostSource(sources);
      return {
        project: { id: project.id, number: project.number, name: project.name, vatRatePct: project.vatRatePct, commissioned: isCommissioned(history), consumer: client[0]?.clientType === 'private' },
        canEdit: req.auth.can('project.edit', target),
        retentionModes: RETENTION_MODE_LABELS,
        addendumReasons: ADDENDUM_REASON_LABELS,
        itemKinds: ITEM_KIND_LABELS,
        calculations: all.map((c) => {
          const addendum = c.calc.kind === 'addendum';
          const mapping = c.calc.mappingMode === 'auto' ? mappingFor(c, !addendum && autoCount > 1) : [];
          const pending = addendum
            ? []
            : mapping.filter((m) => {
                const ph = phases.find((p) => p.feeKey === m.key);
                return !ph || ph.agreedFeeCents !== m.amountCents;
              });
          return {
            ...c.calc,
            statusLabel: c.calc.status ? ADDENDUM_STATUS_LABELS[c.calc.status as AddendumStatus] : null,
            reasonLabel: c.calc.reason ? ADDENDUM_REASON_LABELS[c.calc.reason as AddendumReason] : null,
            retentionModeLabel: RETENTION_MODE_LABELS[c.calc.retentionMode as RetentionMode],
            rows: c.positions,
            result: { ...c.result, retentionCents: retentionPreview(c.calc, c.result.grossCents) },
            mapping: mapping.map((m) => {
              const ph = phases.find((p) => p.feeKey === m.key);
              return { ...m, code: ph?.code ?? m.code, phaseAmountCents: ph?.agreedFeeCents ?? null };
            }),
            mappingPending: pending.length > 0,
          };
        }),
        phases: phases.filter((p) => rollup.get(p.id)?.isLeaf).map((p) => ({ id: p.id, code: p.code, name: p.name, agreedFeeCents: p.agreedFeeCents, feeSource: p.feeSource, feeKey: p.feeKey, addendumId: p.addendumId })),
        sources: sources.map((e) => ({ id: e.id, stage: e.stage, stageLabel: COST_STAGE_LABELS[e.stage], date: e.date, note: e.note, dinVersion: e.dinVersion, lines: e.lines.map((l) => ({ code: l.code, label: l.label, amountCents: l.amountCents, qty: l.qty, unit: l.unit, unitPriceCents: l.unitPriceCents, mvbCents: l.mvbCents })) })),
        relevantSourceId: relevant?.id ?? null,
        catalog,
      };
    });
  });

  app.post('/projects/:id/fees', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = CalcBody.extend({ kind: z.enum(['main', 'addendum']).default('main') }).parse(req.body ?? {});
    return req.auth.db(async (tx) => {
      const { project } = await projectAccess(req, tx, id, true);
      const existing = await tx.select().from(schema.feeCalculation).where(eq(schema.feeCalculation.projectId, id));
      // 4.3 Nachtrag: Nummer je Projekt fortlaufend, nie neu vergeben (Nachträge werden nicht gelöscht, nur zurückgezogen)
      const no = body.kind === 'addendum' ? Math.max(0, ...existing.map((c) => c.addendumNo ?? 0)) + 1 : null;
      const [row] = await tx
        .insert(schema.feeCalculation)
        .values({
          tenantId: req.auth.tenantId,
          projectId: id,
          name: body.name ?? (no ? `Nachtrag ${addendumShort(no)}` : existing.some((c) => c.kind === 'main') ? `Ansatz ${existing.length + 1}` : 'Hauptauftrag'),
          basis: body.basis ?? 'hoai2021',
          vatRatePct: body.vatRatePct ?? project.vatRatePct,
          retentionPct: body.retentionPct ?? '0',
          retentionMode: body.retentionMode ?? (body.retentionPct && Number(body.retentionPct) > 0 ? 'cumulative' : 'none'),
          retentionFlatCents: body.retentionFlatCents ?? 0,
          mappingMode: no ? 'auto' : (body.mappingMode ?? 'none'),
          distributeSurcharges: body.distributeSurcharges ?? true,
          sort: no ? 100 + no : existing.length,
          note: body.note ?? null,
          kind: body.kind,
          addendumNo: no,
          number: no ? addendumNumber(project.number, no) : null,
          status: no ? 'draft' : null,
          reason: no ? (body.reason ?? 'planning_change') : null,
          offeredOn: no ? (body.offeredOn ?? null) : null,
          roundingStepCents: body.roundingStepCents ?? null,
          roundingTargetCents: body.roundingTargetCents ?? null,
        })
        .returning({ id: schema.feeCalculation.id });
      return { id: row!.id };
    });
  });

  app.patch('/fee-calculations/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = CalcBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const { calc } = await calcAccess(req, tx, id, true);
      if (calc.kind === 'addendum') {
        if (body.mappingMode === 'none') throw new HttpError(400, 'validation', 'Nachträge werden immer automatisch den Phasen zugeordnet (4.3).');
        const money = ['basis', 'vatRatePct', 'distributeSurcharges', 'roundingStepCents', 'roundingTargetCents'] as const;
        if (calc.status === 'commissioned' && money.some((k) => body[k] !== undefined)) throw new HttpError(409, 'conflict', 'Der Nachtrag ist beauftragt; das Honorar ist festgeschrieben.');
      }
      await tx.update(schema.feeCalculation).set(body).where(eq(schema.feeCalculation.id, id));
      // zurück auf „keine“: Phasen behalten ihr Honorar, werden aber wieder von Hand gepflegt
      if (calc.mappingMode === 'auto' && body.mappingMode === 'none') {
        const phases = await tx.select().from(schema.phase).where(eq(schema.phase.projectId, calc.projectId));
        for (const p of phases.filter((x) => x.feeKey?.startsWith(`${id}:`))) await tx.update(schema.phase).set({ feeKey: null, feeSource: 'manual' }).where(eq(schema.phase.id, p.id));
      }
      return { ok: true };
    });
  });

  app.delete('/fee-calculations/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { calc } = await calcAccess(req, tx, id, true);
      if (calc.kind === 'addendum') throw new HttpError(409, 'conflict', 'Nachträge werden nicht gelöscht, sondern zurückgezogen; die Nummer bleibt (4.3).');
      // 7.5: Ansätze mit versendeten Angeboten bleiben (GoBD); Angebotsentwürfe gehen mit
      const offers = await tx.select({ id: schema.offer.id, status: schema.offer.status }).from(schema.offer).where(eq(schema.offer.calculationId, id));
      if (offers.some((o) => o.status !== 'draft')) throw new HttpError(409, 'conflict', 'Zu diesem Ansatz gibt es versendete Angebote (GoBD, 7.5); er kann nicht gelöscht werden.');
      if (offers.length) await tx.delete(schema.offer).where(eq(schema.offer.calculationId, id));
      const phases = await tx.select().from(schema.phase).where(eq(schema.phase.projectId, calc.projectId));
      for (const p of phases.filter((x) => x.feeKey?.startsWith(`${id}:`))) await tx.update(schema.phase).set({ feeKey: null, feeSource: 'manual' }).where(eq(schema.phase.id, p.id));
      await tx.delete(schema.feeCalculation).where(eq(schema.feeCalculation.id, id));
      return { ok: true };
    });
  });

  /**
   * Inhalt eines Ansatzes speichern (automatisches Speichern der Oberfläche): Leistungsbilder und Positionen ersetzen;
   * IDs bleiben (Zuordnungsschlüssel der Phasen). Ergebnis wird sofort berechnet und zurückgegeben.
   */
  app.put('/fee-calculations/:id/content', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.object({ services: z.array(ServiceBody).max(30), items: z.array(ItemBody).max(200) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const { calc } = await calcAccess(req, tx, id, true);
      if (calc.kind === 'addendum' && calc.status === 'commissioned') throw new HttpError(409, 'conflict', 'Der Nachtrag ist beauftragt; weitere Änderungen als neuer Nachtrag (4.3).');
      if (calc.basis === 'free' && body.services.length) throw new HttpError(400, 'validation', 'Ein freier Ansatz enthält keine HOAI-Leistungsbilder.');
      const serviceIds = new Set(body.services.map((s) => s.id));
      const catalog = catalogFor(await loadFeeCatalog(tx), calc.catalogSnapshot);
      for (const s of body.services) {
        const resolved = resolveProfile(s.profileKey, catalog);
        if (!resolved) throw new HttpError(400, 'validation', `Unbekanntes Leistungsbild: ${s.profileKey}`);
        const { profile, table } = resolved;
        if (s.zone > table.zones) throw new HttpError(400, 'validation', `${profile.name} hat nur ${table.zones} Honorarzonen.`);
        for (const ph of s.phases ?? []) if (!profile.phases.some((x) => x.lp === ph.lp)) throw new HttpError(400, 'validation', `${profile.name} hat keine Leistungsphase ${ph.lp}.`);
      }
      for (const i of body.items) if (i.serviceId && !serviceIds.has(i.serviceId)) throw new HttpError(400, 'validation', 'Die Position gehört zu einem unbekannten Leistungsbild.');
      const rows = [...body.services.map((s, i) => serviceRow(req.auth.tenantId, id, i, s)), ...body.items.map((it, i) => itemRow(req.auth.tenantId, id, 1000 + i, it))];
      // Rechnet die Berechnung? (Fehler früh melden)
      const sources = (await loadSources(tx, [calc.projectId])) as unknown as CostSourceLike[];
      try {
        computeFees({ ...buildFeeInputs(rows as never, sources), catalog, vatRatePct: calc.vatRatePct, mode: 'offer' });
      } catch (e) {
        throw new HttpError(400, 'validation', (e as Error).message);
      }
      await tx.delete(schema.feePosition).where(eq(schema.feePosition.calculationId, id));
      // erst Leistungsbilder, dann Positionen (Fremdschlüssel service_id)
      const svcRows = rows.filter((r) => r.kind === 'hoai');
      const itemRows = rows.filter((r) => r.kind !== 'hoai');
      if (svcRows.length) await tx.insert(schema.feePosition).values(svcRows);
      if (itemRows.length) await tx.insert(schema.feePosition).values(itemRows);
      const [entry] = (await loadCalculations(tx, [calc.projectId])).filter((c) => c.calc.id === id);
      return { ok: true, result: entry!.result };
    });
  });

  /** 5.1.2 automatische Zuordnung des Hauptvertrags an die Phasen übernehmen (nach der Beauftragung nur über Nachträge). */
  app.post('/projects/:id/fees/apply', async (req) => {
    const { id } = IdParams.parse(req.params);
    z.object({}).strict().parse(req.body ?? {});
    return req.auth.db(async (tx) => {
      await projectAccess(req, tx, id, true);
      return applyMapping(tx, req.auth.tenantId, id);
    });
  });

  /** 4.3 Status eines Nachtrags: versendet (Angebotsdatum), beauftragt (Annahmedatum → Phasen, Auftragseingang), abgelehnt, zurückgezogen. */
  app.post('/fee-calculations/:id/status', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.object({ status: z.enum(['draft', 'sent', 'commissioned', 'rejected', 'withdrawn']), date: zDate.optional() }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const { calc } = await calcAccess(req, tx, id, true);
      await changeAddendumStatus(req, tx, calc, body.status, body.date ?? req.auth.today);
      return { ok: true };
    });
  });

  /* 4.2.2 Kostenermittlung DIN 276:2018 – Quellen je Projekt --------------------------------------------- */

  app.put('/projects/:id/cost-estimates/:stage', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { stage } = z.object({ stage: z.enum(['estimate', 'calculation', 'tender', 'final']) }).parse(req.params);
    const body = z
      .object({
        date: zDate,
        note: zText(500),
        lines: z
          .array(
            z.object({
              code: zKg,
              label: zText(200),
              amountCents: z.number().int().min(0),
              qty: zDec(1e9).nullable().default(null),
              unit: zText(20),
              unitPriceCents: z.number().int().min(0).nullable().default(null),
              mvbCents: z.number().int().min(0).default(0),
            }),
          )
          .max(400),
      })
      .strict()
      .parse(req.body);
    return req.auth.db(async (tx) => {
      await projectAccess(req, tx, id, true);
      const [row] = await tx
        .insert(schema.costEstimate)
        .values({ tenantId: req.auth.tenantId, projectId: id, stage, date: body.date, note: body.note ?? null, dinVersion: '2018' })
        .onConflictDoUpdate({ target: [schema.costEstimate.tenantId, schema.costEstimate.projectId, schema.costEstimate.stage], set: { date: body.date, note: body.note ?? null } })
        .returning({ id: schema.costEstimate.id });
      await tx.delete(schema.costEstimateLine).where(eq(schema.costEstimateLine.estimateId, row!.id));
      const seen = new Set<string>();
      const lines = body.lines.filter((l) => (l.amountCents > 0 || l.mvbCents > 0) && !seen.has(l.code) && seen.add(l.code));
      // keine Doppelzählung: eine Kostengruppe und ihre Untergruppen nicht zugleich mit Betrag
      for (const l of lines) {
        const parent = lines.find((p) => p !== l && l.code.startsWith(p.code.replace(/0+$/, '')) && p.code.replace(/0+$/, '').length < l.code.replace(/0+$/, '').length && p.amountCents > 0 && l.amountCents > 0);
        if (parent) throw new HttpError(400, 'validation', `KG ${parent.code} und ihre Untergruppe ${l.code} haben beide einen Betrag (Doppelzählung).`);
      }
      if (lines.length) {
        await tx.insert(schema.costEstimateLine).values(
          lines.map((l) => ({ tenantId: req.auth.tenantId, estimateId: row!.id, code: l.code, label: l.label ?? null, amountCents: l.amountCents, qty: l.qty, unit: l.unit ?? null, unitPriceCents: l.unitPriceCents, mvbCents: l.mvbCents })),
        );
      }
      return { ok: true, id: row!.id };
    });
  });

  app.delete('/projects/:id/cost-estimates/:stage', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { stage } = z.object({ stage: z.enum(['estimate', 'calculation', 'tender', 'final']) }).parse(req.params);
    return req.auth.db(async (tx) => {
      await projectAccess(req, tx, id, true);
      const [est] = await tx.select().from(schema.costEstimate).where(and(eq(schema.costEstimate.projectId, id), eq(schema.costEstimate.stage, stage)));
      if (est) {
        await tx.update(schema.feePosition).set({ costSourceId: null }).where(eq(schema.feePosition.costSourceId, est.id));
        await tx.delete(schema.costEstimate).where(eq(schema.costEstimate.id, est.id));
      }
      return { ok: true };
    });
  });

  /** 4.2.3 Angebotsbeleg eines Ansatzes (Druckansicht) mit Rechenweg und Druckoptionen. */
  app.get('/fee-calculations/:id/offer', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db((tx) => offerPayload(req, tx, id));
  });
}
