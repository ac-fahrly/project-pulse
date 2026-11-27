/**
 * 7.5 Revisionssicherheit (Spec-Update 25.11.2026, Stufe 3b): Export für Betriebsprüfung und Steuerberater je Zeitraum
 * im GDPdU-Format (ZIP mit index.xml, Belegliste.csv und Tabellen für Rechnungen, Positionen, Zahlungen, Mahnungen,
 * Angebote; die DTD gdpdu-01-09-2004.dtd liegt bei, sobald sie im Projekt hinterlegt ist – Entscheidung 26.11.2026) und
 * Vorlage der Verfahrensdokumentation für Angebots-, Rechnungs- und Mahnprozess. Je Mandant (eigene Nummernkreise,
 * Belege und Export, 1.5.1). Recht: „Zahlungen und Mahnungen bearbeiten“ oder „Einrichtung und Optionen ändern“.
 */
import { inSeries, schema, type Db } from '@pulse/db';
import { DOCUMENT_STATUS_LABELS, INVOICE_KIND_LABELS, OFFER_OUTCOME_LABELS, OFFER_STATUS_LABELS, PERMISSIONS, payableOf, SYSTEM_ROLES, type InvoiceKind, type OfferOutcome, type OfferStatus } from '@pulse/domain';
import { asc } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { loadInvoiceStates } from '../lib/billing';
import { zDate } from '../lib/validation';
import { zip } from '../lib/zip';

export const GDPDU_DTD_NAME = 'gdpdu-01-09-2004.dtd';
export const GDPDU_DTD_PATH = fileURLToPath(new URL(`../../assets/${GDPDU_DTD_NAME}`, import.meta.url));

type ColType = 'text' | 'date' | 'num';
interface GdpduTable {
  file: string;
  name: string;
  description: string;
  key: string;
  columns: [string, ColType][];
  rows: (string | number | null | undefined)[][];
}

const d = (v: string | Date | null | undefined) => {
  if (!v) return '';
  const iso = typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10);
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
};
const eur = (cents: number | null | undefined) => (cents === null || cents === undefined ? '' : (cents / 100).toFixed(2).replace('.', ','));
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cell = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`;

function csv(t: GdpduTable) {
  // GDPdU: ohne Kopfzeile, Spalten in index.xml beschrieben; Semikolon, Text in Anführungszeichen, CRLF
  return t.rows.map((r) => r.map(cell).join(';')).join('\r\n') + (t.rows.length ? '\r\n' : '');
}

export function indexXml(tables: readonly GdpduTable[], supplier: { name: string; location: string }, from: string, to: string) {
  const col = ([name, type]: [string, ColType], primary: boolean) => {
    const tag = primary ? 'VariablePrimaryKey' : 'VariableColumn';
    const t = type === 'date' ? '<Date><Format>DD.MM.YYYY</Format></Date>' : type === 'num' ? '<Numeric><Accuracy>2</Accuracy></Numeric>' : '<AlphaNumeric/>';
    return `        <${tag}><Name>${xml(name)}</Name>${t}</${tag}>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE DataSet SYSTEM "${GDPDU_DTD_NAME}">
<DataSet>
  <Version>1.0</Version>
  <DataSupplier>
    <Name>${xml(supplier.name)}</Name>
    <Location>${xml(supplier.location)}</Location>
    <Comment>ProjectPulse – Belege ${d(from)} bis ${d(to)}</Comment>
  </DataSupplier>
  <Media>
    <Name>Datenträger 1</Name>
${tables
  .map(
    (t) => `    <Table>
      <URL>${t.file}</URL>
      <Name>${xml(t.name)}</Name>
      <Description>${xml(t.description)}</Description>
      <Validity><Range><From>${d(from)}</From><To>${d(to)}</To></Range><Format>DD.MM.YYYY</Format></Validity>
      <UTF8/>
      <DecimalSymbol>,</DecimalSymbol>
      <DigitGroupingSymbol>.</DigitGroupingSymbol>
      <VariableLength>
        <ColumnDelimiter>;</ColumnDelimiter>
        <RecordDelimiter>&#13;&#10;</RecordDelimiter>
        <TextEncapsulator>"</TextEncapsulator>
${t.columns.map((c) => col(c, c[0] === t.key)).join('\n')}
      </VariableLength>
    </Table>`,
  )
  .join('\n')}
  </Media>
</DataSet>
`;
}

function access(req: FastifyRequest) {
  if (!req.auth.can('settings.edit', {})) req.auth.require('payments.manage', {});
}

export async function gobdRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /** GDPdU-Export (ZIP) für einen Zeitraum (Belegdatum) */
  app.get('/gdpdu-export', async (req, reply) => {
    access(req);
    const q = z.object({ from: zDate, to: zDate }).parse(req.query);
    if (q.from > q.to) throw new HttpError(400, 'validation', 'Der Zeitraum beginnt nach seinem Ende.');
    const tables = await req.auth.db(async (tx) => {
      const [invoices, lines, payments, allocations, dunnings, offers, projects, phases, profile, [tenantRow]] = await inSeries(
        () => tx.select().from(schema.invoice).orderBy(asc(schema.invoice.number)),
        () => tx.select().from(schema.invoiceLine).orderBy(asc(schema.invoiceLine.sort)),
        () => tx.select().from(schema.payment).orderBy(asc(schema.payment.date)),
        () => tx.select().from(schema.paymentAllocation),
        () => tx.select().from(schema.dunning).orderBy(asc(schema.dunning.date)),
        () => tx.select().from(schema.offer).orderBy(asc(schema.offer.number)),
        () => tx.select({ id: schema.project.id, number: schema.project.number }).from(schema.project),
        () => tx.select({ id: schema.phase.id, code: schema.phase.code, name: schema.phase.name }).from(schema.phase),
        () => tx.select().from(schema.tenantProfile),
        () => tx.select({ name: schema.tenant.name }).from(schema.tenant),
      );
      const states = new Map((await loadInvoiceStates(tx, req.auth.today)).map((s) => [s.id, s]));
      const inPeriod = (v: string | Date | null) => {
        const iso = !v ? '' : typeof v === 'string' ? v.slice(0, 10) : v.toISOString().slice(0, 10);
        return iso >= q.from && iso <= q.to;
      };
      const proj = (id: string) => projects.find((p) => p.id === id)?.number ?? '';
      const recipient = (r: unknown) => (r as { name?: string } | null)?.name ?? '';
      const inv = invoices.filter((i) => i.number && (i.status === 'released' || i.status === 'cancelled') && inPeriod(i.invoiceDate));
      const invNo = (id: string | null) => invoices.find((i) => i.id === id)?.number ?? '';
      const off = offers.filter((o) => o.number && inPeriod(o.offerDate));
      const dun = dunnings.filter((x) => inPeriod(x.date));
      const pay = payments.filter((p) => inPeriod(p.date));
      const out: GdpduTable[] = [
        {
          file: 'belegliste.csv',
          name: 'Belegliste',
          description: 'Alle Belege des Zeitraums: Angebote, Rechnungen (inkl. Storno), Mahnungen',
          key: 'Belegnummer',
          columns: [['Belegart', 'text'], ['Belegnummer', 'text'], ['Belegdatum', 'date'], ['Projekt', 'text'], ['Empfänger', 'text'], ['Netto', 'num'], ['USt', 'num'], ['Brutto', 'num'], ['Status', 'text'], ['Gesperrt am', 'date']],
          rows: [
            ...off.map((o) => ['Angebot', o.number, d(o.offerDate), proj(o.projectId), recipient(o.recipient), eur(o.netCents), eur(o.vatCents), eur(o.grossCents), OFFER_STATUS_LABELS[o.status as OfferStatus], d(o.lockedAt)]),
            ...inv.map((i) => [INVOICE_KIND_LABELS[i.kind as InvoiceKind], i.number, d(i.invoiceDate), proj(i.projectId), recipient(i.recipient), eur(i.netCents), eur(i.vatCents), eur(i.grossCents), states.get(i.id)?.docStatusLabel ?? i.status, d(i.lockedAt)]),
            ...dun.map((x) => ['Mahnung', x.number ?? '', d(x.date), proj(invoices.find((i) => i.id === x.invoiceId)?.projectId ?? ''), recipient(invoices.find((i) => i.id === x.invoiceId)?.recipient), '', '', eur(x.feeCents + x.interestCents + x.flatFeeCents), `Stufe ${x.level} zu ${invNo(x.invoiceId)}`, d(x.lockedAt)]),
          ],
        },
        {
          file: 'rechnungen.csv',
          name: 'Rechnungen',
          description: 'Ausgangsrechnungen mit Beträgen je Steuersatz, Einbehalt, Zu-/Abschlägen und Status',
          key: 'Rechnungsnummer',
          columns: [
            ['Rechnungsnummer', 'text'], ['Rechnungsdatum', 'date'], ['Art', 'text'], ['Projekt', 'text'], ['Empfänger', 'text'], ['Leistung von', 'date'], ['Leistung bis', 'date'],
            ['USt-Satz', 'num'], ['Netto', 'num'], ['USt', 'num'], ['davon Nachversteuerung', 'num'], ['Brutto', 'num'], ['Sicherheitseinbehalt', 'num'], ['Brutto-Zu-/Abschläge', 'num'],
            ['Durchlaufende Posten', 'num'], ['Zahlbetrag', 'num'], ['Fälligkeit', 'date'], ['Bezug (Storno zu)', 'text'], ['Manuell erfasst', 'text'], ['Status', 'text'],
          ],
          rows: inv.map((i) => [
            i.number, d(i.invoiceDate), INVOICE_KIND_LABELS[i.kind as InvoiceKind], proj(i.projectId), recipient(i.recipient), d(i.serviceFrom), d(i.serviceUntil),
            i.vatRatePct.replace('.', ','), eur(i.netCents), eur(i.vatCents), eur(i.vatAdjustmentCents), eur(i.grossCents), eur(i.retentionCents), eur(i.grossAdjustmentCents),
            eur(i.passThroughCents), eur(payableOf(i)), d(i.dueDate), invNo(i.cancelsInvoiceId), i.isManual ? 'ja' : 'nein', states.get(i.id)?.docStatusLabel ?? (i.status === 'cancelled' ? DOCUMENT_STATUS_LABELS.cancelled : ''),
          ]),
        },
        {
          file: 'rechnungspositionen.csv',
          name: 'Rechnungspositionen',
          description: 'Positionen je Rechnung (Honorar je Phase, Nebenkosten, Zeithonorar, Abzüge, Brutto-Zu-/Abschläge, durchlaufende Posten)',
          key: 'Rechnungsnummer',
          columns: [['Rechnungsnummer', 'text'], ['Position', 'num'], ['Art', 'text'], ['Bezeichnung', 'text'], ['Phase', 'text'], ['Leistung kumuliert', 'num'], ['bisher abgerechnet', 'num'], ['Betrag', 'num']],
          rows: inv.flatMap((i) =>
            lines
              .filter((l) => l.invoiceId === i.id)
              .map((l, n) => {
                const ph = phases.find((p) => p.id === l.phaseId);
                return [i.number, n + 1, l.kind, l.description, ph ? [ph.code, ph.name].filter(Boolean).join(' ') : '', eur(l.cumulativeCents), eur(l.previousCents), eur(l.netCents)];
              }),
          ),
        },
        {
          file: 'zahlungen.csv',
          name: 'Zahlungen',
          description: 'Zahlungseingänge mit Zuordnung zu Rechnungen und Differenzen (Skonto, Einbehalt, sonstige)',
          key: 'Zahlung',
          columns: [['Zahlung', 'text'], ['Zahlungsdatum', 'date'], ['Belegnummer', 'text'], ['Betrag', 'num'], ['Rechnungsnummer', 'text'], ['zugeordnet', 'num'], ['Differenz', 'num'], ['Differenzgrund', 'text'], ['Verwendungszweck', 'text']],
          rows: pay.flatMap((p) => {
            const al = allocations.filter((a) => a.paymentId === p.id);
            const base = [p.id, d(p.date), p.receiptNo ?? '', eur(p.amountCents)];
            return al.length ? al.map((a) => [...base, invNo(a.invoiceId), eur(a.amountCents), eur(a.differenceCents), a.differenceReason ?? '', p.reference ?? '']) : [[...base, '', '', '', '', p.reference ?? '']];
          }),
        },
        {
          file: 'mahnungen.csv',
          name: 'Mahnungen',
          description: 'Mahnungen mit Stufe, offenem Betrag, Gebühren und Verzugszinsen',
          key: 'Mahnnummer',
          columns: [['Mahnnummer', 'text'], ['Datum', 'date'], ['Stufe', 'num'], ['Rechnungsnummer', 'text'], ['offener Betrag', 'num'], ['Gebühr', 'num'], ['Zinsen', 'num'], ['Pauschale', 'num']],
          rows: dun.map((x) => [x.number ?? '', d(x.date), x.level, invNo(x.invoiceId), eur(x.openCents), eur(x.feeCents), eur(x.interestCents), eur(x.flatFeeCents)]),
        },
        {
          file: 'angebote.csv',
          name: 'Angebote',
          description: 'Versendete Angebote mit festgehaltenem Betrag, Status und Ergebnis',
          key: 'Angebotsnummer',
          columns: [['Angebotsnummer', 'text'], ['Version', 'num'], ['Datum', 'date'], ['Bindefrist', 'date'], ['Projekt', 'text'], ['Empfänger', 'text'], ['Netto', 'num'], ['USt', 'num'], ['Brutto', 'num'], ['Status', 'text'], ['Ergebnis', 'text']],
          rows: off.map((o) => [o.number, o.version, d(o.offerDate), d(o.validUntil), proj(o.projectId), recipient(o.recipient), eur(o.netCents), eur(o.vatCents), eur(o.grossCents), OFFER_STATUS_LABELS[o.status as OfferStatus], o.outcome ? OFFER_OUTCOME_LABELS[o.outcome as OfferOutcome] : '']),
        },
      ];
      const p = profile[0];
      return { out, supplier: { name: tenantRow?.name ?? '', location: [p?.street, [p?.postalCode, p?.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') } };
    });
    const files = [
      { name: 'index.xml', data: indexXml(tables.out, tables.supplier, q.from, q.to) },
      ...tables.out.map((t) => ({ name: t.file, data: csv(t) })),
      ...(existsSync(GDPDU_DTD_PATH) ? [{ name: GDPDU_DTD_NAME, data: new Uint8Array(readFileSync(GDPDU_DTD_PATH)) }] : []),
    ];
    reply.header('content-type', 'application/zip').header('content-disposition', `attachment; filename="gdpdu-${q.from}-${q.to}.zip"`);
    return zip(files);
  });

  /** Vorlage der Verfahrensdokumentation (7.5) mit den Einstellungen des Mandanten */
  app.get('/gobd/procedure', async (req) => {
    access(req);
    return req.auth.db(async (tx) => {
      const [[o], profile, [tenantRow], roles, rolePerms] = await inSeries(
        () => tx.select().from(schema.tenantOptions),
        () => tx.select().from(schema.tenantProfile),
        () => tx.select({ name: schema.tenant.name }).from(schema.tenant),
        () => tx.select().from(schema.role),
        () => tx.select().from(schema.rolePermission),
      );
      const holders = (code: string) => roles.filter((r) => rolePerms.some((rp) => rp.roleId === r.id && rp.permissionCode === code)).map((r) => r.name);
      const codes = ['invoice_out.create', 'invoice_out.approve', 'invoice_out.approve_large', 'payments.manage', 'project.edit', 'settings.edit'] as const;
      return {
        tenant: { name: tenantRow?.name ?? '', ...(profile[0] ?? {}) },
        today: req.auth.today,
        options: {
          invoiceNumberPattern: o?.invoiceNumberPattern ?? null,
          invoiceNumberPerUnit: o?.invoiceNumberPerUnit ?? false,
          offerNumberPattern: o?.offerNumberPattern ?? null,
          dunningNumberPattern: o?.dunningNumberPattern ?? null,
          invoiceApprovalLimitCents: o?.invoiceApprovalLimitCents ?? null,
          paymentTermDays: o?.paymentTermDays ?? null,
          offerValidDays: o?.offerValidDays ?? null,
        },
        permissions: codes.map((c) => ({ code: c, label: PERMISSIONS[c].label, roles: holders(c) })),
        systemRoles: SYSTEM_ROLES.map((r) => r.name),
        dtdPresent: existsSync(GDPDU_DTD_PATH),
      };
    });
  });
}
