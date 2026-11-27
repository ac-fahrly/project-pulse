/**
 * 4.2.3 Angebotsübersicht (Spec-Update 25.11.2026, Stufe 3a): Angebotsbelege nach Zeitraum (Angebotsdatum) und Status,
 * mit Summe und CSV-Export; Absprung zum Beleg. Die Wiedervorlagen der Angebotsverfolgung stehen weiter unter „Meldungen“.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { DownloadIcon } from 'lucide-react';
import { useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, Field, FormError, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { api } from '@/lib/api';
import { fmtDate, fmtEuro, today } from '@/lib/format';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';
import { OFFER_BADGE, offerStatusText, type OfferDoc } from './angebot-beleg';

interface Row extends OfferDoc {
  project: { id: string; number: string; name: string };
  calculation: { id: string; name: string; kind: 'main' | 'addendum'; number: string | null };
  teamName: string | null;
  contact: string | null;
  expired: boolean;
  recipientName: string | null;
}

const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export function OfferOverviewPage() {
  const year = today().slice(0, 4);
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const [status, setStatus] = useState('');
  const params = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(status ? { status } : {}) });
  const data = useQuery({ queryKey: ['offer-documents', from, to, status], queryFn: () => api<{ offers: Row[] }>(`/offer-documents?${params.toString()}`) });
  const rows = data.data?.offers ?? [];
  const sum = rows.reduce((s, r) => s + r.netCents, 0);
  const exportCsv = () => {
    const header = ['Nummer', 'Version', 'Datum', 'Bindefrist', 'Projekt', 'Projektname', 'Ansatz', 'Auftraggeber', 'Team', 'Ansprechpartner', 'Status', 'Ergebnis', 'erledigt am', 'Netto'];
    const lines = rows.map((r) => [r.number ?? 'Entwurf', r.version, r.offerDate, r.validUntil, r.project.number, r.project.name, r.calculation.number ?? r.calculation.name, r.recipientName ?? '', r.teamName ?? '', r.contact ?? '', r.statusLabel, r.outcomeLabel ?? '', r.decidedOn ?? '', (r.netCents / 100).toFixed(2).replace('.', ',')]);
    const blob = new Blob(['﻿' + [header, ...lines].map((l) => l.map(csvCell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `angebote-${from || 'alle'}-${to || 'alle'}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <PageBody>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Angebotsdatum von">{(id) => <Input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
        <Field label="bis">{(id) => <Input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
        <Field label="Status">
          {(id) => (
            <Select id={id} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">alle</option>
              <option value="draft">Entwurf</option>
              <option value="sent">versendet</option>
              <option value="done">erledigt</option>
              <option value="closed">abgeschlossen</option>
            </Select>
          )}
        </Field>
        <Button variant="outline" size="sm" className="ml-auto" disabled={!rows.length} onClick={exportCsv}><DownloadIcon /> Export (CSV)</Button>
      </div>
      <FormError error={data.error} />
      {data.data && rows.length === 0 ? (
        <EmptyState>Keine Angebote im Zeitraum. Angebote entstehen im Projekt unter „Honorarberechnung“ je Ansatz.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <thead>
              <tr>
                <Th>Nummer</Th>
                <Th>Datum</Th>
                <Th>Projekt</Th>
                <Th className="hidden lg:table-cell">Auftraggeber</Th>
                <Th>Status</Th>
                <Th className="hidden md:table-cell">gültig bis</Th>
                <Th num>Netto</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <Tr key={r.id}>
                  <Td className="num whitespace-nowrap">
                    <Link to="/projekte/$projectId/angebote/$offerId" params={{ projectId: r.project.id, offerId: r.id }} className="text-primary hover:underline">
                      {r.number ?? 'Entwurf'}
                    </Link>
                    {r.version > 1 && <span className="ml-1 text-xs text-muted-foreground">V{r.version}</span>}
                  </Td>
                  <Td className="num">{fmtDate(r.offerDate)}</Td>
                  <Td>
                    <span className="num mr-1.5 text-muted-foreground">{r.project.number}</span>
                    {r.project.name}
                    <span className="block text-xs text-muted-foreground">{r.calculation.kind === 'addendum' ? `Nachtrag ${r.calculation.number}` : r.calculation.name}{r.teamName && ` · ${r.teamName}`}</span>
                  </Td>
                  <Td className="hidden lg:table-cell">{r.recipientName ?? '—'}</Td>
                  <Td><Badge variant="outline" className={cn(OFFER_BADGE[r.status], r.expired && 'border-amber-500 text-amber-700 dark:text-amber-400')}>{offerStatusText(r)}</Badge></Td>
                  <Td className="num hidden md:table-cell">{fmtDate(r.validUntil)}</Td>
                  <Td num>{fmtEuro(r.netCents)}</Td>
                </Tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-muted/40 font-semibold">
                <Td colSpan={6}>Summe ({rows.length} Angebote; Entwürfe ohne festgehaltenen Betrag zählen mit 0)</Td>
                <Td num>{fmtEuro(sum)}</Td>
              </tr>
            </tfoot>
          </Table>
        </div>
      )}
    </PageBody>
  );
}
