/**
 * Stammdaten (Kap. 2): Kategorien und Qualifikationsgruppen (2.1.1), Kostenrahmen (2.2), Adressen (2.3),
 * Vorlagen und Kataloge (2.4). Pflege mit „Stammdaten pflegen“ (mandantenweit).
 */
import { schema, type Db } from '@pulse/db';
import { effectiveActivities, HOLIDAY_COUNTRIES, HOLIDAY_REGIONS, holidaysFor, isValidHolidayRegion } from '@pulse/domain';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { loadOrg } from '../lib/org';
import { conflictFrom, IdParams, zName, zText } from '../lib/validation';

const CategoryBody = z
  .object({ name: zName(100), countsAs: z.enum(['operative', 'overhead', 'none']), active: z.boolean().default(true) })
  .strict();
const QualificationBody = z.object({ name: zName(100), active: z.boolean().default(true) }).strict();

const SubAccountBody = z
  .object({
    parentId: z.uuid(),
    number: z.number().int().min(1).max(99999),
    name: zName(120),
    isImputed: z.boolean().default(false),
    isPassThrough: z.boolean().default(false),
  })
  .strict();
const SubAccountPatch = z
  .object({ name: zName(120), isImputed: z.boolean(), isPassThrough: z.boolean(), active: z.boolean() })
  .partial()
  .strict();

const AddressBody = z
  .object({
    kind: z.enum(['company', 'person']).default('company'),
    name: zName(200),
    name2: zText(200),
    street: zText(),
    postalCode: zText(20),
    city: zText(),
    country: z.string().length(2).default('DE'),
    email: zText(200),
    phone: zText(50),
    website: zText(200),
    vatId: zText(30),
    roles: z.array(z.enum(['client', 'participant', 'subcontractor'])).max(3).default([]),
    paymentTermDays: z.number().int().min(0).max(365).nullable().default(null),
    clientType: z.enum(['private', 'commercial', 'public']).nullable().default(null),
    eInvoiceFormat: z.enum(['pdf', 'xrechnung', 'zugferd']).nullable().default(null),
    salutation: zText(300),
    notes: zText(4000),
    active: z.boolean().default(true),
  })
  .strict();

const ContactBody = z
  .object({
    salutation: zText(30),
    firstName: zText(100),
    lastName: zName(100),
    function: zText(100),
    email: zText(200),
    phone: zText(50),
    mobile: zText(50),
    isPrimary: z.boolean().default(false),
  })
  .strict();

const ActivityBody = z.union([
  z.object({ orgUnitId: z.uuid().nullable(), name: zName(100) }).strict(),
  z.object({ orgUnitId: z.uuid(), hidesActivityId: z.uuid() }).strict(),
]);
const MarkerBody = z.object({ name: zName(60), color: z.string().regex(/^#[0-9a-fA-F]{6}$/) }).strict();

/** 7.1: gewerbliche und öffentliche Auftraggeber bekommen die E-Rechnung als Standard vorgeschlagen. */
export function defaultEInvoice(body: Pick<z.infer<typeof AddressBody>, 'eInvoiceFormat' | 'roles' | 'clientType'>) {
  if (body.eInvoiceFormat !== null || !body.roles.includes('client') || body.clientType === null) return body.eInvoiceFormat;
  return body.clientType === 'private' ? 'pdf' : 'xrechnung';
}

export async function masterdataRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /* 2.1.1 Kategorien und Qualifikationsgruppen ---------------------------------------------------- */
  app.get('/master/categories', async (req) => {
    req.auth.requireAnywhere('employee.view');
    return req.auth.db((tx) => tx.select().from(schema.employeeCategory).orderBy(asc(schema.employeeCategory.name)));
  });
  app.post('/master/categories', async (req) => {
    req.auth.require('master.edit', {});
    const body = CategoryBody.parse(req.body);
    return req.auth.db(async (tx) => {
      try {
        const [row] = await tx.insert(schema.employeeCategory).values({ ...body, tenantId: req.auth.tenantId }).returning({ id: schema.employeeCategory.id });
        return row;
      } catch (e) {
        conflictFrom(e, { employee_category_name_uq: 'Diese Kategorie gibt es bereits.' });
      }
    });
  });
  app.patch('/master/categories/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    const body = CategoryBody.partial().strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const [cat] = await tx.select().from(schema.employeeCategory).where(eq(schema.employeeCategory.id, id));
      if (!cat) throw new HttpError(404, 'not_found', 'Kategorie nicht gefunden.');
      if (cat.systemKey && body.countsAs && body.countsAs !== cat.countsAs) {
        // Freie Mitarbeiter zählen standardmäßig nicht, sind aber „über die Kategorie umstellbar“ (2.1.1)
        if (cat.systemKey !== 'freelancer') throw new HttpError(409, 'conflict', 'Die Zählweise vorbelegter Kategorien ist fest.');
      }
      try {
        await tx.update(schema.employeeCategory).set(body).where(eq(schema.employeeCategory.id, id));
      } catch (e) {
        conflictFrom(e, { employee_category_name_uq: 'Diese Kategorie gibt es bereits.' });
      }
      return { ok: true };
    });
  });

  app.get('/master/qualification-groups', async (req) => {
    req.auth.requireAnywhere('employee.view');
    return req.auth.db((tx) => tx.select().from(schema.qualificationGroup).orderBy(asc(schema.qualificationGroup.name)));
  });
  app.post('/master/qualification-groups', async (req) => {
    req.auth.require('master.edit', {});
    const body = QualificationBody.parse(req.body);
    return req.auth.db(async (tx) => {
      try {
        const [row] = await tx.insert(schema.qualificationGroup).values({ ...body, tenantId: req.auth.tenantId }).returning({ id: schema.qualificationGroup.id });
        return row;
      } catch (e) {
        conflictFrom(e, { qualification_group_name_uq: 'Diese Qualifikationsgruppe gibt es bereits.' });
      }
    });
  });
  app.patch('/master/qualification-groups/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    const body = QualificationBody.partial().strict().parse(req.body);
    return req.auth.db(async (tx) => {
      try {
        await tx.update(schema.qualificationGroup).set(body).where(eq(schema.qualificationGroup.id, id));
      } catch (e) {
        conflictFrom(e, { qualification_group_name_uq: 'Diese Qualifikationsgruppe gibt es bereits.' });
      }
      return { ok: true };
    });
  });

  /* 2.2 Kostenrahmen --------------------------------------------------------------------------------- */
  app.get('/master/cost-types', async (req) => {
    req.auth.require('master.edit', {});
    return req.auth.db((tx) => tx.select().from(schema.costType).orderBy(asc(schema.costType.number)));
  });

  /** Eigenes Unterkonto: verdichtet sich auf die übergeordnete Kostenart; Typ wird geerbt (2.2). */
  app.post('/master/cost-types', async (req) => {
    req.auth.require('master.edit', {});
    const body = SubAccountBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const [parent] = await tx.select().from(schema.costType).where(eq(schema.costType.id, body.parentId));
      if (!parent) throw new HttpError(400, 'validation', 'Übergeordnete Kostenart nicht gefunden.');
      if (parent.kpiType === 'revenue') throw new HttpError(400, 'validation', 'Leistungen (3000) entstehen nur aus Rechnungen (7.2); dort gibt es keine eigenen Unterkonten.');
      try {
        const [row] = await tx
          .insert(schema.costType)
          .values({
            tenantId: req.auth.tenantId,
            parentId: parent.id,
            number: body.number,
            name: body.name,
            kpiType: parent.kpiType,
            isImputed: body.isImputed || parent.isImputed,
            isPassThrough: body.isPassThrough || parent.isPassThrough,
            excludedFromRate: parent.excludedFromRate || body.isPassThrough,
          })
          .returning({ id: schema.costType.id });
        return row;
      } catch (e) {
        conflictFrom(e, { cost_type_number_uq: 'Diese Kostenartnummer ist bereits vergeben.' });
      }
    });
  });

  app.patch('/master/cost-types/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    const body = SubAccountPatch.parse(req.body);
    return req.auth.db(async (tx) => {
      const [row] = await tx.select().from(schema.costType).where(eq(schema.costType.id, id));
      if (!row) throw new HttpError(404, 'not_found', 'Kostenart nicht gefunden.');
      if (row.templateNumber !== null) throw new HttpError(409, 'conflict', 'Kostenarten des Kostenrahmens (PeP-7) sind verbindlich und nicht änderbar.');
      const [parent] = await tx.select().from(schema.costType).where(eq(schema.costType.id, row.parentId!));
      const isPassThrough = body.isPassThrough ?? row.isPassThrough;
      await tx
        .update(schema.costType)
        .set({ ...body, excludedFromRate: (parent?.excludedFromRate ?? false) || isPassThrough })
        .where(eq(schema.costType.id, id));
      return { ok: true };
    });
  });

  app.delete('/master/cost-types/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const [row] = await tx.select().from(schema.costType).where(eq(schema.costType.id, id));
      if (!row) throw new HttpError(404, 'not_found', 'Kostenart nicht gefunden.');
      if (row.templateNumber !== null) throw new HttpError(409, 'conflict', 'Kostenarten des Kostenrahmens (PeP-7) sind verbindlich.');
      try {
        await tx.delete(schema.costType).where(eq(schema.costType.id, id));
      } catch (e) {
        conflictFrom(e, {});
      }
      return { ok: true };
    });
  });

  /* 2.3 Adressen ------------------------------------------------------------------------------------- */
  app.get('/addresses', async (req) => {
    req.auth.requireAnywhere('project.view');
    return req.auth.db(async (tx) => {
      const rows = await tx.select().from(schema.address).orderBy(asc(schema.address.name));
      const contacts = await tx.select({ addressId: schema.addressContact.addressId }).from(schema.addressContact);
      return rows.map((r) => ({ ...r, contactCount: contacts.filter((c) => c.addressId === r.id).length }));
    });
  });

  app.get('/addresses/:id', async (req) => {
    req.auth.requireAnywhere('project.view');
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const [row] = await tx.select().from(schema.address).where(eq(schema.address.id, id));
      if (!row) throw new HttpError(404, 'not_found', 'Adresse nicht gefunden.');
      const contacts = await tx
        .select()
        .from(schema.addressContact)
        .where(eq(schema.addressContact.addressId, id))
        .orderBy(asc(schema.addressContact.lastName));
      return { ...row, contacts, canEdit: req.auth.can('master.edit', {}) };
    });
  });

  app.post('/addresses', async (req) => {
    req.auth.require('master.edit', {});
    const body = AddressBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const [row] = await tx
        .insert(schema.address)
        .values({ ...body, eInvoiceFormat: defaultEInvoice(body), tenantId: req.auth.tenantId })
        .returning({ id: schema.address.id });
      return row;
    });
  });

  app.patch('/addresses/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    const body = AddressBody.partial().strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const res = await tx.update(schema.address).set(body).where(eq(schema.address.id, id)).returning({ id: schema.address.id });
      if (res.length === 0) throw new HttpError(404, 'not_found', 'Adresse nicht gefunden.');
      return { ok: true };
    });
  });

  app.delete('/addresses/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      try {
        await tx.delete(schema.address).where(eq(schema.address.id, id));
      } catch (e) {
        conflictFrom(e, {});
      }
      return { ok: true };
    });
  });

  app.post('/addresses/:id/contacts', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    const body = ContactBody.parse(req.body);
    return req.auth.db(async (tx) => {
      if (body.isPrimary) await tx.update(schema.addressContact).set({ isPrimary: false }).where(eq(schema.addressContact.addressId, id));
      try {
        const [row] = await tx
          .insert(schema.addressContact)
          .values({ ...body, addressId: id, tenantId: req.auth.tenantId })
          .returning({ id: schema.addressContact.id });
        return row;
      } catch (e) {
        conflictFrom(e, {});
      }
    });
  });

  app.patch('/addresses/:id/contacts/:contactId', async (req) => {
    req.auth.require('master.edit', {});
    const { id, contactId } = z.object({ id: z.uuid(), contactId: z.uuid() }).parse(req.params);
    const body = ContactBody.partial().strict().parse(req.body);
    return req.auth.db(async (tx) => {
      if (body.isPrimary) await tx.update(schema.addressContact).set({ isPrimary: false }).where(eq(schema.addressContact.addressId, id));
      await tx
        .update(schema.addressContact)
        .set(body)
        .where(and(eq(schema.addressContact.id, contactId), eq(schema.addressContact.addressId, id)));
      return { ok: true };
    });
  });

  app.delete('/addresses/:id/contacts/:contactId', async (req) => {
    req.auth.require('master.edit', {});
    const { id, contactId } = z.object({ id: z.uuid(), contactId: z.uuid() }).parse(req.params);
    return req.auth.db(async (tx) => {
      await tx.delete(schema.addressContact).where(and(eq(schema.addressContact.id, contactId), eq(schema.addressContact.addressId, id)));
      return { ok: true };
    });
  });

  /* 2.4 Vorlagen: Feiertage, Messgrößen (zentral), Tätigkeiten, Marker ------------------------------ */
  app.get('/templates/holiday-regions', async () => ({
    countries: HOLIDAY_COUNTRIES.map((c) => ({ ...c, regions: HOLIDAY_REGIONS[c.code] ?? [] })),
  }));

  app.get('/templates/holidays', async (req) => {
    const q = z
      .object({ country: z.string().length(2), region: z.string().max(10).optional(), year: z.coerce.number().int().min(1990).max(2100) })
      .parse(req.query);
    if (!isValidHolidayRegion(q.country, q.region ?? null)) throw new HttpError(400, 'validation', 'Unbekannte Region.');
    const options = await req.auth.db(async (tx) => (await tx.select().from(schema.tenantOptions))[0]);
    return holidaysFor(q.country, q.region ?? null, q.year, {
      halfDayDec24: options?.halfDayDec24 ?? false,
      halfDayDec31: options?.halfDayDec31 ?? false,
    });
  });

  app.get('/templates/measure-types', async (req) =>
    req.auth.db((tx) => tx.select().from(schema.measureTypeTemplate).orderBy(asc(schema.measureTypeTemplate.sort))),
  );

  /** Tätigkeiten einer Ebene plus die daraus wirksame Liste (global → OE-Kette). */
  app.get('/activities', async (req) => {
    const { orgUnitId } = z.object({ orgUnitId: z.uuid().optional() }).parse(req.query);
    return req.auth.db(async (tx) => {
      const rows = await tx.select().from(schema.activity).where(isNull(schema.activity.projectId)).orderBy(asc(schema.activity.name));
      const org = await loadOrg(tx);
      const chain = orgUnitId ? org.pathOf(orgUnitId).reverse() : [];
      const levels = [rows.filter((r) => r.orgUnitId === null), ...chain.map((id) => rows.filter((r) => r.orgUnitId === id))];
      return {
        global: rows.filter((r) => r.orgUnitId === null),
        level: orgUnitId ? rows.filter((r) => r.orgUnitId === orgUnitId) : [],
        inherited: orgUnitId ? effectiveActivities(levels.slice(0, -1)) : [],
        effective: effectiveActivities(levels),
        canEdit: req.auth.can('master.edit', {}),
      };
    });
  });

  app.post('/activities', async (req) => {
    req.auth.require('master.edit', {});
    const body = ActivityBody.parse(req.body);
    return req.auth.db(async (tx) => {
      try {
        const [row] = await tx
          .insert(schema.activity)
          .values({ tenantId: req.auth.tenantId, ...body })
          .returning({ id: schema.activity.id });
        return row;
      } catch (e) {
        conflictFrom(e, {});
      }
    });
  });

  app.patch('/activities/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    const body = z.object({ name: zName(100), active: z.boolean() }).partial().strict().parse(req.body);
    return req.auth.db(async (tx) => {
      await tx.update(schema.activity).set(body).where(eq(schema.activity.id, id));
      return { ok: true };
    });
  });

  app.delete('/activities/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      try {
        await tx.delete(schema.activity).where(eq(schema.activity.id, id));
      } catch (e) {
        conflictFrom(e, {});
      }
      return { ok: true };
    });
  });

  app.get('/markers', async (req) => req.auth.db((tx) => tx.select().from(schema.marker).orderBy(asc(schema.marker.name))));
  app.post('/markers', async (req) => {
    req.auth.require('master.edit', {});
    const body = MarkerBody.parse(req.body);
    return req.auth.db(async (tx) => {
      try {
        const [row] = await tx.insert(schema.marker).values({ ...body, tenantId: req.auth.tenantId }).returning({ id: schema.marker.id });
        return row;
      } catch (e) {
        conflictFrom(e, { marker_name_uq: 'Diesen Marker gibt es bereits.' });
      }
    });
  });
  app.patch('/markers/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    const body = MarkerBody.partial().strict().parse(req.body);
    return req.auth.db(async (tx) => {
      try {
        await tx.update(schema.marker).set(body).where(eq(schema.marker.id, id));
      } catch (e) {
        conflictFrom(e, { marker_name_uq: 'Diesen Marker gibt es bereits.' });
      }
      return { ok: true };
    });
  });
  app.delete('/markers/:id', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      try {
        await tx.delete(schema.marker).where(eq(schema.marker.id, id));
      } catch (e) {
        conflictFrom(e, {});
      }
      return { ok: true };
    });
  });
}
