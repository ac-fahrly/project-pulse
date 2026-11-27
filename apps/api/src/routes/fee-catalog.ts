/**
 * 2.4 Vorlagen und Kataloge des Honorarmoduls (Spec-Update 25.11.2026, Stufe 2b): Honorartafeln und erweiterte Tafeln
 * (RifT) je Mandant anpassen und auf den Ursprung zurücksetzen, Teilleistungsbewertung je Büro, weitere Regelwerke
 * (AHO, BDVI, VSB, AKBW, eigene) mit Leistungsbildern, Phasen und Tafeln, eigene Leistungstext-Vorlagen.
 * Lesen mit „Honorare sehen“ oder „Stammdaten pflegen“, ändern mit „Stammdaten pflegen“ (mandantenweit).
 * Ansätze im Entwurf rechnen sofort mit den neuen Werten; beauftragte Ansätze behalten ihren Snapshot.
 */
import { schema, type Db, type Tx } from '@pulse/db';
import { HOAI2021_PROFILES, HOAI2021_TABLES, RIFT_TABLES, tableRowErrors, teilleistungErrors, type TlRows } from '@pulse/domain';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { loadFeeCatalog } from '../lib/fee-catalog';
import { IdParams, zText } from '../lib/validation';

const zNum = z.number().finite().min(0).max(1e12);
const zRows = z.array(z.array(zNum).min(3).max(11)).max(200);
const zTl = z.record(z.string().regex(/^[1-9]$/), z.array(z.tuple([z.string().trim().min(1).max(4), z.string().trim().min(1).max(500), z.number().min(0).max(100)])).max(40));
const zKg = z.string().regex(/^[1-8][0-9]{2}$/);

const ProfileBody = z
  .object({
    section: z.string().trim().min(1).max(60),
    name: z.string().trim().min(1).max(200),
    unit: z.enum(['eur', 'ha', 've']),
    unitLabel: zText(100),
    zones: z.number().int().min(1).max(5),
    costKgs: z.array(zKg).max(8).nullable().default(null),
    phases: z.array(z.object({ lp: z.number().int().min(1).max(9), name: z.string().trim().min(1).max(200), pct: z.number().min(0).max(100) })).min(1).max(9),
    rows: zRows.default([]),
    unchecked: z.boolean().default(false),
  })
  .strict();

const TemplateBody = z
  .object({
    parentId: z.uuid().nullable().default(null),
    category: z.string().trim().min(1).max(100),
    kind: z.enum(['special', 'surcharge', 'deduction', 'additional', 'flat', 'time', 'special_total']),
    label: z.string().trim().min(1).max(200),
    detailText: zText(2000),
    calc: z.enum(['pct', 'qty', 'flat']),
    pct: z.string().regex(/^-?\d+(\.\d+)?$/).nullable().default(null),
    pctBasis: z.enum(['base_fee', 'lph_sum', 'service_total', 'net_total']).nullable().default(null),
    qty: z.string().regex(/^\d+(\.\d+)?$/).nullable().default(null),
    unit: zText(20),
    unitPriceCents: z.number().int().min(0).nullable().default(null),
    amountCents: z.number().int().min(-100_000_000_00).max(100_000_000_00).nullable().default(null),
    profileKeys: z.array(z.string().regex(/^[a-z0-9_]{1,60}$/)).max(40).nullable().default(null),
    lps: z.array(z.number().int().min(1).max(9)).max(9).nullable().default(null),
    sort: z.number().int().min(0).max(100_000).default(0),
  })
  .strict();

function canRead(req: FastifyRequest) {
  if (!req.auth.subject.grants.some((g) => g.permission === 'master.edit')) req.auth.requireAnywhere('fee.view');
}
const canWrite = (req: FastifyRequest) => req.auth.require('master.edit', {});

function rowErrors(rows: readonly (readonly number[])[], zones: number) {
  const errors = tableRowErrors(rows, zones);
  if (errors.length) throw new HttpError(400, 'validation', errors.slice(0, 5).join(' '));
}

/** Verwendung eines Regelwerk-Leistungsbilds in Ansätzen (Zonen und Phasen, die nicht wegfallen dürfen) */
async function usage(tx: Tx, key: string) {
  const rows = await tx.select({ zone: schema.feePosition.zone, phases: schema.feePosition.phases }).from(schema.feePosition).where(and(eq(schema.feePosition.kind, 'hoai'), eq(schema.feePosition.profileKey, key)));
  return {
    count: rows.length,
    maxZone: Math.max(0, ...rows.map((r) => r.zone ?? 0)),
    lps: new Set(rows.flatMap((r) => ((r.phases as { lp: number }[] | null) ?? []).map((p) => p.lp))),
    fullPhases: rows.some((r) => !r.phases),
  };
}

async function upsertOverride(tx: Tx, tenantId: string, userId: string | null, kind: 'table' | 'rift' | 'teilleistungen', key: string, data: unknown) {
  await tx
    .insert(schema.feeCatalogOverride)
    .values({ tenantId, kind, key, data, createdBy: userId, updatedBy: userId })
    .onConflictDoUpdate({ target: [schema.feeCatalogOverride.tenantId, schema.feeCatalogOverride.kind, schema.feeCatalogOverride.key], set: { data, updatedBy: userId, updatedAt: sql`now()` } });
}

export async function feeCatalogRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /** Bürowerte (Abweichungen von der HOAI) und weitere Regelwerke; die HOAI-Grundlagen liefert @pulse/domain. */
  app.get('/fee-catalog', async (req) => {
    canRead(req);
    return req.auth.db(async (tx) => {
      const overrides = await tx.select().from(schema.feeCatalogOverride);
      const sets = await tx.select().from(schema.feeRuleSet).orderBy(asc(schema.feeRuleSet.sort), asc(schema.feeRuleSet.createdAt));
      const profiles = await tx.select().from(schema.feeRuleProfile).orderBy(asc(schema.feeRuleProfile.sort), asc(schema.feeRuleProfile.createdAt));
      const used = profiles.length
        ? await tx
            .select({ key: schema.feePosition.profileKey, n: sql<number>`count(*)::int` })
            .from(schema.feePosition)
            .where(inArray(schema.feePosition.profileKey, profiles.map((p) => p.key)))
            .groupBy(schema.feePosition.profileKey)
        : [];
      return {
        canEdit: req.auth.can('master.edit', {}),
        overrides: overrides.map((o) => ({ kind: o.kind, key: o.key, data: o.data, updatedAt: o.updatedAt })),
        ruleSets: sets.map((s) => ({
          id: s.id,
          builtinKey: s.builtinKey,
          name: s.name,
          note: s.note,
          hoaiProfile: s.hoaiProfile,
          profiles: profiles
            .filter((p) => p.ruleSetId === s.id)
            .map((p) => ({ id: p.id, key: p.key, section: p.section, name: p.name, unit: p.unit, unitLabel: p.unitLabel, zones: p.zones, costKgs: p.costKgs, phases: p.phases, rows: p.rows, unchecked: p.unchecked, usedIn: used.find((u) => u.key === p.key)?.n ?? 0 })),
        })),
      };
    });
  });

  /* Bürotafeln und RifT ------------------------------------------------------------------------------------ */

  app.put('/fee-catalog/tables/:key', async (req) => {
    canWrite(req);
    const { key } = z.object({ key: z.string() }).parse(req.params);
    const body = z.object({ rows: zRows.min(2) }).strict().parse(req.body);
    const t = HOAI2021_TABLES.find((x) => x.key === key);
    if (!t) throw new HttpError(404, 'not_found', 'Honorartafel nicht gefunden.');
    rowErrors(body.rows, t.zones);
    return req.auth.db(async (tx) => {
      await upsertOverride(tx, req.auth.tenantId, req.auth.userId, 'table', key, body.rows);
      return { ok: true };
    });
  });

  app.put('/fee-catalog/rift/:key', async (req) => {
    canWrite(req);
    const { key } = z.object({ key: z.string() }).parse(req.params);
    const body = z.object({ rows: zRows.min(2) }).strict().parse(req.body);
    const p = HOAI2021_PROFILES.find((x) => x.key === key);
    const t = p ? HOAI2021_TABLES.find((x) => x.key === p.table) : null;
    if (!p || !t || t.unit !== 'eur') throw new HttpError(404, 'not_found', 'Erweiterte Tafeln gibt es nur für Leistungsbilder mit anrechenbaren Kosten.');
    rowErrors(body.rows, t.zones);
    return req.auth.db(async (tx) => {
      await upsertOverride(tx, req.auth.tenantId, req.auth.userId, 'rift', key, body.rows);
      return { ok: true };
    });
  });

  app.put('/fee-catalog/teilleistungen/:key', async (req) => {
    canWrite(req);
    const { key } = z.object({ key: z.string().regex(/^[a-z0-9_]{1,60}$/) }).parse(req.params);
    const body = z.object({ lps: zTl }).strict().parse(req.body);
    const errors = teilleistungErrors(body.lps as Record<string, TlRows>);
    if (errors.length) throw new HttpError(400, 'validation', errors.slice(0, 5).join(' '));
    return req.auth.db(async (tx) => {
      const catalog = await loadFeeCatalog(tx);
      const phases = HOAI2021_PROFILES.find((p) => p.key === key)?.phases ?? catalog.profiles?.find((p) => p.key === key)?.phases;
      if (!phases) throw new HttpError(404, 'not_found', 'Leistungsbild nicht gefunden.');
      for (const lp of Object.keys(body.lps)) if (!phases.some((p) => p.lp === Number(lp))) throw new HttpError(400, 'validation', `Das Leistungsbild hat keine Leistungsphase ${lp}.`);
      await upsertOverride(tx, req.auth.tenantId, req.auth.userId, 'teilleistungen', key, body.lps);
      return { ok: true };
    });
  });

  /** Zurücksetzen auf den Ursprungszustand (HOAI-Tafel, RifT, Siemon) */
  app.delete('/fee-catalog/:kind/:key', async (req) => {
    canWrite(req);
    const { kind, key } = z.object({ kind: z.enum(['tables', 'rift', 'teilleistungen']), key: z.string().max(60) }).parse(req.params);
    const k = kind === 'tables' ? 'table' : kind;
    if (k === 'rift' && !RIFT_TABLES[key] && !HOAI2021_PROFILES.some((p) => p.key === key)) throw new HttpError(404, 'not_found', 'Tafel nicht gefunden.');
    return req.auth.db(async (tx) => {
      await tx.delete(schema.feeCatalogOverride).where(and(eq(schema.feeCatalogOverride.kind, k), eq(schema.feeCatalogOverride.key, key)));
      return { ok: true };
    });
  });

  /* Weitere Regelwerke ------------------------------------------------------------------------------------- */

  app.post('/fee-catalog/rule-sets', async (req) => {
    canWrite(req);
    const body = z.object({ name: z.string().trim().min(1).max(200), note: zText(1000) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const [row] = await tx.insert(schema.feeRuleSet).values({ tenantId: req.auth.tenantId, name: body.name, note: body.note ?? null, sort: 1000 }).returning({ id: schema.feeRuleSet.id });
      return { id: row!.id };
    });
  });

  app.patch('/fee-catalog/rule-sets/:id', async (req) => {
    canWrite(req);
    const { id } = IdParams.parse(req.params);
    const body = z.object({ name: z.string().trim().min(1).max(200), note: zText(1000) }).partial().strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const [row] = await tx.update(schema.feeRuleSet).set({ ...body, updatedBy: req.auth.userId }).where(eq(schema.feeRuleSet.id, id)).returning({ id: schema.feeRuleSet.id });
      if (!row) throw new HttpError(404, 'not_found', 'Regelwerk nicht gefunden.');
      return { ok: true };
    });
  });

  app.delete('/fee-catalog/rule-sets/:id', async (req) => {
    canWrite(req);
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const [rs] = await tx.select().from(schema.feeRuleSet).where(eq(schema.feeRuleSet.id, id));
      if (!rs) throw new HttpError(404, 'not_found', 'Regelwerk nicht gefunden.');
      if (rs.builtinKey) throw new HttpError(409, 'conflict', 'Vorbelegte Regelwerke bleiben erhalten; Leistungsbilder darin lassen sich ändern oder löschen.');
      const profiles = await tx.select({ key: schema.feeRuleProfile.key }).from(schema.feeRuleProfile).where(eq(schema.feeRuleProfile.ruleSetId, id));
      for (const p of profiles) if ((await usage(tx, p.key)).count) throw new HttpError(409, 'conflict', 'Ein Leistungsbild des Regelwerks wird in Honorarberechnungen verwendet.');
      await tx.delete(schema.feeRuleSet).where(eq(schema.feeRuleSet.id, id));
      return { ok: true };
    });
  });

  app.post('/fee-catalog/rule-sets/:id/profiles', async (req) => {
    canWrite(req);
    const { id } = IdParams.parse(req.params);
    const body = ProfileBody.parse(req.body);
    if (body.rows.length) rowErrors(body.rows, body.zones);
    return req.auth.db(async (tx) => {
      const [rs] = await tx.select().from(schema.feeRuleSet).where(eq(schema.feeRuleSet.id, id));
      if (!rs) throw new HttpError(404, 'not_found', 'Regelwerk nicht gefunden.');
      const key = `${rs.builtinKey ?? 'eigen'}_${randomBytes(4).toString('hex')}`;
      const [row] = await tx
        .insert(schema.feeRuleProfile)
        .values({ tenantId: req.auth.tenantId, ruleSetId: id, key, ...body, unitLabel: body.unitLabel ?? null, sort: 1000, createdBy: req.auth.userId })
        .returning({ id: schema.feeRuleProfile.id });
      return { id: row!.id, key };
    });
  });

  app.put('/fee-catalog/profiles/:id', async (req) => {
    canWrite(req);
    const { id } = IdParams.parse(req.params);
    const body = ProfileBody.parse(req.body);
    if (body.rows.length) rowErrors(body.rows, body.zones);
    return req.auth.db(async (tx) => {
      const [p] = await tx.select().from(schema.feeRuleProfile).where(eq(schema.feeRuleProfile.id, id));
      if (!p) throw new HttpError(404, 'not_found', 'Leistungsbild nicht gefunden.');
      const u = await usage(tx, p.key);
      if (u.maxZone > body.zones) throw new HttpError(409, 'conflict', `Honorarberechnungen verwenden Zone ${u.maxZone}; weniger Zonen sind nicht möglich.`);
      const lps = new Set(body.phases.map((x) => x.lp));
      const oldLps = (p.phases as { lp: number }[]).map((x) => x.lp);
      const missing = [...u.lps, ...(u.fullPhases ? oldLps : [])].filter((lp) => !lps.has(lp));
      if (missing.length) throw new HttpError(409, 'conflict', `Honorarberechnungen verwenden Phase ${[...new Set(missing)].join(', ')}; sie kann nicht entfallen.`);
      if (new Set(body.phases.map((x) => x.lp)).size !== body.phases.length) throw new HttpError(400, 'validation', 'Phasennummern doppelt.');
      await tx.update(schema.feeRuleProfile).set({ ...body, unitLabel: body.unitLabel ?? null, updatedBy: req.auth.userId }).where(eq(schema.feeRuleProfile.id, id));
      return { ok: true };
    });
  });

  app.delete('/fee-catalog/profiles/:id', async (req) => {
    canWrite(req);
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const [p] = await tx.select().from(schema.feeRuleProfile).where(eq(schema.feeRuleProfile.id, id));
      if (!p) throw new HttpError(404, 'not_found', 'Leistungsbild nicht gefunden.');
      if ((await usage(tx, p.key)).count) throw new HttpError(409, 'conflict', 'Das Leistungsbild wird in Honorarberechnungen verwendet.');
      await tx.delete(schema.feeCatalogOverride).where(and(eq(schema.feeCatalogOverride.kind, 'teilleistungen'), eq(schema.feeCatalogOverride.key, p.key)));
      await tx.delete(schema.feeRuleProfile).where(eq(schema.feeRuleProfile.id, id));
      return { ok: true };
    });
  });

  /* Leistungstext-Vorlagen (eigene; mitgelieferte HOAI- und Nebenkostentexte liefert @pulse/domain) --------- */

  app.get('/fee-text-templates', async (req) => {
    canRead(req);
    return req.auth.db(async (tx) => ({
      canEdit: req.auth.can('master.edit', {}),
      templates: await tx.select().from(schema.feeTextTemplate).orderBy(asc(schema.feeTextTemplate.category), asc(schema.feeTextTemplate.sort), asc(schema.feeTextTemplate.createdAt)),
    }));
  });

  const checkParent = async (tx: Tx, parentId: string | null, selfId?: string) => {
    if (!parentId) return;
    if (parentId === selfId) throw new HttpError(400, 'validation', 'Eine Vorlage kann nicht unter sich selbst liegen.');
    const [p] = await tx.select().from(schema.feeTextTemplate).where(eq(schema.feeTextTemplate.id, parentId));
    if (!p) throw new HttpError(400, 'validation', 'Übergeordnete Vorlage nicht gefunden.');
    if (p.parentId) throw new HttpError(400, 'validation', 'Vorlagen haben höchstens zwei Ebenen.');
  };

  app.post('/fee-text-templates', async (req) => {
    canWrite(req);
    const body = TemplateBody.parse(req.body);
    return req.auth.db(async (tx) => {
      await checkParent(tx, body.parentId);
      const [row] = await tx.insert(schema.feeTextTemplate).values({ tenantId: req.auth.tenantId, ...body, detailText: body.detailText ?? null, unit: body.unit ?? null, createdBy: req.auth.userId }).returning({ id: schema.feeTextTemplate.id });
      return { id: row!.id };
    });
  });

  app.put('/fee-text-templates/:id', async (req) => {
    canWrite(req);
    const { id } = IdParams.parse(req.params);
    const body = TemplateBody.parse(req.body);
    return req.auth.db(async (tx) => {
      await checkParent(tx, body.parentId, id);
      if (body.parentId) {
        const [child] = await tx.select({ id: schema.feeTextTemplate.id }).from(schema.feeTextTemplate).where(eq(schema.feeTextTemplate.parentId, id)).limit(1);
        if (child) throw new HttpError(400, 'validation', 'Die Vorlage hat Unterpositionen und kann nicht selbst untergeordnet werden.');
      }
      const [row] = await tx.update(schema.feeTextTemplate).set({ ...body, detailText: body.detailText ?? null, unit: body.unit ?? null, updatedBy: req.auth.userId }).where(eq(schema.feeTextTemplate.id, id)).returning({ id: schema.feeTextTemplate.id });
      if (!row) throw new HttpError(404, 'not_found', 'Vorlage nicht gefunden.');
      return { ok: true };
    });
  });

  app.delete('/fee-text-templates/:id', async (req) => {
    canWrite(req);
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      await tx.delete(schema.feeTextTemplate).where(eq(schema.feeTextTemplate.id, id));
      return { ok: true };
    });
  });
}
