/**
 * Druckansichten (Entscheidung Phase 7): gesperrte Rechnung (7.1) und Mahnung (7.4) als druckfertige Seite;
 * „Drucken / als PDF speichern“ über den Browser. Anredeformel des Auftraggebers.
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { ArrowLeftIcon, PrinterIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/ui/form';
import { fmtDate, fmtEuro } from '@/lib/format';
import { q } from '@/lib/queries';
import type { InvoiceDetail } from '@/lib/types';
import { retentionLabel } from './rechnung-detail';

export function Sheet({ back, children }: { back: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-[210mm] space-y-4 p-4 md:p-6 print:max-w-none print:p-0">
      <div className="flex items-center justify-between print:hidden">
        {back}
        <Button size="sm" onClick={() => window.print()}><PrinterIcon /> Drucken / als PDF speichern</Button>
      </div>
      <article className="space-y-6 rounded-md border bg-white p-[15mm] text-[10.5pt] leading-relaxed text-neutral-900 shadow-sm print:rounded-none print:border-0 print:p-0 print:shadow-none">
        {children}
      </article>
    </div>
  );
}

function Letterhead({ d, title, meta }: { d: InvoiceDetail; title: string; meta: [string, string][] }) {
  const c = d.client;
  const i = d.issuer;
  return (
    <>
      <header className="flex justify-between gap-6">
        <div>
          <p className="text-lg font-semibold">{i.name}</p>
          <p className="text-xs text-neutral-600">{[i.street, [i.postalCode, i.city].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="text-right text-xs text-neutral-600">
          {i.phone && <p>Tel. {i.phone}</p>}
          {i.email && <p>{i.email}</p>}
        </div>
      </header>
      <div className="grid grid-cols-[1fr_auto] gap-6 pt-4">
        <address className="not-italic">
          <p className="text-[8pt] text-neutral-500 underline">{[i.name, i.street, [i.postalCode, i.city].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</p>
          {c ? (
            <>
              <p>{c.name}</p>
              {c.name2 && <p>{c.name2}</p>}
              {c.street && <p>{c.street}</p>}
              <p>{[c.postalCode, c.city].filter(Boolean).join(' ')}</p>
            </>
          ) : (
            <p>—</p>
          )}
        </address>
        <dl className="grid grid-cols-[auto_auto] gap-x-4 text-sm">
          {meta.map(([k, v]) => [<dt key={`${k}t`} className="text-neutral-600">{k}</dt>, <dd key={`${k}d`} className="num text-right">{v}</dd>])}
        </dl>
      </div>
      <h1 className="pt-4 text-xl font-semibold">{title}</h1>
      <p>Bauvorhaben / Projekt: {d.project.number} {d.project.name}</p>
      {d.contract.addendumId && <p>Nachtrag {d.contract.number} „{d.contract.name}“ zum Hauptvertrag des Projekts {d.project.number}</p>}
    </>
  );
}

function Footer({ d }: { d: InvoiceDetail }) {
  const i = d.issuer;
  return (
    <footer className="border-t pt-3 text-[8pt] text-neutral-600">
      {i.bank && <p>{i.bank.name} · IBAN {i.bank.iban}{i.bank.bic && ` · BIC ${i.bank.bic}`}</p>}
      <p>{[i.taxNumber && `St.-Nr. ${i.taxNumber}`, i.vatId && `USt-IdNr. ${i.vatId}`].filter(Boolean).join(' · ')}</p>
    </footer>
  );
}

export function InvoicePrintPage() {
  const { invoiceId } = useParams({ strict: false }) as { invoiceId: string };
  const data = useQuery(q.invoice(invoiceId));
  const d = data.data;
  const back = (
    <Link to="/abrechnung/rechnungen/$invoiceId" params={{ invoiceId }} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeftIcon className="size-4" /> zur Rechnung
    </Link>
  );
  if (data.error) return <div className="p-6"><FormError error={data.error} /></div>;
  if (!d) return null;
  if (!d.number) return <Sheet back={back}><p>Die Druckansicht gibt es erst nach der Freigabe (Nummer, GoBD-Sperre).</p></Sheet>;
  return (
    <Sheet back={back}>
      <Letterhead
        d={d}
        title={`${d.kindLabel} Nr. ${d.number}`}
        meta={[
          ['Rechnungsdatum', fmtDate(d.invoiceDate)],
          ['fällig am', fmtDate(d.dueDate)],
          ...(d.serviceFrom && d.serviceUntil
            ? ([['Leistungszeitraum', `${fmtDate(d.serviceFrom)} – ${fmtDate(d.serviceUntil)}`]] as [string, string][])
            : d.serviceUntil
              ? ([['Leistung bis', fmtDate(d.serviceUntil)]] as [string, string][])
              : []),
        ]}
      />
      <p>{d.client?.salutation ?? 'Sehr geehrte Damen und Herren,'}</p>
      {d.intro && <p className="whitespace-pre-line">{d.intro}</p>}
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-neutral-600">
            <th className="py-1">Position</th>
            <th className="py-1 text-right">Leistungsstand</th>
            <th className="py-1 text-right">bisher abgerechnet</th>
            <th className="py-1 text-right">Betrag netto</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.filter((l) => l.kind !== 'gross_adjustment' && l.kind !== 'pass_through').map((l) => (
            <tr key={l.id} className="border-b border-neutral-200">
              <td className="py-1">{l.description}</td>
              <td className="num py-1 text-right">{l.cumulativeCents === null ? '' : fmtEuro(l.cumulativeCents)}</td>
              <td className="num py-1 text-right">{l.previousCents === null ? '' : fmtEuro(l.previousCents)}</td>
              <td className="num py-1 text-right">{fmtEuro(l.netCents)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan={3} className="pt-2 text-right">Summe netto</td><td className="num pt-2 text-right">{fmtEuro(d.netCents)}</td></tr>
          <tr><td colSpan={3} className="text-right">zzgl. Umsatzsteuer {Number(d.vatRatePct).toLocaleString('de-DE')} %</td><td className="num text-right">{fmtEuro((d.vatCents ?? 0) - (d.vatAdjustmentCents ?? 0))}</td></tr>
          {!!d.vatAdjustmentCents && (
            <tr>
              <td colSpan={3} className="text-right">{d.vatAdjustmentCents > 0 ? 'Nachversteuerung' : 'Minderung'} der Vorrechnungen auf {Number(d.vatRatePct).toLocaleString('de-DE')} % (Satzänderung)</td>
              <td className="num text-right">{fmtEuro(d.vatAdjustmentCents)}</td>
            </tr>
          )}
          <tr className="font-semibold"><td colSpan={3} className="border-t pt-1 text-right">Rechnungsbetrag</td><td className="num border-t pt-1 text-right">{fmtEuro(d.grossCents)}</td></tr>
          {!!d.retentionCents && <tr><td colSpan={3} className="text-right">{retentionLabel(d)}</td><td className="num text-right">{d.retentionCents > 0 ? '−' : '+'}{fmtEuro(Math.abs(d.retentionCents))}</td></tr>}
          {d.lines.filter((l) => l.kind === 'gross_adjustment').map((l) => (
            <tr key={l.id}><td colSpan={3} className="text-right">{l.description}</td><td className="num text-right">{fmtEuro(l.netCents)}</td></tr>
          ))}
          {d.lines.filter((l) => l.kind === 'pass_through').map((l) => (
            <tr key={l.id}><td colSpan={3} className="text-right">durchlaufender Posten (ohne USt): {l.description}</td><td className="num text-right">{fmtEuro(l.netCents)}</td></tr>
          ))}
          {(!!d.retentionCents || !!d.grossAdjustmentCents || !!d.passThroughCents) && (
            <tr className="font-semibold"><td colSpan={3} className="border-t pt-1 text-right">Zahlbetrag</td><td className="num border-t pt-1 text-right">{fmtEuro(d.payableCents)}</td></tr>
          )}
          {d.previousOpen.length > 0 && (
            <>
              {d.previousOpen.map((x) => (
                <tr key={x.id}><td colSpan={3} className="text-right">offener Betrag aus Rechnung {x.number} vom {fmtDate(x.invoiceDate)}</td><td className="num text-right">{fmtEuro(x.openCents)}</td></tr>
              ))}
              <tr className="font-semibold"><td colSpan={3} className="border-t pt-1 text-right">Betrag zur Zahlung</td><td className="num border-t pt-1 text-right">{fmtEuro((d.payableCents ?? 0) + d.previousOpen.reduce((a, x) => a + x.openCents, 0))}</td></tr>
            </>
          )}
        </tfoot>
      </table>
      {d.kind === 'cancellation' ? (
        <p>Diese Stornorechnung hebt die genannte Rechnung vollständig auf.</p>
      ) : d.kind === 'partial_cancellation' ? (
        <p>Diese Teilstornorechnung nimmt die genannten Positionen zurück; die übrigen Positionen der Rechnung bleiben gültig.</p>
      ) : (
        <p>Bitte überweisen Sie den {d.previousOpen.length ? 'Betrag zur Zahlung' : d.retentionCents || d.grossAdjustmentCents || d.passThroughCents ? 'Zahlbetrag' : 'Rechnungsbetrag'} bis zum {fmtDate(d.dueDate)} unter Angabe der Rechnungsnummer {d.number}.</p>
      )}
      {d.note && <p className="whitespace-pre-line">{d.note}</p>}
      <p>Mit freundlichen Grüßen<br />{d.issuer.name}</p>
      <Footer d={d} />
    </Sheet>
  );
}

export function DunningPrintPage() {
  const { dunningId } = useParams({ strict: false }) as { dunningId: string };
  const data = useQuery(q.dunning(dunningId));
  const m = data.data;
  const back = (
    <Link to="/abrechnung/mahnwesen" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeftIcon className="size-4" /> Mahnwesen
    </Link>
  );
  if (data.error) return <div className="p-6"><FormError error={data.error} /></div>;
  if (!m) return null;
  const d = m.invoice;
  const all = [m, ...m.others];
  const total = all.reduce((s, x) => s + x.openCents + x.feeCents + x.interestCents + x.flatFeeCents, 0);
  return (
    <Sheet back={back}>
      <Letterhead
        d={d}
        title={m.label}
        meta={[...(m.number ? ([['Mahnnummer', m.number]] as [string, string][]) : []), ['Datum', fmtDate(m.date)], ['Rechnung', [d.number, ...m.others.map((o) => o.invoice.number)].filter(Boolean).join(', ')], ['Rechnungsdatum', fmtDate(d.invoiceDate)], ['fällig seit', fmtDate(d.dueDate)]]}
      />
      <p>{d.client?.salutation ?? 'Sehr geehrte Damen und Herren,'}</p>
      <p>
        {m.level === 1
          ? `sicher ist es Ihrer Aufmerksamkeit entgangen: Unsere Rechnung ${d.number} vom ${fmtDate(d.invoiceDate)} war am ${fmtDate(d.dueDate)} fällig. Wir bitten Sie, den offenen Betrag innerhalb der nächsten Tage zu überweisen.`
          : `trotz unserer Erinnerung ist die Rechnung ${d.number} vom ${fmtDate(d.invoiceDate)} weiterhin offen. Bitte überweisen Sie den folgenden Betrag umgehend.`}
      </p>
      <table className="ml-auto w-full max-w-sm text-sm">
        <tbody>
          <tr><td>offener Rechnungsbetrag{m.others.length ? ` ${d.number}` : ''}</td><td className="num text-right">{fmtEuro(m.openCents)}</td></tr>
          {m.others.map((o) => (
            <tr key={o.id}><td>offener Rechnungsbetrag {o.invoice.number} vom {fmtDate(o.invoice.invoiceDate)} ({o.label})</td><td className="num text-right">{fmtEuro(o.openCents + o.feeCents + o.interestCents + o.flatFeeCents)}</td></tr>
          ))}
          {m.feeCents > 0 && <tr><td>Mahngebühr</td><td className="num text-right">{fmtEuro(m.feeCents)}</td></tr>}
          {m.interestCents > 0 && (
            <tr>
              <td>
                Verzugszinsen (§ 288 BGB, {m.interestBasis?.days} Tage
                {m.interestBasis?.periods.map((p) => `, ${Number(p.ratePct).toLocaleString('de-DE')} %`).join('')})
              </td>
              <td className="num text-right">{fmtEuro(m.interestCents)}</td>
            </tr>
          )}
          {m.flatFeeCents > 0 && <tr><td>Verzugspauschale (§ 288 Abs. 5 BGB)</td><td className="num text-right">{fmtEuro(m.flatFeeCents)}</td></tr>}
          <tr className="font-semibold"><td className="border-t pt-1">zu zahlen</td><td className="num border-t pt-1 text-right">{fmtEuro(total)}</td></tr>
        </tbody>
      </table>
      <p>Sollten Sie die Zahlung inzwischen geleistet haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.</p>
      <p>Mit freundlichen Grüßen<br />{d.issuer.name}</p>
      <Footer d={d} />
    </Sheet>
  );
}
