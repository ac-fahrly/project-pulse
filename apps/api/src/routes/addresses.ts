/**
 * 2.3 Adressdatenbank, Ausbau (Spec-Update 25.11.2026, Stufe 4a): Rollen je Projekt (Rechnungsempfänger ist Schuldner,
 * Bauleiter, Entwurfsverfasser …), gespeicherte Filter der Adressliste (persönlich), Dublettenbereinigung (Vorschläge,
 * „keine Dublette“, Zusammenführen mit Umhängen aller Verweise) und CSV-Import mit Vorschau.
 * Rechte: Rollen sehen mit „Projekte sehen“, ändern mit „Projekte pflegen“ im Projekt; Dubletten und Import mit
 * „Stammdaten pflegen“; Filter je Nutzer.
 */
import { schema, inSeries, recipientSnapshot, type Db, type Tx } from '@pulse/db';
import {
  addressRoleFor,
  DUPLICATE_REASON_LABELS,
  duplicateGroups,
  duplicateReasons,
  mergeAddressFields,
  pairKey,
  parseAddressCsv,
  PROJECT_ADDRESS_ROLE_LABELS,
  PROJECT_ADDRESS_ROLES,
  ADDRESS_ROLES,
  type AddressFields,
  type ProjectAddressRole,
} from '@pulse/domain';
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { projectTarget } from '../lib/projects';
import { conflictFrom, IdParams, sentFields, zText } from '../lib/validation';
import { access } from './projects';
import { defaultEInvoice } from './masterdata';

type AddressRow = typeof schema.address.$inferSelect;

const ROLE_CONFLICTS = {
  project_address_role_recipient_uq: 'Das Projekt hat bereits einen Rechnungsempfänger.',
  project_address_role_uq: 'Die Adresse hat diese Rolle im Projekt bereits.',
};

const RoleBody = z
  .object({
    role: z.enum(PROJECT_ADDRESS_ROLES),
    addressId: z.uuid(),
    contactId: z.uuid().nullable().default(null),
    label: zText(100),
    note: zText(1000),
  })
  .strict();

const fields = (a: AddressRow): AddressFields => ({
  kind: a.kind as AddressFields['kind'],
  name: a.name,
  name2: a.name2,
  street: a.street,
  postalCode: a.postalCode,
  city: a.city,
  country: a.country,
  email: a.email,
  phone: a.phone,
  website: a.website,
  vatId: a.vatId,
  roles: a.roles as AddressFields['roles'],
  paymentTermDays: a.paymentTermDays,
  clientType: a.clientType as AddressFields['clientType'],
  eInvoiceFormat: a.eInvoiceFormat as AddressFields['eInvoiceFormat'],
  salutation: a.salutation,
  notes: a.notes,
  active: a.active,
});

/** Wo eine Adresse verwendet wird (Anzeige in der Dublettenbereinigung). */
async function usage(tx: Tx, ids: readonly string[]) {
  const out = new Map<string, { projects: number; invoices: number; subcontracts: number; contacts: number }>(ids.map((id) => [id, { projects: 0, invoices: 0, subcontracts: 0, contacts: 0 }]));
  if (!ids.length) return out;
  const list = [...ids];
  const [projects, roles, invoices, orders, contacts] = await inSeries(
    () => tx.select({ a: schema.project.clientAddressId, id: schema.project.id }).from(schema.project).where(inArray(schema.project.clientAddressId, list)),
    () => tx.select({ a: schema.projectAddressRole.addressId, id: schema.projectAddressRole.projectId }).from(schema.projectAddressRole).where(inArray(schema.projectAddressRole.addressId, list)),
    () => tx.select({ a: schema.invoice.clientAddressId }).from(schema.invoice).where(inArray(schema.invoice.clientAddressId, list)),
    () => tx.select({ a: schema.subcontractOrder.addressId }).from(schema.subcontractOrder).where(inArray(schema.subcontractOrder.addressId, list)),
    () => tx.select({ a: schema.addressContact.addressId }).from(schema.addressContact).where(inArray(schema.addressContact.addressId, list)),
  );
  const projectSets = new Map<string, Set<string>>();
  for (const r of [...projects, ...roles]) {
    const s = projectSets.get(r.a!) ?? new Set<string>();
    s.add(r.id);
    projectSets.set(r.a!, s);
  }
  for (const [a, s] of projectSets) out.get(a)!.projects = s.size;
  for (const r of invoices) out.get(r.a!)!.invoices++;
  for (const r of orders) out.get(r.a)!.subcontracts++;
  for (const r of contacts) out.get(r.a)!.contacts++;
  return out;
}

/** Adressrolle (Auftraggeber/Projektbeteiligter) an der Adresse ergänzen, wenn die Projektrolle sie voraussetzt. */
async function ensureAddressRole(tx: Tx, addressId: string, role: ProjectAddressRole) {
  const [a] = await tx.select().from(schema.address).where(eq(schema.address.id, addressId));
  if (!a) throw new HttpError(404, 'not_found', 'Adresse nicht gefunden.');
  const need = addressRoleFor(role);
  if (!a.roles.includes(need)) await tx.update(schema.address).set({ roles: ADDRESS_ROLES.filter((r) => r === need || a.roles.includes(r)) }).where(eq(schema.address.id, addressId));
  return a;
}

async function assertContact(tx: Tx, addressId: string, contactId: string | null) {
  if (!contactId) return;
  const [c] = await tx.select({ addressId: schema.addressContact.addressId }).from(schema.addressContact).where(eq(schema.addressContact.id, contactId));
  if (!c || c.addressId !== addressId) throw new HttpError(400, 'validation', 'Der Ansprechpartner gehört nicht zu dieser Adresse.');
}

export async function addressRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /* Rollen je Projekt --------------------------------------------------------------------------------- */
  app.get('/projects/:id/address-roles', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { scope } = await access(req, tx, id, 'project.view');
      const rows = await tx
        .select({
          role: schema.projectAddressRole,
          address: { id: schema.address.id, name: schema.address.name, city: schema.address.city, email: schema.address.email, phone: schema.address.phone, paymentTermDays: schema.address.paymentTermDays },
          contact: { firstName: schema.addressContact.firstName, lastName: schema.addressContact.lastName, email: schema.addressContact.email, phone: schema.addressContact.phone },
        })
        .from(schema.projectAddressRole)
        .innerJoin(schema.address, eq(schema.address.id, schema.projectAddressRole.addressId))
        .leftJoin(schema.addressContact, eq(schema.addressContact.id, schema.projectAddressRole.contactId))
        .where(eq(schema.projectAddressRole.projectId, id))
        .orderBy(asc(schema.projectAddressRole.createdAt));
      const order = new Map(PROJECT_ADDRESS_ROLES.map((r, i) => [r, i]));
      return {
        canEdit: req.auth.can('project.edit', projectTarget(scope, id, req.auth.today)),
        roles: rows
          .map((r) => ({
            id: r.role.id,
            role: r.role.role,
            roleLabel: r.role.role === 'other' && r.role.label ? r.role.label : PROJECT_ADDRESS_ROLE_LABELS[r.role.role as ProjectAddressRole],
            label: r.role.label,
            note: r.role.note,
            addressId: r.address.id,
            addressName: r.address.name,
            city: r.address.city,
            email: r.contact?.email ?? r.address.email,
            phone: r.contact?.phone ?? r.address.phone,
            paymentTermDays: r.address.paymentTermDays,
            contactId: r.role.contactId,
            contactName: r.contact ? [r.contact.firstName, r.contact.lastName].filter(Boolean).join(' ') : null,
          }))
          .sort((a, b) => order.get(a.role as ProjectAddressRole)! - order.get(b.role as ProjectAddressRole)!),
      };
    });
  });

  app.post('/projects/:id/address-roles', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = RoleBody.parse(req.body);
    return req.auth.db(async (tx) => {
      await access(req, tx, id, 'project.edit');
      await ensureAddressRole(tx, body.addressId, body.role);
      await assertContact(tx, body.addressId, body.contactId);
      if (body.role === 'other' && !body.label) throw new HttpError(400, 'validation', 'Bitte die Rolle benennen.');
      try {
        const [row] = await tx
          .insert(schema.projectAddressRole)
          .values({ ...body, label: body.label ?? null, note: body.note ?? null, projectId: id, tenantId: req.auth.tenantId })
          .returning({ id: schema.projectAddressRole.id });
        return row;
      } catch (e) {
        conflictFrom(e, ROLE_CONFLICTS);
      }
    });
  });

  app.patch('/projects/:id/address-roles/:roleId', async (req) => {
    const { id, roleId } = z.object({ id: z.uuid(), roleId: z.uuid() }).parse(req.params);
    const body = sentFields(RoleBody.partial().strict().parse(req.body), req.body);
    return req.auth.db(async (tx) => {
      await access(req, tx, id, 'project.edit');
      const [cur] = await tx.select().from(schema.projectAddressRole).where(and(eq(schema.projectAddressRole.id, roleId), eq(schema.projectAddressRole.projectId, id)));
      if (!cur) throw new HttpError(404, 'not_found', 'Rolle nicht gefunden.');
      const next = { ...cur, ...body } as typeof cur;
      if (body.addressId || body.role) await ensureAddressRole(tx, next.addressId, next.role as ProjectAddressRole);
      if (body.addressId && body.addressId !== cur.addressId && body.contactId === undefined) next.contactId = null;
      await assertContact(tx, next.addressId, next.contactId);
      if (next.role === 'other' && !next.label) throw new HttpError(400, 'validation', 'Bitte die Rolle benennen.');
      try {
        await tx
          .update(schema.projectAddressRole)
          .set({ role: next.role, addressId: next.addressId, contactId: next.contactId, label: next.label, note: next.note })
          .where(eq(schema.projectAddressRole.id, roleId));
      } catch (e) {
        conflictFrom(e, ROLE_CONFLICTS);
      }
      return { ok: true };
    });
  });

  app.delete('/projects/:id/address-roles/:roleId', async (req) => {
    const { id, roleId } = z.object({ id: z.uuid(), roleId: z.uuid() }).parse(req.params);
    return req.auth.db(async (tx) => {
      await access(req, tx, id, 'project.edit');
      await tx.delete(schema.projectAddressRole).where(and(eq(schema.projectAddressRole.id, roleId), eq(schema.projectAddressRole.projectId, id)));
      return { ok: true };
    });
  });

  /* Gespeicherte Filter (persönlich) ------------------------------------------------------------------ */
  const Scope = z.enum(['address']);
  app.get('/saved-filters', async (req) => {
    req.auth.requireAnywhere('project.view');
    const { scope } = z.object({ scope: Scope }).parse(req.query);
    return req.auth.db((tx) =>
      tx
        .select({ id: schema.savedFilter.id, name: schema.savedFilter.name, definition: schema.savedFilter.definition })
        .from(schema.savedFilter)
        .where(and(eq(schema.savedFilter.userId, req.auth.userId), eq(schema.savedFilter.scope, scope)))
        .orderBy(asc(schema.savedFilter.name)),
    );
  });

  app.post('/saved-filters', async (req) => {
    req.auth.requireAnywhere('project.view');
    const body = z
      .object({
        scope: Scope,
        name: z.string().trim().min(1, 'Pflichtfeld').max(80),
        definition: z.record(z.string(), z.unknown()).refine((d) => JSON.stringify(d).length <= 4000, 'Filter zu groß'),
      })
      .strict()
      .parse(req.body);
    return req.auth.db(async (tx) => {
      // gleicher Name überschreibt den eigenen Filter
      const [row] = await tx
        .insert(schema.savedFilter)
        .values({ ...body, userId: req.auth.userId, tenantId: req.auth.tenantId })
        .onConflictDoUpdate({ target: [schema.savedFilter.tenantId, schema.savedFilter.userId, schema.savedFilter.scope, schema.savedFilter.name], set: { definition: body.definition } })
        .returning({ id: schema.savedFilter.id });
      return row;
    });
  });

  app.delete('/saved-filters/:id', async (req) => {
    req.auth.requireAnywhere('project.view');
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      await tx.delete(schema.savedFilter).where(and(eq(schema.savedFilter.id, id), eq(schema.savedFilter.userId, req.auth.userId)));
      return { ok: true };
    });
  });

  /* Dublettenbereinigung ------------------------------------------------------------------------------- */
  app.get('/addresses/duplicates', async (req) => {
    req.auth.require('master.edit', {});
    return req.auth.db(async (tx) => {
      const [rows, ignored] = await inSeries(
        () => tx.select().from(schema.address).orderBy(asc(schema.address.name)),
        () => tx.select({ a: schema.addressDuplicateIgnore.addressA, b: schema.addressDuplicateIgnore.addressB }).from(schema.addressDuplicateIgnore),
      );
      const groups = duplicateGroups(rows, new Set(ignored.map((i) => pairKey(i.a, i.b))));
      const use = await usage(tx, groups.flatMap((g) => g.ids));
      const byId = new Map(rows.map((r) => [r.id, r]));
      return groups.map((g) => ({
        addresses: g.ids.map((id) => {
          const a = byId.get(id)!;
          return { id, name: a.name, name2: a.name2, street: a.street, postalCode: a.postalCode, city: a.city, email: a.email, phone: a.phone, vatId: a.vatId, roles: a.roles, active: a.active, usage: use.get(id)! };
        }),
        pairs: g.pairs.map((p) => ({ ...p, reasonLabels: p.reasons.map((r) => DUPLICATE_REASON_LABELS[r]) })),
      }));
    });
  });

  app.post('/addresses/duplicates/ignore', async (req) => {
    req.auth.require('master.edit', {});
    const body = z.object({ ids: z.array(z.uuid()).min(2).max(50) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const ids = [...new Set(body.ids)].sort();
      const values: { tenantId: string; addressA: string; addressB: string }[] = [];
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) values.push({ tenantId: req.auth.tenantId, addressA: ids[i]!, addressB: ids[j]! });
      try {
        await tx.insert(schema.addressDuplicateIgnore).values(values).onConflictDoNothing();
      } catch (e) {
        conflictFrom(e, {});
      }
      return { ok: true };
    });
  });

  /**
   * Zusammenführen: Die Hauptadresse übernimmt Ansprechpartner, Projekte, Projektrollen, Rechnungen, Zahlungen,
   * Mahnsperren, NU-Aufträge und Eingangsrechnungen der Dubletten; leere Felder werden ergänzt; die Dubletten werden
   * gelöscht. Gesperrte Belege behalten ihren Inhalt (Empfänger-Snapshot); nur ihr Verweis auf die Adresse wird umgehängt.
   */
  app.post('/addresses/:id/merge', async (req) => {
    req.auth.require('master.edit', {});
    const { id } = IdParams.parse(req.params);
    const body = z.object({ duplicateIds: z.array(z.uuid()).min(1).max(20) }).strict().parse(req.body);
    const dupIds = [...new Set(body.duplicateIds)].filter((d) => d !== id);
    if (!dupIds.length) throw new HttpError(400, 'validation', 'Bitte mindestens eine andere Adresse wählen.');
    return req.auth.db(async (tx) => {
      const rows = await tx.select().from(schema.address).where(inArray(schema.address.id, [id, ...dupIds]));
      const master = rows.find((r) => r.id === id);
      if (!master || rows.length !== dupIds.length + 1) throw new HttpError(404, 'not_found', 'Adresse nicht gefunden.');
      const dups = dupIds.map((d) => rows.find((r) => r.id === d)!);
      await tx.execute(sql`select set_config('pulse.address_merge', 'on', true)`);

      // gesperrte Rechnungen ohne Empfänger-Snapshot (Altbestand) behalten den bisherigen Empfänger
      const legacy = await tx
        .select({ id: schema.invoice.id, addressId: schema.invoice.clientAddressId, projectId: schema.invoice.projectId })
        .from(schema.invoice)
        .where(and(inArray(schema.invoice.clientAddressId, dupIds), isNotNull(schema.invoice.lockedAt), isNull(schema.invoice.recipient)));
      for (const inv of legacy) {
        const [p] = await tx.select({ s: schema.project.salutationOverride }).from(schema.project).where(eq(schema.project.id, inv.projectId));
        await tx
          .update(schema.invoice)
          .set({ recipient: recipientSnapshot(dups.find((d) => d.id === inv.addressId), p?.s) })
          .where(eq(schema.invoice.id, inv.id));
      }

      // Projektrollen: doppelte Rollen (gleiche Rolle derselben Hauptadresse im Projekt) entfallen
      const masterRoles = await tx.select().from(schema.projectAddressRole).where(eq(schema.projectAddressRole.addressId, id));
      const dupRoles = await tx.select().from(schema.projectAddressRole).where(inArray(schema.projectAddressRole.addressId, dupIds));
      const seen = new Set(masterRoles.map((r) => `${r.projectId}:${r.role}`));
      for (const r of dupRoles) {
        const k = `${r.projectId}:${r.role}`;
        if (seen.has(k)) await tx.delete(schema.projectAddressRole).where(eq(schema.projectAddressRole.id, r.id));
        else {
          seen.add(k);
          await tx.update(schema.projectAddressRole).set({ addressId: id }).where(eq(schema.projectAddressRole.id, r.id));
        }
      }

      const moved = { contacts: 0, projects: 0, invoices: 0, payments: 0, subcontracts: 0, incomingInvoices: 0, dunningBlocks: 0 };
      const n = (r: unknown) => (r as { rowCount?: number }).rowCount ?? 0;
      try {
        // nur ein Hauptansprechpartner: der der Hauptadresse bleibt
        await tx
          .update(schema.addressContact)
          .set({ isPrimary: false })
          .where(and(inArray(schema.addressContact.addressId, dupIds), eq(schema.addressContact.isPrimary, true), sql`exists (select 1 from address_contact m where m.address_id = ${id} and m.is_primary)`));
        moved.contacts = n(await tx.update(schema.addressContact).set({ addressId: id }).where(inArray(schema.addressContact.addressId, dupIds)));
        moved.projects = n(await tx.update(schema.project).set({ clientAddressId: id }).where(inArray(schema.project.clientAddressId, dupIds)));
        moved.invoices = n(await tx.update(schema.invoice).set({ clientAddressId: id }).where(inArray(schema.invoice.clientAddressId, dupIds)));
        moved.payments = n(await tx.update(schema.payment).set({ payerAddressId: id }).where(inArray(schema.payment.payerAddressId, dupIds)));
        moved.subcontracts = n(await tx.update(schema.subcontractOrder).set({ addressId: id }).where(inArray(schema.subcontractOrder.addressId, dupIds)));
        moved.incomingInvoices = n(await tx.update(schema.incomingInvoice).set({ addressId: id }).where(inArray(schema.incomingInvoice.addressId, dupIds)));
        moved.dunningBlocks = n(await tx.update(schema.dunningBlock).set({ addressId: id }).where(inArray(schema.dunningBlock.addressId, dupIds)));
      } catch (e) {
        conflictFrom(e, { incoming_invoice_document_uq: 'Beide Adressen haben eine Eingangsrechnung mit derselben Belegnummer; bitte vorher prüfen.' });
      }
      const merged = mergeAddressFields(fields(master), dups.map(fields));
      const clientIdentityId = master.clientIdentityId ?? dups.find((d) => d.clientIdentityId)?.clientIdentityId ?? null;
      await tx.update(schema.address).set({ ...merged, clientIdentityId }).where(eq(schema.address.id, id));
      try {
        await tx.delete(schema.address).where(inArray(schema.address.id, dupIds));
      } catch (e) {
        conflictFrom(e, {});
      }
      return { ok: true, moved };
    });
  });

  /* CSV-Import ---------------------------------------------------------------------------------------------- */
  app.post('/addresses/import', { bodyLimit: 3_000_000 }, async (req) => {
    req.auth.require('master.edit', {});
    const body = z
      .object({
        csv: z.string().max(2_000_000, 'Datei zu groß (höchstens 2 MB)'),
        defaultRoles: z.array(z.enum(ADDRESS_ROLES)).max(3).default([]),
        /** ohne commit nur Vorschau */
        commit: z.boolean().default(false),
        /** Zeilen, die nicht importiert werden (z. B. erkannte Dubletten) */
        skipLines: z.array(z.number().int()).max(20_000).default([]),
      })
      .strict()
      .parse(req.body);
    const parsed = parseAddressCsv(body.csv, { roles: body.defaultRoles });
    if (parsed.rows.length > 5000) throw new HttpError(400, 'validation', 'Höchstens 5.000 Adressen je Import.');
    return req.auth.db(async (tx) => {
      const existing = await tx.select().from(schema.address);
      const preview = parsed.rows.map((r, i) => {
        const dupExisting = existing
          .map((e) => ({ id: e.id, name: e.name, city: e.city, reasons: duplicateReasons({ ...r.address, id: 'new' }, e) }))
          .filter((d) => d.reasons.length)
          .map((d) => ({ ...d, reasonLabels: d.reasons.map((x) => DUPLICATE_REASON_LABELS[x]) }));
        // Dubletten innerhalb der Datei (frühere Zeile gleicher Adresse)
        const dupInFile = parsed.rows.slice(0, i).find((o) => duplicateReasons({ ...o.address, id: 'a' }, { ...r.address, id: 'b' }).length)?.line ?? null;
        return { line: r.line, address: r.address, duplicates: dupExisting, duplicateOfLine: dupInFile };
      });
      if (!body.commit) return { rows: preview, errors: parsed.errors, mapped: parsed.mapped, unmapped: parsed.unmapped, imported: 0 };
      if (parsed.errors.length) throw new HttpError(400, 'validation', `Die Datei enthält ${parsed.errors.length} fehlerhafte Zeile(n); bitte korrigieren oder entfernen.`);
      const skip = new Set(body.skipLines);
      const toInsert = preview.filter((r) => !skip.has(r.line));
      for (let i = 0; i < toInsert.length; i += 500) {
        const chunk = toInsert.slice(i, i + 500);
        if (chunk.length)
          await tx.insert(schema.address).values(chunk.map((r) => ({ ...r.address, eInvoiceFormat: defaultEInvoice(r.address), tenantId: req.auth.tenantId })));
      }
      return { rows: [], errors: [], mapped: parsed.mapped, unmapped: parsed.unmapped, imported: toInsert.length };
    });
  });
}
