/**
 * Projekte (4.1), Statushistorie und Auftragseingang (4.3), Nachträge (Entscheidung Phase 3), Projektliste
 * mit persönlichem Filter und Mehrfachaktionen (11.1). Rechte: „Projekte sehen/pflegen“ im Geltungsbereich,
 * Honorare nur mit „Honorare sehen“, Zielmarge nur mit „Zielmarge festlegen“.
 */
import { schema, type Db, type Tx, inSeries } from '@pulse/db';
import {
  checkStatusChange,
  isoDate,
  periodAt,
  PROJECT_STATUSES,
  VAT_MODES,
  suggestProjectNumber,
  type IsoDate,
  type ProgressMode,
  type ProjectStatus,
  type RejectionReason,
} from '@pulse/domain';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { freezeCalculations } from '../lib/fee-catalog';
import { lockedThrough } from '../lib/org';
import { planAppend } from '../lib/periods';
import { projectVat } from '../lib/vat';
import {
  budgetBasis,
  isCommissioned,
  loadPhases,
  loadProjectRow,
  loadProjectScope,
  projectPlacement,
  projectTarget,
  type ProjectScope,
} from '../lib/projects';
import { projectClosingChecks } from './controlling';
import { conflictFrom, IdParams, zCents, zDate, zName, zText } from '../lib/validation';

const PROJECT_CONFLICTS = { project_number_uq: 'Diese Projektnummer ist bereits vergeben.' };

const zStatus = z.enum(PROJECT_STATUSES);
const zReason = z.enum(['price', 'deadline', 'capacity', 'competitor', 'other']);
const zPct = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).replace(',', '.'))
  .refine((v) => /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100, 'Prozent zwischen 0 und 100');

const ProjectFields = z
  .object({
    number: z.string().trim().min(1).max(30),
    name: zName(200),
    constructionProject: zText(300),
    startDate: zDate.nullable(),
    endDate: zDate.nullable(),
    contractType: zText(100),
    folderUrl: z.union([z.url(), z.literal(''), z.null()]).transform((v) => v || null),
    siteStreet: zText(),
    sitePostalCode: zText(20),
    siteCity: zText(),
    siteCountry: zText(2),
    clientAddressId: z.uuid().nullable(),
    clientContactId: z.uuid().nullable(),
    salutationOverride: zText(300),
    isOverheadProject: z.boolean(),
    priority: z.enum(['low', 'normal', 'high']),
    progressMode: z.enum(['phase_fee_weighted', 'phase_custom_weighted', 'total']),
    timeBookingRule: z.enum(['project_and_phase', 'phase_required', 'locked']),
    remarkRequired: z.boolean(),
    notes: zText(4000),
    /** 7.1/9.4 Umsatzsteuersatz für Rechnungen und Forecast (Standard 19 %) */
    vatRatePct: z
      .union([z.string(), z.number()])
      .transform((v) => String(v).replace(',', '.'))
      .refine((v) => /^\d{1,2}(\.\d{1,2})?$/.test(v), 'USt-Satz ungültig'),
    /** 7.1 USt nach Leistungszeitraum: Regelsatz, ermäßigt, 0 % oder fester Satz (vatRatePct) */
    vatMode: z.enum(VAT_MODES),
    /** 7.1 Land der USt-Sätze; null = Sitzland des Mandanten (Stufe 4b) */
    vatCountry: z.string().regex(/^[A-Z]{2}$/, 'Länderkürzel mit zwei Buchstaben').nullable(),
  })
  .partial()
  .strict();

const CreateBody = z
  .object({
    number: z.string().trim().min(1).max(30),
    name: zName(200),
    managerEmployeeId: z.uuid(),
    managerFrom: zDate,
    clientAddressId: z.uuid().nullable().default(null),
    isOverheadProject: z.boolean().default(false),
    templateId: z.uuid().nullable().default(null),
    totalFeeCents: zCents.default(0),
  })
  .strict();

const StatusBody = z
  .object({ status: zStatus, effectiveDate: zDate, rejectionReason: zReason.nullable().default(null), comment: zText(500) })
  .strict();

const ManagerBody = z.object({ employeeId: z.uuid(), validFrom: zDate }).strict();


const BulkBody = z.discriminatedUnion('action', [
  z.object({ action: z.literal('delete'), ids: z.array(z.uuid()).min(1).max(200) }).strict(),
  z.object({ action: z.literal('status'), ids: z.array(z.uuid()).min(1).max(200), status: zStatus, effectiveDate: zDate, rejectionReason: zReason.nullable().default(null) }).strict(),
  z.object({ action: z.literal('manager'), ids: z.array(z.uuid()).min(1).max(200), employeeId: z.uuid(), validFrom: zDate }).strict(),
]);

const ExternalRateBody = z
  .object({
    scope: z.enum(['project_employee', 'project_qualification', 'phase']),
    employeeId: z.uuid().nullable().default(null),
    qualificationGroupId: z.uuid().nullable().default(null),
    phaseId: z.uuid().nullable().default(null),
    validFrom: zDate,
    rateCents: zCents.min(1),
  })
  .strict();

/* Hilfen ------------------------------------------------------------------------------------------ */

export interface ProjectAccess {
  scope: ProjectScope;
  project: typeof schema.project.$inferSelect;
}

export async function access(req: FastifyRequest, tx: Tx, id: string, permission: 'project.view' | 'project.edit'): Promise<ProjectAccess> {
  const project = await loadProjectRow(tx, id);
  const scope = await loadProjectScope(tx);
  const target = projectTarget(scope, id, req.auth.today);
  if (!req.auth.can('project.view', target)) throw new HttpError(404, 'not_found', 'Projekt nicht gefunden.');
  if (permission === 'project.edit') req.auth.require('project.edit', target);
  return { scope, project };
}

async function statusHistory(tx: Tx, projectId: string) {
  return tx
    .select()
    .from(schema.projectStatusHistory)
    .where(eq(schema.projectStatusHistory.projectId, projectId))
    .orderBy(asc(schema.projectStatusHistory.effectiveDate), asc(schema.projectStatusHistory.createdAt));
}

async function assertEmployeeActive(tx: Tx, employeeId: string, date: IsoDate): Promise<void> {
  const periods = await tx.select().from(schema.employmentPeriod).where(eq(schema.employmentPeriod.employeeId, employeeId));
  const active = periodAt(periods.map((p) => ({ ...p, validFrom: isoDate(p.validFrom), validTo: p.validTo ? isoDate(p.validTo) : null })), date);
  if (!active) throw new HttpError(400, 'validation', 'Der Projektleiter ist zum Stichtag nicht beschäftigt.');
}

/** 5.2 Vorgabe der Marge: Team des Projektleiters, sonst Mandant (Entscheidung Phase 3). */
async function defaultMargin(tx: Tx, teamMarginPct: string | null): Promise<string> {
  if (teamMarginPct !== null) return teamMarginPct;
  const [o] = await tx.select({ m: schema.tenantOptions.defaultMarginPct }).from(schema.tenantOptions);
  return o?.m ?? '20';
}

/** Statuswechsel mit Beauftragung (4.3); gemeinsam für Einzel- und Mehrfachaktion. */
export async function changeStatus(
  req: FastifyRequest,
  tx: Tx,
  a: ProjectAccess,
  body: { status: ProjectStatus; effectiveDate: string; rejectionReason: RejectionReason | null; comment?: string | null },
): Promise<void> {
  const history = await statusHistory(tx, a.project.id);
  const last = history.at(-1);
  if (last && body.effectiveDate < last.effectiveDate) {
    throw new HttpError(409, 'conflict', `Der Statuswechsel darf nicht vor dem letzten (${last.effectiveDate}) liegen.`);
  }
  const locked = await lockedThrough(tx);
  if (locked && body.effectiveDate <= locked) throw new HttpError(409, 'in_locked_period', `Der Zeitraum bis ${locked} ist gesperrt.`);
  const check = checkStatusChange({
    from: a.project.status as ProjectStatus,
    to: body.status,
    isOverheadProject: a.project.isOverheadProject,
    alreadyCommissioned: isCommissioned(history),
    rejectionReason: body.rejectionReason,
  });
  if (check.error) throw new HttpError(409, 'conflict', check.error);
  if (body.status === 'completed') {
    // 9.3 Nachkalkulation beim Projektabschluss: offene Punkte anzeigen; Abschluss trotzdem möglich mit Begründung
    const { totals } = await loadPhases(tx, a.project.id, a.project.progressMode as ProgressMode);
    const checks = await projectClosingChecks(tx, a.project.id, totals.progressPct);
    const open = checks.filter((c) => c.ok === false);
    if (open.length > 0 && !body.comment) {
      const err = new HttpError(409, 'closing_open_points', `Offene Punkte vor dem Abschluss: ${open.map((c) => c.label).join(', ')}. Abschluss mit Begründung möglich.`);
      throw Object.assign(err, { findings: checks });
    }
  }
  await tx.insert(schema.projectStatusHistory).values({
    tenantId: req.auth.tenantId,
    projectId: a.project.id,
    status: body.status,
    effectiveDate: body.effectiveDate,
    rejectionReason: body.status === 'rejected' ? body.rejectionReason : null,
    comment: body.comment ?? null,
  });
  const update: Partial<typeof schema.project.$inferInsert> = { status: body.status };
  if (check.commissions) {
    // 2.4 „Auftrag fest“: Honorar-Ansätze des Hauptvertrags halten ihre Katalogwerte fest
    await freezeCalculations(tx, { projectId: a.project.id, kind: 'main' });
    // 4.3: vereinbartes Honorar zählt als Auftragseingang zum Datum der Beauftragung; das Gemeinkostenkennzeichen entfällt
    const { totals } = await loadPhases(tx, a.project.id, a.project.progressMode as ProgressMode);
    await tx.insert(schema.orderIntake).values({
      tenantId: req.auth.tenantId,
      projectId: a.project.id,
      date: body.effectiveDate,
      amountCents: totals.agreedFeeCents,
      kind: 'commission',
    });
    update.isOverheadProject = false;
  }
  await tx.update(schema.project).set(update).where(eq(schema.project.id, a.project.id));
}

async function changeManager(req: FastifyRequest, tx: Tx, a: ProjectAccess, body: { employeeId: string; validFrom: string }): Promise<void> {
  await assertEmployeeActive(tx, body.employeeId, isoDate(body.validFrom));
  const existing = a.scope.managers.get(a.project.id) ?? [];
  planAppend(existing.map((m) => ({ id: m.id, validFrom: m.validFrom, validTo: null })), isoDate(body.validFrom), null, await lockedThrough(tx));
  const newTarget = (() => {
    const scope = { ...a.scope, managers: new Map(a.scope.managers) };
    scope.managers.set(a.project.id, [...existing, { id: 'neu', validFrom: isoDate(body.validFrom), employeeId: body.employeeId }]);
    return projectTarget(scope, a.project.id, isoDate(body.validFrom));
  })();
  // Wer das Projekt in ein anderes Team verschiebt, braucht dort ebenfalls „Projekte pflegen“
  req.auth.require('project.edit', { ...newTarget, projectId: null });
  await tx.insert(schema.projectManagerAssignment).values({
    tenantId: req.auth.tenantId,
    projectId: a.project.id,
    employeeId: body.employeeId,
    validFrom: body.validFrom,
  });
}

async function deleteProject(tx: Tx, a: ProjectAccess): Promise<void> {
  const intakes = await tx.select({ id: schema.orderIntake.id }).from(schema.orderIntake).where(eq(schema.orderIntake.projectId, a.project.id));
  if (intakes.length > 0) throw new HttpError(409, 'conflict', 'Beauftragte Projekte werden nicht gelöscht (Auftragseingang, 4.3). Status „abgeschlossen“ verwenden.');
  try {
    await tx.delete(schema.project).where(eq(schema.project.id, a.project.id));
  } catch (e) {
    conflictFrom(e, {});
  }
}

/* Routen ------------------------------------------------------------------------------------------ */

export async function projectRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /** 11.1 Projektliste: sichtbare Projekte mit Team zum Stichtag, Honorar nur mit „Honorare sehen“. */
  app.get('/projects', async (req) => {
    req.auth.requireAnywhere('project.view');
    return req.auth.db(async (tx) => {
      const today = req.auth.today;
      const [projects, scope, clients, favorites, phases, employees, projectMarkers] = await inSeries(
        () => tx.select().from(schema.project).orderBy(desc(schema.project.number)),
        () => loadProjectScope(tx),
        () => tx.select({ id: schema.address.id, name: schema.address.name }).from(schema.address),
        () => tx.select().from(schema.personalProjectFilter).where(eq(schema.personalProjectFilter.userId, req.auth.userId)),
        () => tx.select({ projectId: schema.phase.projectId, id: schema.phase.id, parentId: schema.phase.parentId, fee: schema.phase.agreedFeeCents, plan: schema.phase.planMinutes }).from(schema.phase),
        () => tx.select({ id: schema.employee.id, shortcode: schema.employee.shortcode, firstName: schema.employee.firstName, lastName: schema.employee.lastName }).from(schema.employee),
        () => tx.select().from(schema.projectMarker));
      const parents = new Set(phases.map((p) => p.parentId).filter(Boolean));
      return projects
        .map((p) => ({ p, target: projectTarget(scope, p.id, today) }))
        .filter(({ target }) => req.auth.can('project.view', target))
        .map(({ p, target }) => {
          const place = projectPlacement(scope, p.id, today);
          const pm = employees.find((e) => e.id === place.managerId);
          const leaves = phases.filter((ph) => ph.projectId === p.id && !parents.has(ph.id));
          const canSeeFees = req.auth.can('fee.view', target);
          return {
            id: p.id,
            number: p.number,
            name: p.name,
            status: p.status,
            priority: p.priority,
            isOverheadProject: p.isOverheadProject,
            clientName: clients.find((c) => c.id === p.clientAddressId)?.name ?? null,
            manager: pm ? { id: pm.id, shortcode: pm.shortcode, name: `${pm.firstName} ${pm.lastName}` } : null,
            teamId: place.team?.id ?? null,
            teamName: place.team?.name ?? null,
            orgUnitId: place.orgUnit?.id ?? null,
            orgUnitName: place.orgUnit?.name ?? null,
            agreedFeeCents: canSeeFees ? leaves.reduce((s, x) => s + x.fee, 0) : null,
            planMinutes: leaves.reduce((s, x) => s + x.plan, 0),
            markerIds: projectMarkers.filter((m) => m.projectId === p.id).map((m) => m.markerId),
            favorite: favorites.some((f) => f.projectId === p.id),
            canEdit: req.auth.can('project.edit', target),
          };
        });
    });
  });

  app.get('/projects-lookups', async (req) => {
    req.auth.requireAnywhere('project.view');
    return req.auth.db(async (tx) => {
      const [projects, employees, periods, clients, templates, markers, measures, scope, quals] = await inSeries(
        () => tx.select({ number: schema.project.number }).from(schema.project),
        () => tx.select().from(schema.employee).orderBy(asc(schema.employee.lastName)),
        () => tx.select().from(schema.employmentPeriod),
        () => tx.select().from(schema.address).orderBy(asc(schema.address.name)),
        () => tx.select().from(schema.phaseTemplate).orderBy(asc(schema.phaseTemplate.name)),
        () => tx.select().from(schema.marker).orderBy(asc(schema.marker.name)),
        () => tx.select().from(schema.measureTypeTemplate).orderBy(asc(schema.measureTypeTemplate.sort)),
        () => loadProjectScope(tx),
        () => tx.select().from(schema.qualificationGroup).orderBy(asc(schema.qualificationGroup.name)));
      const today = req.auth.today;
      return {
        nextNumber: suggestProjectNumber(projects.map((p) => p.number), Number(today.slice(0, 4))),
        employees: employees
          .filter((e) => periods.some((p) => p.employeeId === e.id && (p.validTo === null || p.validTo >= today)))
          .map((e) => {
            const teamId = scope.teamAssignments.get(e.id) ? projectPlacementTeam(scope, e.id, today) : null;
            return { id: e.id, shortcode: e.shortcode, name: `${e.firstName} ${e.lastName}`, teamName: scope.org.teams.find((t) => t.id === teamId)?.name ?? null };
          }),
        clients: clients.filter((c) => c.roles.includes('client') && c.active).map((c) => ({ id: c.id, name: c.name, salutation: c.salutation })),
        templates: templates.map((t) => ({ id: t.id, name: t.name })),
        markers: markers.map((m) => ({ id: m.id, name: m.name, color: m.color })),
        measureTypes: measures,
        qualificationGroups: quals.filter((q) => q.active).map((q) => ({ id: q.id, name: q.name })),
      };
    });
  });

  app.post('/projects', async (req) => {
    const body = CreateBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      await assertEmployeeActive(tx, body.managerEmployeeId, isoDate(body.managerFrom));
      const teamId = projectPlacementTeam(scope, body.managerEmployeeId, isoDate(body.managerFrom));
      const team = scope.org.teams.find((t) => t.id === teamId);
      if (!team) throw new HttpError(400, 'validation', 'Der Projektleiter gehört keinem Team an.');
      // Entscheidung Phase 3: Verwaltung, Geschäftsführung und Teamleiter (für ihr Team) legen Projekte an
      req.auth.require('project.create', { teamId: team.id, orgUnitIds: scope.org.pathOf(team.orgUnitId) });
      const tenantId = req.auth.tenantId;
      let projectId: string;
      try {
        const [row] = await tx
          .insert(schema.project)
          .values({
            tenantId,
            number: body.number,
            name: body.name,
            clientAddressId: body.clientAddressId,
            isOverheadProject: body.isOverheadProject,
            profitMarginPct: await defaultMargin(tx, team.marginPct),
            // Stufe 4b: Regelsatz im Sitzland des Mandanten (DE 19 %, PL 23 %)
            vatRatePct: (await projectVat(tx, { tenantId, vatMode: 'standard', vatCountry: null, vatRatePct: '19' }, req.auth.today)).ratePct,
          })
          .returning({ id: schema.project.id });
        projectId = row!.id;
      } catch (e) {
        conflictFrom(e, PROJECT_CONFLICTS);
      }
      await tx.insert(schema.projectManagerAssignment).values({ tenantId, projectId, employeeId: body.managerEmployeeId, validFrom: body.managerFrom });
      await tx.insert(schema.projectStatusHistory).values({ tenantId, projectId, status: 'offer_preparation', effectiveDate: body.managerFrom });
      if (body.templateId) await applyTemplate(tx, tenantId, projectId, body.templateId, body.totalFeeCents);
      return { id: projectId };
    });
  });

  app.get('/projects/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const a = await access(req, tx, id, 'project.view');
      const p = a.project;
      const today = req.auth.today;
      const target = projectTarget(a.scope, id, today);
      const canSeeFees = req.auth.can('fee.view', target);
      const canEdit = req.auth.can('project.edit', target);
      const [history, intakes, intakeLines, phases, measures, markers, client, employees, rates] = await inSeries(
        () => statusHistory(tx, id),
        () => tx.select().from(schema.orderIntake).where(eq(schema.orderIntake.projectId, id)).orderBy(asc(schema.orderIntake.date)),
        () => tx.select().from(schema.orderIntakeLine).innerJoin(schema.orderIntake, eq(schema.orderIntake.id, schema.orderIntakeLine.orderIntakeId)).where(eq(schema.orderIntake.projectId, id)),
        () => loadPhases(tx, id, p.progressMode as ProgressMode),
        () => tx.select().from(schema.projectMeasure).where(eq(schema.projectMeasure.projectId, id)),
        () => tx.select().from(schema.projectMarker).where(eq(schema.projectMarker.projectId, id)),
        () => p.clientAddressId ? tx.select().from(schema.address).where(eq(schema.address.id, p.clientAddressId)).then((r) => r[0] ?? null) : Promise.resolve(null),
        () => tx.select({ id: schema.employee.id, shortcode: schema.employee.shortcode, firstName: schema.employee.firstName, lastName: schema.employee.lastName }).from(schema.employee),
        () => canSeeFees ? tx.select().from(schema.externalRate).where(eq(schema.externalRate.projectId, id)) : Promise.resolve(null));
      const addenda = await tx.select().from(schema.feeCalculation).where(and(eq(schema.feeCalculation.projectId, id), eq(schema.feeCalculation.kind, 'addendum'))).orderBy(asc(schema.feeCalculation.addendumNo));
      const phaseIds = phases.rows.map((r) => r.id);
      const lockedPhases = new Set(
        phaseIds.length
          ? (await tx.select({ phaseId: schema.subcontractPosition.phaseId }).from(schema.subcontractPosition).where(inArray(schema.subcontractPosition.phaseId, phaseIds))).map((r) => r.phaseId)
          : [],
      );
      const name = (eid: string | null) => {
        const e = employees.find((x) => x.id === eid);
        return e ? `${e.shortcode} – ${e.firstName} ${e.lastName}` : null;
      };
      const place = projectPlacement(a.scope, id, today);
      const basis = await budgetBasis(tx, a.scope, id, today);
      const hideFee = <T>(v: T) => (canSeeFees ? v : null);
      const { photo, ...rest } = p;
      return {
        ...rest,
        hasPhoto: photo !== null,
        photo,
        client: client ? { id: client.id, name: client.name, salutation: client.salutation, paymentTermDays: client.paymentTermDays } : null,
        manager: {
          current: place.managerId ? { employeeId: place.managerId, name: name(place.managerId) } : null,
          history: (a.scope.managers.get(id) ?? []).map((m) => ({ id: m.id, employeeId: m.employeeId, name: name(m.employeeId), validFrom: m.validFrom })),
        },
        team: place.team ? { id: place.team.id, name: place.team.name } : null,
        orgUnit: place.orgUnit ? { id: place.orgUnit.id, name: place.orgUnit.name } : null,
        statusHistory: history.map((h) => ({ id: h.id, status: h.status, effectiveDate: h.effectiveDate, rejectionReason: h.rejectionReason, comment: h.comment })),
        commissioned: isCommissioned(history),
        // 4.3 Nachträge des Projekts (Nummer, Status) – für Rechnungsfolge und Auftragseingang
        addenda: addenda.map((c) => ({ id: c.id, number: c.number, name: c.name, status: c.status, acceptedOn: c.acceptedOn })),
        orderIntakes: canSeeFees
          ? intakes.map((o) => ({
              ...o,
              addendumNumber: addenda.find((c) => c.id === o.addendumId)?.number ?? null,
              lines: intakeLines.filter((l) => l.order_intake_line.orderIntakeId === o.id).map((l) => ({ phaseId: l.order_intake_line.phaseId, amountCents: l.order_intake_line.amountCents })),
            }))
          : null,
        phases: phases.rows.map((ph) => ({
          ...ph,
          agreedFeeCents: hideFee(ph.agreedFeeCents),
          subcontractorCents: hideFee(ph.subcontractorCents),
          // Entscheidung Punkt 4: NU-Wert aus Auftragspositionen, an der Phase gesperrt
          subcontractLocked: lockedPhases.has(ph.id),
          otherExternalCents: hideFee(ph.otherExternalCents),
          marginCents: hideFee(ph.marginCents),
          budgetRateCents: hideFee(ph.budgetRateCents),
          budgetTeamLeaderName: name(ph.budgetTeamLeaderId),
        })),
        totals: { ...phases.totals, agreedFeeCents: hideFee(phases.totals.agreedFeeCents), earnedValueCents: hideFee(phases.totals.earnedValueCents) },
        budgetBasis: { ...basis, rateCents: hideFee(basis.rateCents), date: today },
        measures: measures.map((m) => ({ key: m.measureKey, value: m.value })),
        markerIds: markers.map((m) => m.markerId),
        externalRates: rates,
        access: {
          canEdit,
          canSeeFees,
          canEditMargin: req.auth.can('budget.margin', target),
          canDelete: canEdit && intakes.length === 0,
        },
      };
    });
  });

  app.patch('/projects/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = ProjectFields.parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await access(req, tx, id, 'project.edit');
      if (body.isOverheadProject === true && isCommissioned(await statusHistory(tx, id))) {
        throw new HttpError(409, 'conflict', 'Ein beauftragtes Projekt ist kein Gemeinkostenprojekt (4.3).');
      }
      if (body.clientContactId) {
        const clientId = body.clientAddressId !== undefined ? body.clientAddressId : a.project.clientAddressId;
        const [c] = await tx.select().from(schema.addressContact).where(eq(schema.addressContact.id, body.clientContactId));
        if (!c || c.addressId !== clientId) throw new HttpError(400, 'validation', 'Der Ansprechpartner gehört nicht zum Auftraggeber.');
      }
      // 7.1: ein fester Satz ohne Angabe der Art → Art aus dem Satz (19 Regelsatz, 7 ermäßigt, 0 steuerfrei, sonst fest)
      const set = { ...body };
      if (body.vatRatePct !== undefined && body.vatMode === undefined) {
        const v = Number(body.vatRatePct);
        set.vatMode = v === 19 ? 'standard' : v === 7 ? 'reduced' : v === 0 ? 'zero' : 'manual';
      }
      // Stufe 4b: Satz nach Art und Land (Stand heute) als Vorgabe für neue Ansätze und den Forecast fortschreiben
      if ((body.vatMode !== undefined || body.vatCountry !== undefined) && (set.vatMode ?? a.project.vatMode) !== 'manual') {
        set.vatRatePct = (await projectVat(tx, { ...a.project, ...set }, req.auth.today)).ratePct;
      }
      try {
        await tx.update(schema.project).set(set).where(eq(schema.project.id, id));
      } catch (e) {
        conflictFrom(e, PROJECT_CONFLICTS);
      }
      return { ok: true };
    });
  });

  /** 5.2 Zielmarge des Projekts – nur Geschäftsführung bzw. Teamleiter („Zielmarge festlegen“). */
  app.patch('/projects/:id/margin', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { profitMarginPct } = z.object({ profitMarginPct: zPct }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await access(req, tx, id, 'project.view');
      req.auth.require('budget.margin', projectTarget(a.scope, id, req.auth.today));
      await tx.update(schema.project).set({ profitMarginPct }).where(eq(schema.project.id, id));
      return { ok: true };
    });
  });

  app.put('/projects/:id/photo', { bodyLimit: 600_000 }, async (req) => {
    const { id } = IdParams.parse(req.params);
    const { photo } = z
      .object({ photo: z.string().max(400_000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, 'Ungültiges Bildformat').nullable() })
      .strict()
      .parse(req.body);
    return req.auth.db(async (tx) => {
      await access(req, tx, id, 'project.edit');
      await tx.update(schema.project).set({ photo }).where(eq(schema.project.id, id));
      return { ok: true };
    });
  });

  app.post('/projects/:id/status', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = StatusBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await access(req, tx, id, 'project.edit');
      await changeStatus(req, tx, a, body);
      return { ok: true };
    });
  });

  app.post('/projects/:id/managers', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = ManagerBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await access(req, tx, id, 'project.edit');
      await changeManager(req, tx, a, body);
      return { ok: true };
    });
  });

  // 4.3 Nachträge laufen seit dem Spec-Update 25.11.2026 als eigene Ansätze im Honorarmodul (routes/fees.ts).

  /** Kopieren (11.1): Struktur, Honorar, Budgetparameter, Regeln, Marker, Messgrößen – ohne Historie und Fortschritt. */
  app.post('/projects/:id/copy', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.object({ number: z.string().trim().min(1).max(30), name: zName(200) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await access(req, tx, id, 'project.view');
      const place = projectPlacement(a.scope, id, req.auth.today);
      if (!place.managerId || !place.team) throw new HttpError(409, 'conflict', 'Das Projekt hat keinen Projektleiter.');
      req.auth.require('project.create', { teamId: place.team.id, orgUnitIds: place.orgUnitPath });
      const p = a.project;
      const tenantId = req.auth.tenantId;
      let newId: string;
      try {
        const [row] = await tx
          .insert(schema.project)
          .values({
            ...p,
            id: undefined,
            tenantId,
            number: body.number,
            name: body.name,
            status: 'offer_preparation',
            photo: null,
            createdAt: undefined,
            createdBy: undefined,
            updatedAt: undefined,
            updatedBy: undefined,
          })
          .returning({ id: schema.project.id });
        newId = row!.id;
      } catch (e) {
        conflictFrom(e, PROJECT_CONFLICTS);
      }
      await tx.insert(schema.projectManagerAssignment).values({ tenantId, projectId: newId, employeeId: place.managerId, validFrom: req.auth.today });
      await tx.insert(schema.projectStatusHistory).values({ tenantId, projectId: newId, status: 'offer_preparation', effectiveDate: req.auth.today });
      const phases = await tx.select().from(schema.phase).where(eq(schema.phase.projectId, id)).orderBy(asc(schema.phase.sort));
      const idMap = new Map<string, string>();
      const pending = [...phases];
      while (pending.length > 0) {
        const next = pending.findIndex((ph) => ph.parentId === null || idMap.has(ph.parentId));
        const ph = pending.splice(next, 1)[0]!;
        const [row] = await tx
          .insert(schema.phase)
          .values({
            ...ph,
            id: undefined,
            projectId: newId,
            parentId: ph.parentId ? idMap.get(ph.parentId)! : null,
            createdAt: undefined,
            createdBy: undefined,
            updatedAt: undefined,
            updatedBy: undefined,
          })
          .returning({ id: schema.phase.id });
        idMap.set(ph.id, row!.id);
      }
      const markers = await tx.select().from(schema.projectMarker).where(eq(schema.projectMarker.projectId, id));
      if (markers.length) await tx.insert(schema.projectMarker).values(markers.map((m) => ({ ...m, projectId: newId })));
      const phaseMarkers = await tx.select().from(schema.phaseMarker).where(inArray(schema.phaseMarker.phaseId, phases.map((ph) => ph.id).concat(['00000000-0000-0000-0000-000000000000'])));
      if (phaseMarkers.length) await tx.insert(schema.phaseMarker).values(phaseMarkers.map((m) => ({ ...m, phaseId: idMap.get(m.phaseId)! })));
      const measures = await tx.select().from(schema.projectMeasure).where(eq(schema.projectMeasure.projectId, id));
      if (measures.length) await tx.insert(schema.projectMeasure).values(measures.map((m) => ({ ...m, projectId: newId })));
      // 2.3 Rollen je Projekt (Rechnungsempfänger, Bauleiter …) übernehmen
      const roles = await tx.select().from(schema.projectAddressRole).where(eq(schema.projectAddressRole.projectId, id));
      if (roles.length)
        await tx.insert(schema.projectAddressRole).values(roles.map((r) => ({ tenantId, projectId: newId, role: r.role, addressId: r.addressId, contactId: r.contactId, label: r.label, note: r.note })));
      return { id: newId };
    });
  });

  app.delete('/projects/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const a = await access(req, tx, id, 'project.edit');
      await deleteProject(tx, a);
      return { ok: true };
    });
  });

  /** 11.1 Mehrfachauswahl: löschen, Status ändern, Projektleiter wechseln („Verschieben“, Entscheidung Phase 3). */
  app.post('/projects/bulk', async (req) => {
    const body = BulkBody.parse(req.body);
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const id of body.ids) {
      try {
        await req.auth.db(async (tx) => {
          const a = await access(req, tx, id, 'project.edit');
          if (body.action === 'delete') await deleteProject(tx, a);
          if (body.action === 'status') await changeStatus(req, tx, a, { status: body.status, effectiveDate: body.effectiveDate, rejectionReason: body.rejectionReason });
          if (body.action === 'manager') await changeManager(req, tx, a, { employeeId: body.employeeId, validFrom: body.validFrom });
        });
        results.push({ id, ok: true });
      } catch (e) {
        results.push({ id, ok: false, error: e instanceof Error ? e.message : 'Fehler' });
      }
    }
    return { results };
  });

  app.put('/projects/:id/favorite', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { on } = z.object({ on: z.boolean() }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      await access(req, tx, id, 'project.view');
      const where = and(eq(schema.personalProjectFilter.userId, req.auth.userId), eq(schema.personalProjectFilter.projectId, id));
      await tx.delete(schema.personalProjectFilter).where(where);
      if (on) await tx.insert(schema.personalProjectFilter).values({ tenantId: req.auth.tenantId, userId: req.auth.userId, projectId: id });
      return { ok: true };
    });
  });

  app.put('/projects/:id/measures', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { values } = z
      .object({ values: z.record(z.string(), z.number().min(0).max(1e10).nullable()) })
      .strict()
      .parse(req.body);
    return req.auth.db(async (tx) => {
      await access(req, tx, id, 'project.edit');
      await tx.delete(schema.projectMeasure).where(eq(schema.projectMeasure.projectId, id));
      const rows = Object.entries(values).filter(([, v]) => v !== null).map(([measureKey, v]) => ({ tenantId: req.auth.tenantId, projectId: id, measureKey, value: String(v) }));
      if (rows.length) {
        try {
          await tx.insert(schema.projectMeasure).values(rows);
        } catch (e) {
          conflictFrom(e, {});
        }
      }
      return { ok: true };
    });
  });

  app.put('/projects/:id/markers', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { ids } = z.object({ ids: z.array(z.uuid()).max(30) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      await access(req, tx, id, 'project.edit');
      await tx.delete(schema.projectMarker).where(eq(schema.projectMarker.projectId, id));
      if (ids.length) {
        try {
          await tx.insert(schema.projectMarker).values([...new Set(ids)].map((markerId) => ({ tenantId: req.auth.tenantId, projectId: id, markerId })));
        } catch (e) {
          conflictFrom(e, {});
        }
      }
      return { ok: true };
    });
  });

  /** 2.1.4 Externe Sätze je Projekt (je Mitarbeiter, je Qualifikationsgruppe) und je Phase. */
  app.post('/projects/:id/external-rates', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = ExternalRateBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await access(req, tx, id, 'project.edit');
      req.auth.require('fee.view', projectTarget(a.scope, id, req.auth.today));
      if (body.scope === 'project_employee' && !body.employeeId) throw new HttpError(400, 'validation', 'Mitarbeiter fehlt.');
      if (body.scope === 'project_qualification' && !body.qualificationGroupId) throw new HttpError(400, 'validation', 'Qualifikationsgruppe fehlt.');
      if (body.scope === 'phase') {
        const [ph] = await tx.select().from(schema.phase).where(and(eq(schema.phase.id, body.phaseId ?? '00000000-0000-0000-0000-000000000000'), eq(schema.phase.projectId, id)));
        if (!ph) throw new HttpError(400, 'validation', 'Phase fehlt.');
      }
      const values = {
        scope: body.scope,
        employeeId: body.scope === 'project_qualification' ? null : body.employeeId,
        qualificationGroupId: body.scope === 'project_qualification' ? body.qualificationGroupId : null,
        projectId: body.scope === 'phase' ? null : id,
        phaseId: body.scope === 'phase' ? body.phaseId : null,
      };
      const existing = (await tx.select().from(schema.externalRate)).filter(
        (r) =>
          r.scope === values.scope &&
          r.employeeId === values.employeeId &&
          r.qualificationGroupId === values.qualificationGroupId &&
          r.projectId === values.projectId &&
          r.phaseId === values.phaseId,
      );
      const plan = planAppend(existing, isoDate(body.validFrom), null, await lockedThrough(tx));
      if (plan.end) await tx.update(schema.externalRate).set({ validTo: plan.end.validTo }).where(eq(schema.externalRate.id, plan.end.id));
      try {
        const [row] = await tx
          .insert(schema.externalRate)
          .values({ tenantId: req.auth.tenantId, ...values, validFrom: body.validFrom, rateCents: body.rateCents })
          .returning({ id: schema.externalRate.id });
        return row;
      } catch (e) {
        conflictFrom(e, {});
      }
    });
  });

  app.delete('/projects/:id/external-rates/:rid', async (req) => {
    const { id, rid } = z.object({ id: z.uuid(), rid: z.uuid() }).parse(req.params);
    return req.auth.db(async (tx) => {
      await access(req, tx, id, 'project.edit');
      const [r] = await tx.select().from(schema.externalRate).where(eq(schema.externalRate.id, rid));
      if (!r) throw new HttpError(404, 'not_found', 'Satz nicht gefunden.');
      if (r.validFrom <= req.auth.today) throw new HttpError(409, 'in_past', 'Bereits begonnene Sätze bleiben erhalten (Grundregel 2).');
      await tx.delete(schema.externalRate).where(eq(schema.externalRate.id, rid));
      return { ok: true };
    });
  });

  /** 5.2 Zielmarge je Team (Teamleiter bzw. Geschäftsführung) und Vorgabe des Mandanten (Geschäftsführung). */
  app.patch('/org/teams/:id/margin', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { marginPct } = z.object({ marginPct: zPct.nullable() }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const scope = await loadProjectScope(tx);
      const team = scope.org.teams.find((t) => t.id === id);
      if (!team) throw new HttpError(404, 'not_found', 'Team nicht gefunden.');
      req.auth.require('budget.margin', { teamId: id, orgUnitIds: scope.org.pathOf(team.orgUnitId) });
      await tx.update(schema.team).set({ marginPct }).where(eq(schema.team.id, id));
      return { ok: true };
    });
  });

  app.put('/settings/margin', async (req) => {
    req.auth.require('settings.edit', {});
    const { defaultMarginPct } = z.object({ defaultMarginPct: zPct }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      await tx.update(schema.tenantOptions).set({ defaultMarginPct }).where(eq(schema.tenantOptions.tenantId, req.auth.tenantId));
      return { ok: true };
    });
  });

  app.get('/margins', async (req) => {
    req.auth.requireAnywhere('budget.margin');
    return req.auth.db(async (tx) => {
      const [o] = await tx.select({ m: schema.tenantOptions.defaultMarginPct }).from(schema.tenantOptions);
      const scope = await loadProjectScope(tx);
      return {
        defaultMarginPct: o?.m ?? '20',
        canEditDefault: req.auth.can('settings.edit', {}),
        teams: scope.org.teams
          .filter((t) => !t.isOverhead && t.active)
          .map((t) => ({ id: t.id, name: t.name, marginPct: t.marginPct, canEdit: req.auth.can('budget.margin', { teamId: t.id, orgUnitIds: scope.org.pathOf(t.orgUnitId) }) }))
          .filter((t) => t.canEdit || req.auth.can('settings.edit', {})),
      };
    });
  });
}

/** Team eines Mitarbeiters zum Datum (für Projektleiter-Auswahl und Anlage). */
function projectPlacementTeam(scope: ProjectScope, employeeId: string, date: IsoDate): string | null {
  const list = scope.teamAssignments.get(employeeId);
  if (!list || list.length === 0) return null;
  const sorted = [...list].sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1));
  return ([...sorted].reverse().find((a) => a.validFrom <= date) ?? sorted[0]!).teamId;
}

/** 5.1.1 Phasen aus Vorlage anlegen; Honorar nach den Anteilen der Vorlage verteilen (Rest auf die letzte Phase). */
export async function applyTemplate(tx: Tx, tenantId: string, projectId: string, templateId: string, totalFeeCents: number): Promise<void> {
  const items = await tx.select().from(schema.phaseTemplateItem).where(eq(schema.phaseTemplateItem.templateId, templateId)).orderBy(asc(schema.phaseTemplateItem.sort));
  if (items.length === 0) throw new HttpError(400, 'validation', 'Vorlage nicht gefunden oder leer.');
  const parents = new Set(items.map((i) => i.parentItemId).filter(Boolean));
  const leaves = items.filter((i) => !parents.has(i.id));
  const shareSum = leaves.reduce((s, i) => s + Number(i.feeSharePct ?? 0), 0);
  const fees = new Map<string, number>();
  let rest = totalFeeCents;
  leaves.forEach((i, idx) => {
    const fee =
      idx === leaves.length - 1
        ? rest
        : shareSum > 0
          ? Math.round((totalFeeCents * Number(i.feeSharePct ?? 0)) / shareSum)
          : Math.floor(totalFeeCents / leaves.length);
    rest -= fee;
    fees.set(i.id, fee);
  });
  const idMap = new Map<string, string>();
  const pending = [...items];
  while (pending.length > 0) {
    const next = pending.findIndex((i) => i.parentItemId === null || idMap.has(i.parentItemId));
    const i = pending.splice(next, 1)[0]!;
    const [row] = await tx
      .insert(schema.phase)
      .values({ tenantId, projectId, parentId: i.parentItemId ? idMap.get(i.parentItemId)! : null, sort: i.sort, code: i.code, name: i.name, agreedFeeCents: fees.get(i.id) ?? 0 })
      .returning({ id: schema.phase.id });
    idMap.set(i.id, row!.id);
  }
}
