/**
 * 5.6 Forecast: monatlicher Rechnungsplan je Projekt, vom Projektleiter zum Quartalsende für das Folgequartal erstellt
 * und monatlich aktualisierbar; jede Fassung bleibt mit Datum gespeichert. „Forecast fehlt“ (9.3, 10.2).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { HistoryIcon } from 'lucide-react';
import { useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, FormError, Table, Td, Th, Tr } from '@/components/ui/form';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/overlays';
import { api } from '@/lib/api';
import { centsToInput, fmtDate, fmtEuro, parseEuro } from '@/lib/format';
import { q } from '@/lib/queries';
import type { ForecastList } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';
import { monthLabel } from '@/pages/ziele/ziele-ui';

export function ForecastPage() {
  const data = useQuery(q.forecast);
  const [history, setHistory] = useState<{ id: string; label: string } | null>(null);
  const d = data.data;
  return (
    <PageBody className="max-w-7xl">
      <FormError error={data.error} />
      {d && (
        <>
          <p className="text-sm text-muted-foreground">
            Rechnungsplan (netto) je Monat vom laufenden Monat bis zum Ende des Folgequartals ({monthLabel(d.nextQuarter[0]!)}–{monthLabel(d.nextQuarter[2]!)} {d.nextQuarter[0]!.slice(0, 4)}).
            Speichern legt eine neue Fassung mit heutigem Datum an; frühere Fassungen bleiben erhalten (Forecastabweichung misst gegen die Fassung zum Quartalsbeginn, 8.5).
          </p>
          {d.rows.length === 0 ? (
            <EmptyState>Keine beauftragten Projekte für einen Forecast.</EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Projekt</Th>
                  <Th num className="hidden lg:table-cell" title="vereinbartes − abgerechnetes Honorar">Auftragsreserve</Th>
                  {d.horizon.map((m) => (
                    <Th key={m} num className={cn(d.nextQuarter.includes(m) && 'bg-primary/5')}>{monthLabel(m)} {m.slice(2, 4)}</Th>
                  ))}
                  <Th num>Summe</Th>
                  <Th className="w-40">Fassung</Th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => (
                  <ForecastRow key={`${r.projectId}-${r.latest?.createdOn ?? ''}-${r.versions}`} r={r} horizon={d.horizon} nextQuarter={d.nextQuarter} onHistory={() => setHistory({ id: r.projectId, label: `${r.number} ${r.name}` })} />
                ))}
              </tbody>
            </Table>
          )}
          <p className="text-xs text-muted-foreground">
            Der Forecast ist die einzige Quelle geplanter Erlöse: Zielkontrolle (Hochrechnung) und später Liquiditätsplan rechnen damit. Geplante Zahlungseingänge ergeben sich aus dem
            Zahlungsziel des Auftraggebers. „Forecast fehlt“ meldet das Programm 10 Tage vor Quartalsende, wenn für das Folgequartal nichts geplant ist.
          </p>
        </>
      )}
      <Dialog open={!!history} onOpenChange={(o) => !o && setHistory(null)}>
        <DialogContent className="max-w-3xl">
          <DialogTitle>Forecast-Fassungen</DialogTitle>
          <DialogDescription>{history?.label}</DialogDescription>
          {history && <Versions projectId={history.id} />}
        </DialogContent>
      </Dialog>
    </PageBody>
  );
}

function ForecastRow({ r, horizon, nextQuarter, onHistory }: { r: ForecastList['rows'][number]; horizon: string[]; nextQuarter: string[]; onHistory: () => void }) {
  const qc = useQueryClient();
  const initial = Object.fromEntries(horizon.map((m) => [m, r.latest?.lines[m] !== undefined ? centsToInput(r.latest.lines[m]) : '']));
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = horizon.some((m) => values[m] !== initial[m]);
  const sum = horizon.reduce((s, m) => s + (parseEuro(values[m] ?? '') ?? 0), 0);
  const save = async () => {
    setError(null);
    const lines: { month: string; amountCents: number }[] = [];
    for (const m of horizon) {
      const t = (values[m] ?? '').trim();
      if (t === '') continue;
      const c = parseEuro(t);
      if (c === null) return setError(`Ungültiger Betrag im ${monthLabel(m)}`);
      lines.push({ month: m, amountCents: c });
    }
    setSaving(true);
    try {
      await api(`/projects/${r.projectId}/forecast`, { method: 'PUT', body: { lines } });
      await Promise.all(['forecast', 'target-control', 'controlling', 'dashboard', 'targets'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Tr>
      <Td className="min-w-52">
        <Link to="/projekte/$projectId" params={{ projectId: r.projectId }} search={{ tab: 'controlling' }} className="hover:underline">
          <span className="num mr-1.5 text-muted-foreground">{r.number}</span>
          {r.name}
        </Link>
        <p className="text-xs text-muted-foreground">
          {r.teamName}
          {r.missing && <Badge variant="outline" className="ml-2 border-amber-500/60 text-amber-700 dark:text-amber-400">Forecast fehlt</Badge>}
          {!r.missing && !r.hasNextQuarter && <span className="ml-2">Folgequartal noch offen</span>}
        </p>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </Td>
      <Td num className="hidden lg:table-cell">{fmtEuro(r.orderReserveCents)}</Td>
      {horizon.map((m) => (
        <Td key={m} num className={cn('px-1.5', nextQuarter.includes(m) && 'bg-primary/5')}>
          {r.canEdit ? (
            <Input
              className="num h-8 w-24 px-2 text-right"
              inputMode="decimal"
              placeholder="—"
              aria-label={`${r.number} ${monthLabel(m)}`}
              value={values[m] ?? ''}
              onChange={(e) => setValues({ ...values, [m]: e.target.value })}
            />
          ) : (
            fmtEuro(r.latest?.lines[m] ?? null)
          )}
        </Td>
      ))}
      <Td num className="font-medium">{fmtEuro(sum)}</Td>
      <Td className="whitespace-nowrap text-xs">
        {r.canEdit && (
          <Button size="sm" className="mr-1 h-7" disabled={!dirty || saving} onClick={() => void save()}>Speichern</Button>
        )}
        <Button size="icon-sm" variant="ghost" aria-label="Fassungen" title="Fassungen" disabled={r.versions === 0} onClick={onHistory}><HistoryIcon /></Button>
        <span className="text-muted-foreground">{r.latest ? fmtDate(r.latest.createdOn) : 'keine'}</span>
      </Td>
    </Tr>
  );
}

function Versions({ projectId }: { projectId: string }) {
  const data = useQuery(q.projectForecast(projectId));
  const versions = data.data?.versions ?? [];
  const months = [...new Set(versions.flatMap((v) => Object.keys(v.lines)))].sort();
  return versions.length === 0 ? (
    <EmptyState>Noch keine Fassung.</EmptyState>
  ) : (
    <Table>
      <thead>
        <tr>
          <Th>Fassung vom</Th>
          {months.map((m) => <Th key={m} num>{monthLabel(m)} {m.slice(2, 4)}</Th>)}
        </tr>
      </thead>
      <tbody>
        {versions.map((v) => (
          <Tr key={v.id}>
            <Td className="num">{fmtDate(v.createdOn)}{v.note && <span className="block text-xs text-muted-foreground">{v.note}</span>}</Td>
            {months.map((m) => <Td key={m} num>{v.lines[m] === undefined ? '' : fmtEuro(v.lines[m])}</Td>)}
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}
