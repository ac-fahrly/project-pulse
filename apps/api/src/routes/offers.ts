/**
 * 4.2.3 Angebotsbelege (Spec-Update 25.11.2026, Stufe 3a): je Ansatz Versionen mit Kopf (Nummer, Datum, Bindefrist,
 * Überschrift, Bezug, Ansprechpartner, Zusatzfelder, Anlagen, Texte mit Datenfeldern, Druckoptionen). „Versendet“ vergibt
 * die Nummer und hält Berechnung, Empfänger und Absender fest (GoBD 7.5, Trigger `offer_lock`). Ergebnis: beauftragt
 * (Hauptvertrag → Projektstatus „beauftragt“ mit Beauftragungsdatum; Nachtrag → Nachtrag beauftragt), abgelehnt,
 * Korrekturauftrag (neue Version); danach „abgeschlossen“. Angebotsübersicht nach Zeitraum und Status.
 * Rechte: sehen mit „Honorare sehen“, ändern mit „Projekte pflegen“ (wie die Honorarberechnung).
 */
import { inSeries, nextOfferNumber, recipientSnapshot, schema, type Db, type Tx } from '@pulse/db';
import { addDays, isoDate, OFFER_STATUS_LABELS, OFFER_OUTCOME_LABELS, type OfferOutcome, type OfferStatus } from '@pulse/domain';
import { asc, desc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { isCommissioned, loadProjectScope, projectPlacement, projectTarget } from '../lib/projects';
import { IdParams, zDate, zText } from '../lib/validation';
import { calcAccess, changeAddendumStatus, offerPayload } from './fees';
import { numberUnit } from './invoices';
import { access, changeStatus } from './projects';

export const DEFAULT_OFFER_INTRO = '{Anrede}\n\nfür die Planungsleistungen zum Bauvorhaben {Bauvorhaben} bieten wir Ihnen auf Grundlage der HOAI 2021 folgendes Honorar an:';
export const DEFAULT_OFFER_CLOSING = 'An dieses Angebot halten wir uns bis zum {Bindefrist} gebunden. Wir freuen uns auf Ihren Auftrag.\n\nMit freundlichen Grüßen';

const HeaderBody = z
  .object({
    offerDate: zDate,
    validUntil: zDate,
    title: z.string().trim().min(1).max(200),
    reference: zText(500),
    contactEmployeeId: z.uuid().nullable(),
    intro: zText(4000),
    closing: zText(4000),
    attachments: zText(1000),
    extraFields: z.array(z.object({ label: z.string().trim().min(1).max(60), value: z.string().trim().max(200) })).max(10).nullable(),
    printCosts: z.boolean(),
    printCalcPath: z.boolean(),
    printZone: z.boolean(),
  })
  .partial()
  .strict();

type OfferRow = typeof schema.offer.$inferSelect;

async function offerAccess(req: FastifyRequest, tx: Tx, id: string, edit: boolean) {
  const [o] = await tx.select().from(schema.offer).where(eq(schema.offer.id, id));
  if (!o) throw new HttpError(404, 'not_found', 'Angebot nicht gefunden.');
  const a = await calcAccess(req, tx, o.calculationId, edit);
  return { offer: o, ...a };
}

/** Ansprechpartner: Mitarbeiter des angemeldeten Nutzers, sonst Projektleiter zum Stichtag */
async function defaultContact(req: FastifyRequest, tx: Tx, projectId: string) {
  const [me] = await tx.select({ id: schema.employee.id }).from(schema.employee).where(eq(schema.employee.userId, req.auth.userId));
  if (me) return me.id;
  return projectPlacement(await loadProjectScope(tx), projectId, req.auth.today).managerId ?? null;
}

function view(o: OfferRow, extra: Record<string, unknown> = {}) {
  return {
    ...o,
    statusLabel: OFFER_STATUS_LABELS[o.status as OfferStatus],
    outcomeLabel: o.outcome ? OFFER_OUTCOME_LABELS[o.outcome as OfferOutcome] : null,
    content: undefined,
    ...extra,
  };
}

export async function offerRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /** Angebotsübersicht (4.2.3) nach Zeitraum (Angebotsdatum) und Status */
  app.get('/offer-documents', async (req) => {
    req.auth.requireAnywhere('fee.view');
    const q = z.object({ from: zDate.optional(), to: zDate.optional(), status: z.enum(['draft', 'sent', 'done', 'closed']).optional() }).parse(req.query);
    return req.auth.db(async (tx) => {
      const [rows, projects, calcs, employees, scope] = await inSeries(
        () => tx.select().from(schema.offer).orderBy(desc(schema.offer.offerDate), desc(schema.offer.createdAt)),
        () => tx.select({ id: schema.project.id, number: schema.project.number, name: schema.project.name, status: schema.project.status }).from(schema.project),
        () => tx.select({ id: schema.feeCalculation.id, name: schema.feeCalculation.name, kind: schema.feeCalculation.kind, number: schema.feeCalculation.number }).from(schema.feeCalculation),
        () => tx.select({ id: schema.employee.id, shortcode: schema.employee.shortcode, firstName: schema.employee.firstName, lastName: schema.employee.lastName }).from(schema.employee),
        () => loadProjectScope(tx),
      );
      const today = req.auth.today;
      return {
        offers: rows
          .filter((o) => (!q.from || o.offerDate >= q.from) && (!q.to || o.offerDate <= q.to) && (!q.status || o.status === q.status))
          .filter((o) => req.auth.can('fee.view', projectTarget(scope, o.projectId, today)))
          .map((o) => {
            const p = projects.find((x) => x.id === o.projectId)!;
            const c = calcs.find((x) => x.id === o.calculationId)!;
            const e = employees.find((x) => x.id === o.contactEmployeeId);
            const place = projectPlacement(scope, o.projectId, today);
            return {
              ...view(o),
              project: { id: p.id, number: p.number, name: p.name },
              calculation: { id: c.id, name: c.name, kind: c.kind, number: c.number },
              teamName: place.team?.name ?? null,
              contact: e ? `${e.firstName} ${e.lastName}` : null,
              expired: o.status === 'sent' && o.validUntil < today,
              recipientName: (o.recipient as { name?: string } | null)?.name ?? null,
            };
          }),
      };
    });
  });

  /** Angebote eines Projekts (alle Ansätze) */
  app.get('/projects/:id/offer-documents', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const calcs = await tx.select().from(schema.feeCalculation).where(eq(schema.feeCalculation.projectId, id));
      if (!calcs.length) return { offers: [] };
      await calcAccess(req, tx, calcs[0]!.id, false);
      const rows = await tx.select().from(schema.offer).where(eq(schema.offer.projectId, id)).orderBy(asc(schema.offer.calculationId), desc(schema.offer.version));
      return { offers: rows.map((o) => view(o, { expired: o.status === 'sent' && o.validUntil < req.auth.today })) };
    });
  });

  /** neuer Entwurf zu einem Ansatz (höchstens ein offener Entwurf bzw. ein versendetes Angebot je Ansatz) */
  app.post('/fee-calculations/:id/offer-documents', async (req) => {
    const { id } = IdParams.parse(req.params);
    z.object({}).strict().parse(req.body ?? {});
    return req.auth.db(async (tx) => {
      const { calc, project } = await calcAccess(req, tx, id, true);
      const existing = await tx.select().from(schema.offer).where(eq(schema.offer.calculationId, id));
      if (existing.some((o) => o.status === 'draft')) throw new HttpError(409, 'conflict', 'Zu diesem Ansatz gibt es schon einen Angebotsentwurf.');
      if (existing.some((o) => o.status === 'sent')) throw new HttpError(409, 'conflict', 'Das versendete Angebot ist noch offen; Änderungen über „Korrekturauftrag“.');
      if (calc.kind === 'addendum' && calc.status === 'commissioned') throw new HttpError(409, 'conflict', 'Der Nachtrag ist bereits beauftragt.');
      const [opt] = await tx.select({ days: schema.tenantOptions.offerValidDays }).from(schema.tenantOptions);
      const [row] = await tx
        .insert(schema.offer)
        .values({
          tenantId: req.auth.tenantId,
          projectId: project.id,
          calculationId: id,
          version: Math.max(0, ...existing.map((o) => o.version)) + 1,
          offerDate: req.auth.today,
          validUntil: addDays(req.auth.today, opt?.days ?? 30),
          title: calc.kind === 'addendum' ? `Nachtragsangebot ${calc.number} – ${calc.name}` : `Honorarangebot – ${calc.name}`,
          contactEmployeeId: await defaultContact(req, tx, project.id),
          intro: DEFAULT_OFFER_INTRO,
          closing: DEFAULT_OFFER_CLOSING,
          createdBy: req.auth.userId,
        })
        .returning({ id: schema.offer.id });
      return { id: row!.id };
    });
  });

  /** Beleg: Kopf und Inhalt (Entwurf: aktueller Stand der Berechnung; versendet: festgehaltener Stand) */
  app.get('/offer-documents/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { offer: o } = await offerAccess(req, tx, id, false);
      const live = o.lockedAt ? null : await offerPayload(req, tx, o.calculationId);
      const content = (o.content ?? live) as Awaited<ReturnType<typeof offerPayload>>;
      const contact = o.contactEmployeeId ? (await tx.select().from(schema.employee).where(eq(schema.employee.id, o.contactEmployeeId)))[0] : null;
      const versions = await tx.select({ id: schema.offer.id, version: schema.offer.version, number: schema.offer.number, status: schema.offer.status, outcome: schema.offer.outcome }).from(schema.offer).where(eq(schema.offer.calculationId, o.calculationId)).orderBy(asc(schema.offer.version));
      return {
        offer: view(o),
        content,
        recipient: o.recipient ?? (live?.client ? { ...live.client } : null),
        issuer: o.issuer ?? (live ? { ...live.issuer, contact: contact ? { name: `${contact.firstName} ${contact.lastName}`, email: contact.businessEmail, phone: contact.businessPhone } : null } : null),
        versions,
        canEdit: req.auth.can('project.edit', projectTarget(await loadProjectScope(tx), o.projectId, req.auth.today)),
      };
    });
  });

  app.patch('/offer-documents/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = HeaderBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const { offer: o } = await offerAccess(req, tx, id, true);
      if (o.status !== 'draft') throw new HttpError(409, 'offer_locked', 'Versendete Angebote sind gesperrt (GoBD, 7.5).');
      const next = { ...o, ...body };
      if (next.validUntil < next.offerDate) throw new HttpError(400, 'validation', 'Die Bindefrist liegt vor dem Angebotsdatum.');
      await tx.update(schema.offer).set({ ...body, updatedBy: req.auth.userId }).where(eq(schema.offer.id, id));
      return { ok: true };
    });
  });

  app.delete('/offer-documents/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { offer: o } = await offerAccess(req, tx, id, true);
      if (o.status !== 'draft') throw new HttpError(409, 'offer_locked', 'Versendete Angebote sind gesperrt (GoBD, 7.5).');
      await tx.delete(schema.offer).where(eq(schema.offer.id, id));
      return { ok: true };
    });
  });

  /** Versenden: Nummer, festgehaltener Stand von Berechnung, Empfänger und Absender; Nachtrag → „versendet“ */
  app.post('/offer-documents/:id/send', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.object({ date: zDate.optional() }).strict().parse(req.body ?? {});
    return req.auth.db(async (tx) => {
      const { offer: o, calc, project } = await offerAccess(req, tx, id, true);
      if (o.status !== 'draft') throw new HttpError(409, 'conflict', 'Das Angebot ist bereits versendet.');
      const date = body.date ?? o.offerDate;
      if (date > req.auth.today) throw new HttpError(400, 'validation', 'Das Datum liegt in der Zukunft.');
      const content = await offerPayload(req, tx, calc.id);
      if (content.result.agreedNetCents <= 0) throw new HttpError(409, 'conflict', 'Das Angebot hat noch kein Honorar.');
      if (!project.clientAddressId) throw new HttpError(409, 'conflict', 'Bitte zuerst den Auftraggeber im Projekt hinterlegen.');
      const [client] = await tx.select().from(schema.address).where(eq(schema.address.id, project.clientAddressId));
      const contact = o.contactEmployeeId ? (await tx.select().from(schema.employee).where(eq(schema.employee.id, o.contactEmployeeId)))[0] : null;
      const number = await nextOfferNumber(tx, req.auth.tenantId, isoDate(date), await numberUnit(tx, project.id, isoDate(date)));
      const validUntil = o.validUntil < date ? date : o.validUntil;
      await tx
        .update(schema.offer)
        .set({
          status: 'sent',
          number,
          offerDate: date,
          validUntil,
          content,
          recipient: recipientSnapshot(client, project.salutationOverride),
          issuer: { ...content.issuer, contact: contact ? { name: `${contact.firstName} ${contact.lastName}`, email: contact.businessEmail, phone: contact.businessPhone } : null },
          netCents: content.result.agreedNetCents,
          vatCents: content.result.vatCents,
          grossCents: content.result.grossCents,
          sentAt: new Date(),
          sentBy: req.auth.userId,
          lockedAt: new Date(),
          updatedBy: req.auth.userId,
        })
        .where(eq(schema.offer.id, id));
      if (calc.kind === 'addendum' && calc.status === 'draft') await changeAddendumStatus(req, tx, calc, 'sent', date);
      return { ok: true, number };
    });
  });

  /** Ergebnis: beauftragt (setzt Projektstatus bzw. beauftragt den Nachtrag), abgelehnt, Korrekturauftrag (neue Version) */
  app.post('/offer-documents/:id/decide', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.object({ outcome: z.enum(['commissioned', 'rejected', 'correction']), date: zDate, note: zText(1000) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const { offer: o, calc, project } = await offerAccess(req, tx, id, true);
      if (o.status !== 'sent') throw new HttpError(409, 'conflict', 'Nur versendete Angebote lassen sich erledigen.');
      if (body.date > req.auth.today) throw new HttpError(400, 'validation', 'Das Datum liegt in der Zukunft.');
      if (body.date < o.offerDate) throw new HttpError(400, 'validation', 'Das Datum liegt vor dem Angebotsdatum.');
      let newId: string | null = null;
      if (body.outcome === 'commissioned') {
        if (calc.kind === 'addendum') await changeAddendumStatus(req, tx, calc, 'commissioned', body.date);
        else {
          const history = await tx.select({ status: schema.projectStatusHistory.status }).from(schema.projectStatusHistory).where(eq(schema.projectStatusHistory.projectId, project.id));
          // 4.2.3: „beauftragt“ setzt Projektstatus und Beauftragungsdatum (nur beim ersten beauftragten Hauptvertrag)
          if (!isCommissioned(history)) await changeStatus(req, tx, await access(req, tx, project.id, 'project.edit'), { status: 'commissioned', effectiveDate: body.date, rejectionReason: null });
        }
      }
      if (body.outcome === 'rejected' && calc.kind === 'addendum') await changeAddendumStatus(req, tx, calc, 'rejected', body.date);
      await tx.update(schema.offer).set({ status: 'done', outcome: body.outcome, decidedOn: body.date, decisionNote: body.note ?? null, updatedBy: req.auth.userId }).where(eq(schema.offer.id, id));
      if (body.outcome === 'correction') {
        const [opt] = await tx.select({ days: schema.tenantOptions.offerValidDays }).from(schema.tenantOptions);
        const versions = await tx.select({ version: schema.offer.version }).from(schema.offer).where(eq(schema.offer.calculationId, calc.id));
        const [row] = await tx
          .insert(schema.offer)
          .values({
            tenantId: req.auth.tenantId,
            projectId: o.projectId,
            calculationId: o.calculationId,
            version: Math.max(...versions.map((v) => v.version)) + 1,
            correctionOfId: o.id,
            offerDate: req.auth.today,
            validUntil: addDays(req.auth.today, opt?.days ?? 30),
            title: o.title,
            reference: o.reference,
            contactEmployeeId: o.contactEmployeeId,
            intro: o.intro,
            closing: o.closing,
            attachments: o.attachments,
            extraFields: o.extraFields,
            printCosts: o.printCosts,
            printCalcPath: o.printCalcPath,
            printZone: o.printZone,
            createdBy: req.auth.userId,
          })
          .returning({ id: schema.offer.id });
        newId = row!.id;
      }
      return { ok: true, newId };
    });
  });

  app.post('/offer-documents/:id/close', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const { offer: o } = await offerAccess(req, tx, id, true);
      if (o.status !== 'done') throw new HttpError(409, 'conflict', 'Abschließen lassen sich nur erledigte Angebote.');
      await tx.update(schema.offer).set({ status: 'closed', closedAt: new Date(), updatedBy: req.auth.userId }).where(eq(schema.offer.id, id));
      return { ok: true };
    });
  });
}
