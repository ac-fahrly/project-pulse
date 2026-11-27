/** 6.1 Auswertung „Arbeitszeitverstöße“ je Mitarbeiter, Team und Monat; Export als prüffähige Dokumentation. */
import { useQuery } from '@tanstack/react-query';
import { ChevronLeftIcon, ChevronRightIcon, DownloadIcon } from 'lucide-react';
import { useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, FormError, Table, Td, Th, Tr } from '@/components/ui/form';
import { fmtDate, today } from '@/lib/format';
import { q } from '@/lib/queries';
import { PageBody } from '@/pages/page-body';

const shift = (m: string, d: number) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + d, 1)).toISOString().slice(0, 7);
const SEV = { notice: 'Hinweis', warning: 'Warnung', violation: 'Verstoß' } as Record<string, string>;

export function WorkTimeReportPage() {
  const [month, setMonth] = useState(today().slice(0, 7));
  const data = useQuery(q.violations(month));
  const rows = data.data ?? [];
  const byEmployee = [...new Set(rows.map((r) => r.employee))];
  return (
    <PageBody>
      <HeaderActions>
        <div className="flex items-center">
          <Button variant="ghost" size="icon-sm" aria-label="Vormonat" onClick={() => setMonth(shift(month, -1))}><ChevronLeftIcon /></Button>
          <span className="num w-20 text-center text-sm font-medium">{month.slice(5)}/{month.slice(0, 4)}</span>
          <Button variant="ghost" size="icon-sm" aria-label="Folgemonat" onClick={() => setMonth(shift(month, 1))}><ChevronRightIcon /></Button>
        </div>
        <Button size="sm" variant="outline" asChild><a href={`/api/v1/time/violations?month=${month}&format=csv`}><DownloadIcon /> Export</a></Button>
      </HeaderActions>
      <p className="text-sm text-muted-foreground">
        Höchstarbeitszeit (Warnung über 8 h, Verstoß über 10 h), Durchschnitt 8 h je Werktag in 24 Wochen, 11 h Ruhezeit, Pausen,
        Arbeit an Sonn- und Feiertagen. Grenzwerte und Stufen stehen in der Einrichtung.
      </p>
      <FormError error={data.error} />
      {rows.length === 0 ? (
        <EmptyState>Keine Befunde in diesem Monat.</EmptyState>
      ) : (
        <>
          <p className="text-sm"><span className="num font-semibold">{rows.filter((r) => r.severity === 'violation').length}</span> Verstöße bei <span className="num">{byEmployee.length}</span> Mitarbeitern</p>
          <Table>
            <thead><tr><Th>Mitarbeiter</Th><Th className="hidden md:table-cell">Team</Th><Th>Datum</Th><Th>Prüfung</Th><Th>Stufe</Th><Th className="hidden lg:table-cell">Beschreibung</Th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <Tr key={i}>
                  <Td>{r.employee}</Td>
                  <Td className="hidden text-muted-foreground md:table-cell">{r.team ?? '—'}</Td>
                  <Td className="num">{fmtDate(r.date)}</Td>
                  <Td>{r.ruleLabel}</Td>
                  <Td><Badge variant={r.severity === 'violation' ? 'default' : 'muted'} className={r.severity === 'violation' ? 'bg-destructive/15 text-destructive' : undefined}>{SEV[r.severity]}</Badge></Td>
                  <Td className="hidden text-muted-foreground lg:table-cell">{r.message}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </>
      )}
    </PageBody>
  );
}
