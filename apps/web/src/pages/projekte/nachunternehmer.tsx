/**
 * 5.4 Nachunternehmer-Auftragsübersicht über alle Projekte: Auftragssummen und Eingangsrechnungen
 * (freigegeben, in Prüfung, Rest), Filter nach Status.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { EmptyState, FormError, Table, Td, Th, Tr } from '@/components/ui/form';
import { fmtDate, fmtEuro } from '@/lib/format';
import { sq, type SubcontractStatus } from '@/lib/subcontracts';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';
import { SubcontractStatusBadge } from './projekt-nachunternehmer';

type Filter = 'active' | SubcontractStatus | 'all';

export function SubcontractOverviewPage() {
  const data = useQuery(sq.overview);
  const [filter, setFilter] = useState<Filter>('active');
  const rows = useMemo(
    () => (data.data ?? []).filter((o) => (filter === 'all' ? true : filter === 'active' ? o.status === 'offer' || o.status === 'ordered' : o.status === filter)),
    [data.data, filter],
  );
  const sum = (k: 'orderedCents' | 'approvedCents' | 'pendingCents' | 'restCents') => rows.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.totals[k], 0);
  return (
    <PageBody className="max-w-7xl">
      <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Auswahl">
        {(
          [
            ['active', 'Laufend'],
            ['offer', 'Angebote'],
            ['ordered', 'beauftragt'],
            ['completed', 'abgeschlossen'],
            ['all', 'Alle'],
          ] as const
        ).map(([k, label]) => (
          <Button key={k} size="sm" variant={filter === k ? 'secondary' : 'ghost'} className="h-7" aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</Button>
        ))}
      </div>
      <FormError error={data.error} />
      {rows.length === 0 ? (
        <EmptyState>Keine Nachunternehmer-Aufträge in dieser Auswahl.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Projekt</Th>
              <Th>Nachunternehmer</Th>
              <Th>Leistung</Th>
              <Th>Status</Th>
              <Th num>Auftrag</Th>
              <Th num>freigegeben</Th>
              <Th num className="hidden 2xl:table-cell">in Prüfung</Th>
              <Th num>Rest</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <Tr key={o.id}>
                <Td className="max-w-48 truncate" title={`${o.project.number} ${o.project.name}`}>
                  <Link to="/projekte/$projectId" params={{ projectId: o.project.id }} search={{ tab: 'nachunternehmer' }} className="hover:underline">
                    <span className="num mr-1 text-muted-foreground">{o.project.number}</span>
                    {o.project.name}
                  </Link>
                </Td>
                <Td className="max-w-40 truncate" title={o.addressName}>{o.addressName}</Td>
                <Td className="max-w-48 truncate" title={o.title}>{o.title}{o.number && <span className="num ml-1 text-xs text-muted-foreground">{o.number}</span>}</Td>
                <Td className="whitespace-nowrap">
                  <SubcontractStatusBadge status={o.status} label={o.statusLabel} />
                  <span className="num ml-2 hidden text-xs text-muted-foreground 2xl:inline">{fmtDate(o.history.at(-1)?.date)}</span>
                </Td>
                <Td num>{fmtEuro(o.totals.orderedCents)}</Td>
                <Td num>{fmtEuro(o.totals.approvedCents)}</Td>
                <Td num className="hidden 2xl:table-cell">{o.totals.pendingCents ? fmtEuro(o.totals.pendingCents) : '—'}</Td>
                <Td num className={cn(o.totals.restCents < 0 && 'font-medium text-red-700 dark:text-red-400')}>{fmtEuro(o.totals.restCents)}</Td>
              </Tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-muted/40 font-semibold">
              <Td colSpan={4}>Summe (ohne stornierte)</Td>
              <Td num>{fmtEuro(sum('orderedCents'))}</Td>
              <Td num>{fmtEuro(sum('approvedCents'))}</Td>
              <Td num className="hidden 2xl:table-cell">{fmtEuro(sum('pendingCents'))}</Td>
              <Td num>{fmtEuro(sum('restCents'))}</Td>
            </tr>
          </tfoot>
        </Table>
      )}
      <p className="text-xs text-muted-foreground">
        Auftrag = Summe der Positionen; freigegeben = zur Zahlung freigegebene Eingangsrechnungen; in Prüfung = eingegangen oder geprüft; Rest = Auftrag − freigegeben − in Prüfung (rot: überschritten).
      </p>
    </PageBody>
  );
}
