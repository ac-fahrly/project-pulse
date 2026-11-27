/**
 * Projektphasen (5.1), Phasenvorlagen und Marker (2.4, 5.1.1), Budgetierung (5.2), Fortschritt (5.5),
 * Tätigkeiten je Projekt (2.4). Übergeordnete Phasen sind gesperrt: Wert = Summe der Unterphasen.
 * Nach der Beauftragung ändert sich das Honorar nur über Nachträge (Entscheidung Phase 3).
 */
import { schema, type Db, type Tx } from '@pulse/db';
import { budgetPlanMinutes, canReparent, effectiveActivities, type ProgressMode } from '@pulse/domain';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { lockedThrough } from '../lib/org';
import { phaseTeilleistungen, weightedProgress } from '../lib/teilleistungen';
import { budgetBasis, isCommissioned, loadPhases, loadProjectRow, loadProjectScope, projectPlacement, projectTarget } from '../lib/projects';
import { conflictFrom, IdParams, zCents, zDate, zName, zText } from '../lib/validation';
import { applyTemplate } from './projects';

const PhaseParams = z.object({ id: z.uuid(), phaseId: z.uuid() });

const PhaseBody = z
  .object({
    parentId: z.uuid().nullable().default(null),
    code: zText(20),
    name: zName(200),
    activeMode: z.enum(['locked', 'time_only', 'costs_revenue_only', 'all']).default('all'),
    inPlanning: z.boolean().default(true),
    agreedFeeCents: zCents.default(0),
  })
  .strict();

const PhasePatch = z
  .object({
    code: zText(20),
    name: zName(200),
    activeMode: z.enum(['locked', 'time_only', 'costs_revenue_only', 'all']),
    inPlanning: z.boolean(),
    agreedFeeCents: zCents,
    progressWeight: z
      .string()
      .regex(/^\d{1,5}([.,]\d{1,4})?$/)
      .transform((v) => v.replace(',', '.'))
      .nullable(),
    subcontractorCents: zCents,
    otherExternalCents: zCents,
    parentId: z.uuid().nullable(),
  })
  .partial()
  .strict();

const ProgressBody = z
  .object({
    date: zDate,
    entries: z
      .array(
        z.object({
          phaseId: z.uuid().nullable(),
          pct: z
            .union([z.string(), z.number()])
            .transform((v) => String(v).replace(',', '.'))
            .refine((v) => /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100, 'Fortschritt zwischen 0 und 100 %'),
          /** 5.5 Fortschritt je Teilleistung (Kürzel → % erledigt); dann ergibt sich der Phasenfortschritt gewichtet */
          items: z.record(z.string().max(4), z.number().min(0).max(100)).nullable().default(null),
        }),
      )
      .min(1)
      .max(500),
  })
  .strict();

async function projectAccess(req: FastifyRequest, tx: Tx, id: string, edit: boolean) {
  const project = await loadProjectRow(tx, id);
  const scope = await loadProjectScope(tx);
  const target = projectTarget(scope, id, req.auth.today);
  if (!req.auth.can('project.view', target)) throw new HttpError(404, 'not_found', 'Projekt nicht gefunden.');
  if (edit) req.auth.require('project.edit', target);
  const history = await tx.select({ status: schema.projectStatusHistory.status }).from(schema.projectStatusHistory).where(eq(schema.projectStatusHistory.projectId, id));
  return { project, scope, target, commissioned: isCommissioned(history) };
}

async function phasesOf(tx: Tx, projectId: string) {
  const rows = await tx.select().from(schema.phase).where(eq(schema.phase.projectId, projectId));
  const parents = new Set(rows.map((p) => p.parentId).filter(Boolean));
  return { rows, isParent: (id: string) => parents.has(id) };
}

export async function phaseRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  app.get('/phase-templates', async (req) => {
    req.auth.requireAnywhere('project.view');
    return req.auth.db(async (tx) => {
      const templates = await tx.select().from(schema.phaseTemplate).orderBy(asc(schema.phaseTemplate.name));
      const items = await tx.select().from(schema.phaseTemplateItem).orderBy(asc(schema.phaseTemplateItem.sort));
      return templates.map((t) => ({ id: t.id, name: t.name, items: items.filter((i) => i.templateId === t.id) }));
    });
  });

  /** Phasen aus einer Vorlage – nur für Projekte ohne Phasen und vor der Beauftragung. */
  app.post('/projects/:id/phases/from-template', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.object({ templateId: z.uuid(), totalFeeCents: zCents.default(0) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await projectAccess(req, tx, id, true);
      if (a.commissioned && body.totalFeeCents > 0) throw new HttpError(409, 'conflict', 'Nach der Beauftragung ändert sich das Honorar nur über Nachträge.');
      const { rows } = await phasesOf(tx, id);
      if (rows.length > 0) throw new HttpError(409, 'conflict', 'Das Projekt hat bereits Phasen.');
      await applyTemplate(tx, req.auth.tenantId, id, body.templateId, body.totalFeeCents);
      return { ok: true };
    });
  });

  app.post('/projects/:id/phases', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = PhaseBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await projectAccess(req, tx, id, true);
      if (a.commissioned && body.agreedFeeCents > 0) throw new HttpError(409, 'conflict', 'Neue Phasen mit Honorar nach der Beauftragung bitte als Nachtrag erfassen.');
      const { rows, isParent } = await phasesOf(tx, id);
      if (body.parentId) {
        const parent = rows.find((p) => p.id === body.parentId);
        if (!parent) throw new HttpError(400, 'validation', 'Übergeordnete Phase nicht gefunden.');
        if (!isParent(parent.id) && (parent.agreedFeeCents !== 0 || parent.planMinutes !== 0)) {
          throw new HttpError(409, 'conflict', `„${parent.name}“ hat ein eigenes Honorar bzw. Planstunden. Erst auf 0 setzen, dann Unterphasen anlegen (5.1.1).`);
        }
      }
      const sort = Math.max(0, ...rows.filter((r) => r.parentId === body.parentId).map((r) => r.sort)) + 1;
      const [row] = await tx
        .insert(schema.phase)
        .values({ tenantId: req.auth.tenantId, projectId: id, ...body, sort })
        .returning({ id: schema.phase.id });
      return row;
    });
  });

  app.patch('/projects/:id/phases/:phaseId', async (req) => {
    const { id, phaseId } = PhaseParams.parse(req.params);
    const body = PhasePatch.parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await projectAccess(req, tx, id, true);
      const { rows, isParent } = await phasesOf(tx, id);
      const ph = rows.find((p) => p.id === phaseId);
      if (!ph) throw new HttpError(404, 'not_found', 'Phase nicht gefunden.');
      const feeFields = body.agreedFeeCents !== undefined || body.subcontractorCents !== undefined || body.otherExternalCents !== undefined;
      if (feeFields) req.auth.require('fee.view', a.target);
      if (body.agreedFeeCents !== undefined && body.agreedFeeCents !== ph.agreedFeeCents) {
        if (isParent(phaseId)) throw new HttpError(409, 'conflict', 'Übergeordnete Phasen sind gesperrt; ihr Honorar ist die Summe der Unterphasen.');
        if (ph.feeSource !== 'manual') throw new HttpError(409, 'conflict', 'Das Honorar kommt aus der Honorarberechnung (5.1.2).');
        if (a.commissioned) throw new HttpError(409, 'conflict', 'Nach der Beauftragung ändert sich das Honorar nur über Nachträge (4.3).');
      }
      if ((body.subcontractorCents !== undefined || body.otherExternalCents !== undefined) && isParent(phaseId)) {
        throw new HttpError(409, 'conflict', 'Budgetwerte gehören an die Unterphasen.');
      }
      // Entscheidung Punkt 4: mit Nachunternehmer-Positionen kommt der NU-Wert aus den Aufträgen (5.4.2)
      if (body.subcontractorCents !== undefined && body.subcontractorCents !== ph.subcontractorCents) {
        const positions = await tx.select({ id: schema.subcontractPosition.id }).from(schema.subcontractPosition).where(eq(schema.subcontractPosition.phaseId, phaseId));
        if (positions.length) throw new HttpError(409, 'conflict', 'Der Nachunternehmer-Wert kommt aus den Auftragspositionen (5.4.2) und ist hier gesperrt.');
      }
      const update: Partial<typeof schema.phase.$inferInsert> = { ...body };
      if (body.parentId !== undefined && body.parentId !== ph.parentId) {
        if (body.parentId && !rows.some((r) => r.id === body.parentId)) throw new HttpError(400, 'validation', 'Übergeordnete Phase nicht gefunden.');
        if (!canReparent(rows, phaseId, body.parentId)) throw new HttpError(400, 'validation', 'Eine Phase kann nicht unter sich selbst hängen.');
        const parent = rows.find((r) => r.id === body.parentId);
        if (parent && !isParent(parent.id) && (parent.agreedFeeCents !== 0 || parent.planMinutes !== 0)) {
          throw new HttpError(409, 'conflict', `„${parent.name}“ hat ein eigenes Honorar bzw. Planstunden.`);
        }
        update.sort = Math.max(0, ...rows.filter((r) => r.parentId === body.parentId).map((r) => r.sort)) + 1;
      }
      // 5.1.1 Schalter PL aus: Planungen der Phase entfallen
      if (body.inPlanning === false) Object.assign(update, { planMinutes: 0, marginCents: null, budgetRateCents: null, budgetRateDate: null, budgetTeamLeaderId: null });
      await tx.update(schema.phase).set(update).where(eq(schema.phase.id, phaseId));
      return { ok: true };
    });
  });

  app.post('/projects/:id/phases/:phaseId/move', async (req) => {
    const { id, phaseId } = PhaseParams.parse(req.params);
    const { direction } = z.object({ direction: z.enum(['up', 'down']) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      await projectAccess(req, tx, id, true);
      const { rows } = await phasesOf(tx, id);
      const ph = rows.find((p) => p.id === phaseId);
      if (!ph) throw new HttpError(404, 'not_found', 'Phase nicht gefunden.');
      const siblings = rows.filter((r) => r.parentId === ph.parentId).sort((a, b) => a.sort - b.sort);
      const idx = siblings.findIndex((s) => s.id === phaseId);
      const other = siblings[direction === 'up' ? idx - 1 : idx + 1];
      if (!other) return { ok: true };
      // Reihenfolge neu durchnummerieren, damit gleiche Sortwerte nicht hängen bleiben
      const reordered = [...siblings];
      reordered[idx] = other;
      reordered[direction === 'up' ? idx - 1 : idx + 1] = ph;
      for (const [i, s] of reordered.entries()) await tx.update(schema.phase).set({ sort: i + 1 }).where(eq(schema.phase.id, s.id));
      return { ok: true };
    });
  });

  /** Phase samt Unterphasen löschen – nach der Beauftragung nur ohne Honorar (sonst negativer Nachtrag). */
  app.delete('/projects/:id/phases/:phaseId', async (req) => {
    const { id, phaseId } = PhaseParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const a = await projectAccess(req, tx, id, true);
      const { rows } = await phasesOf(tx, id);
      const subtree = new Set([phaseId]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const r of rows) if (r.parentId && subtree.has(r.parentId) && !subtree.has(r.id)) { subtree.add(r.id); grew = true; }
      }
      if (!rows.some((r) => r.id === phaseId)) throw new HttpError(404, 'not_found', 'Phase nicht gefunden.');
      const fee = rows.filter((r) => subtree.has(r.id)).reduce((s, r) => s + r.agreedFeeCents, 0);
      if (a.commissioned && fee !== 0) throw new HttpError(409, 'conflict', 'Die Phase trägt beauftragtes Honorar. Erst per Nachtrag (Minderung) auf 0 setzen.');
      // Quartalsplan: Aufgaben bleiben, verlieren nur den Phasenbezug
      await tx.update(schema.taskPlanItem).set({ phaseId: null }).where(inArray(schema.taskPlanItem.phaseId, [...subtree]));
      try {
        await tx.delete(schema.phase).where(eq(schema.phase.id, phaseId));
      } catch (e) {
        conflictFrom(e, { order_intake_line_phase_fk: 'Die Phase ist Teil eines Nachtrags und bleibt erhalten; Honorar per Nachtrag auf 0 setzen.' });
      }
      return { ok: true };
    });
  });

  /** 2.4 Marker für viele Phasen auf einmal vergeben oder entfernen. */
  app.post('/projects/:id/phase-markers', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.object({ phaseIds: z.array(z.uuid()).min(1).max(500), markerId: z.uuid(), assign: z.boolean() }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      await projectAccess(req, tx, id, true);
      const { rows } = await phasesOf(tx, id);
      const ids = body.phaseIds.filter((p) => rows.some((r) => r.id === p));
      await tx.delete(schema.phaseMarker).where(and(inArray(schema.phaseMarker.phaseId, ids), eq(schema.phaseMarker.markerId, body.markerId)));
      if (body.assign && ids.length) {
        try {
          await tx.insert(schema.phaseMarker).values(ids.map((phaseId) => ({ tenantId: req.auth.tenantId, phaseId, markerId: body.markerId })));
        } catch (e) {
          conflictFrom(e, {});
        }
      }
      return { ok: true, count: ids.length };
    });
  });

  /**
   * 5.2 Budgetierung: Planstunden je Blatt-Phase mit Schalter PL aus Honorar, NU, sonstigen Fremdkosten und
   * Gewinnmarge des Projekts, geteilt durch den Projektstundensatz des Teamleiters (zum Stichtag).
   */
  app.post('/projects/:id/budget', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { phaseIds } = z.object({ phaseIds: z.array(z.uuid()).max(500).optional() }).strict().parse(req.body ?? {});
    return req.auth.db(async (tx) => {
      const a = await projectAccess(req, tx, id, true);
      req.auth.require('fee.view', a.target);
      const basis = await budgetBasis(tx, a.scope, id, req.auth.today);
      if (basis.rateCents === null || !basis.leader) throw new HttpError(409, 'no_rate', basis.reason ?? 'Projektstundensatz fehlt.');
      const { rows, isParent } = await phasesOf(tx, id);
      let count = 0;
      for (const ph of rows) {
        if (isParent(ph.id) || !ph.inPlanning || (phaseIds && !phaseIds.includes(ph.id))) continue;
        const r = budgetPlanMinutes({
          agreedFeeCents: ph.agreedFeeCents,
          subcontractorCents: ph.subcontractorCents,
          otherExternalCents: ph.otherExternalCents,
          marginPct: a.project.profitMarginPct,
          rateCents: basis.rateCents,
        });
        await tx
          .update(schema.phase)
          .set({ marginCents: r.marginCents, budgetRateCents: basis.rateCents, budgetRateDate: req.auth.today, budgetTeamLeaderId: basis.leader.id, planMinutes: r.planMinutes })
          .where(eq(schema.phase.id, ph.id));
        count += 1;
      }
      return { ok: true, count };
    });
  });

  /** 5.5 Teilleistungen je Phase (aus der Honorarberechnung) mit dem letzten Stand je Teilleistung */
  app.get('/projects/:id/progress-structure', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      await projectAccess(req, tx, id, false);
      const tl = await phaseTeilleistungen(tx, id);
      const latest = new Map<string, Record<string, number>>();
      const entries = await tx.select().from(schema.progressEntry).where(eq(schema.progressEntry.projectId, id)).orderBy(desc(schema.progressEntry.date), desc(schema.progressEntry.createdAt));
      for (const e of entries) if (e.phaseId && !latest.has(e.phaseId) && tl.has(e.phaseId)) latest.set(e.phaseId, (e.items as Record<string, number> | null) ?? {});
      return { phases: [...tl.values()].map((p) => ({ ...p, latest: latest.get(p.phaseId) ?? null })) };
    });
  });

  /** 5.5 Fortschritt erfassen (Historie mit Datum) – je Phase oder als Gesamtwert (phaseId null). */
  app.post('/projects/:id/progress', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = ProgressBody.parse(req.body);
    return req.auth.db(async (tx) => {
      await projectAccess(req, tx, id, true);
      if (body.date > req.auth.today) throw new HttpError(400, 'validation', 'Der Fortschritt kann nicht für die Zukunft erfasst werden.');
      const locked = await lockedThrough(tx);
      if (locked && body.date <= locked) throw new HttpError(409, 'in_locked_period', `Der Zeitraum bis ${locked} ist gesperrt.`);
      const { rows, isParent } = await phasesOf(tx, id);
      for (const e of body.entries) {
        if (e.phaseId && !rows.some((r) => r.id === e.phaseId)) throw new HttpError(400, 'validation', 'Phase nicht gefunden.');
        if (e.phaseId && isParent(e.phaseId)) throw new HttpError(400, 'validation', 'Fortschritt übergeordneter Phasen ergibt sich aus den Unterphasen.');
      }
      const tl = body.entries.some((e) => e.items) ? await phaseTeilleistungen(tx, id) : new Map();
      const values = body.entries.map((e) => {
        if (!e.items) return { tenantId: req.auth.tenantId, projectId: id, phaseId: e.phaseId, date: body.date, progressPct: e.pct, items: null };
        const struct = e.phaseId ? tl.get(e.phaseId) : null;
        if (!struct) throw new HttpError(400, 'validation', 'Die Phase ist nicht in Teilleistungen untergliedert.');
        const items = Object.fromEntries(struct.items.map((i: { k: string }) => [i.k, e.items![i.k] ?? 0]));
        return { tenantId: req.auth.tenantId, projectId: id, phaseId: e.phaseId, date: body.date, progressPct: weightedProgress(struct.items, items), items };
      });
      await tx.insert(schema.progressEntry).values(values);
      return { ok: true };
    });
  });

  app.get('/projects/:id/progress', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const a = await projectAccess(req, tx, id, false);
      const entries = await tx.select().from(schema.progressEntry).where(eq(schema.progressEntry.projectId, id)).orderBy(asc(schema.progressEntry.date), asc(schema.progressEntry.createdAt));
      const { totals } = await loadPhases(tx, id, a.project.progressMode as ProgressMode);
      return { entries: entries.map((e) => ({ id: e.id, phaseId: e.phaseId, date: e.date, pct: e.progressPct, createdBy: e.createdBy })), totals };
    });
  });

  /** 2.4 Tätigkeiten: global → OE-Kette des Projekts → Projekt. */
  app.get('/projects/:id/activities', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const a = await projectAccess(req, tx, id, false);
      const place = projectPlacement(a.scope, id, req.auth.today);
      const rows = await tx.select().from(schema.activity).where(isNull(schema.activity.projectId));
      const own = await tx.select().from(schema.activity).where(eq(schema.activity.projectId, id));
      const chain = [...place.orgUnitPath].reverse();
      const upper = [rows.filter((r) => r.orgUnitId === null), ...chain.map((ou) => rows.filter((r) => r.orgUnitId === ou))];
      return {
        inherited: effectiveActivities(upper),
        level: own,
        effective: effectiveActivities([...upper, own]),
        canEdit: req.auth.can('project.edit', a.target),
      };
    });
  });

  app.post('/projects/:id/activities', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.union([z.object({ name: zName(100) }).strict(), z.object({ hidesActivityId: z.uuid() }).strict()]).parse(req.body);
    return req.auth.db(async (tx) => {
      await projectAccess(req, tx, id, true);
      try {
        const [row] = await tx.insert(schema.activity).values({ tenantId: req.auth.tenantId, projectId: id, ...body }).returning({ id: schema.activity.id });
        return row;
      } catch (e) {
        conflictFrom(e, {});
      }
    });
  });

  app.delete('/projects/:id/activities/:activityId', async (req) => {
    const { id, activityId } = z.object({ id: z.uuid(), activityId: z.uuid() }).parse(req.params);
    return req.auth.db(async (tx) => {
      await projectAccess(req, tx, id, true);
      await tx.delete(schema.activity).where(and(eq(schema.activity.id, activityId), eq(schema.activity.projectId, id)));
      return { ok: true };
    });
  });
}

