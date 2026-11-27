/**
 * 10.1 Monatsabschluss (Phase 8 / Punkt 7a): Überstunden je Mitarbeiter festschreiben – einzeln oder als Sammelabschluss –,
 * fehlende Stundenzettel-Freigaben je Team, erneuter Abschluss nach Korrekturen, Überstundenkonto mit manuellen Buchungen.
 * 10.2 Quartalszyklus: Schnellcheck (Projekte ohne Forecast fürs nächste Quartal, abgelaufene Planbuchungen).
 */
import { OVERTIME_ADJUSTMENT_KINDS, OVERTIME_ADJUSTMENT_LABELS, type CloseState, type OvertimeAdjustmentKind } from '@pulse/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CheckCheckIcon, LockIcon, Trash2Icon, WalletIcon } from 'lucide-react';
import { Fragment, useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Card, CardContent, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, Field, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { fmtDate, fmtEuro, fmtHours, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { MONTH_STATUS_LABELS, type MonthStatus } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';

interface Figures {
  sollMinutes: number;
  istMinutes: number;
  rawMinutes: number;
  inclusiveMinutes: number;
  creditedMinutes: number;
}
interface Row {
  employeeId: string;
  name: string;
  shortcode: string;
  teamName: string;
  timesheetStatus: MonthStatus;
  current: Figures | null;
  closed: { sollMinutes: number; istMinutes: number; creditedMinutes: number; closedAt: string } | null;
  state: CloseState;
  stateLabel: string;
  canClose: boolean;
}
interface Status {
  month: string;
  monthEnded: boolean;
  payrollCheck: string;
  teams: { name: string; employees: number; missingApprovals: number; closed: number }[];
  rows: Row[];
}

const STATE_VARIANT: Record<CloseState, 'default' | 'muted' | 'outline'> = {
  not_employed: 'muted',
  freelancer: 'muted',
  month_open: 'outline',
  timesheet_missing: 'outline',
  ready: 'default',
  closed: 'muted',
  closed_changed: 'default',
};
const signed = (m: number) => `${m > 0 ? '+' : ''}${fmtHours(m)} h`;
const prevMonth = () => {
  const d = new Date(`${today().slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
};

export function MonthClosingPage() {
  const qc = useQueryClient();
  const [month, setMonth] = useState(prevMonth());
  const [account, setAccount] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<{ closed: number; skipped: { name: string; reason: string }[] } | null>(null);
  const key = ['closing-month', month];
  const data = useQuery({ queryKey: key, queryFn: () => api<Status>(`/closing/month?month=${month}-01`) });
  const close = async (employeeIds?: string[]) => {
    setError(null);
    try {
      const r = await api<{ closed: number; skipped: { name: string; reason: string }[] }>('/closing/month', { method: 'POST', body: { month: `${month}-01`, ...(employeeIds ? { employeeIds } : {}) } });
      if (!employeeIds) setResult(r);
      await qc.invalidateQueries({ queryKey: ['closing-month'] });
    } catch (e) {
      setError(e);
    }
  };
  const d = data.data;
  const closable = d?.rows.filter((r) => r.canClose) ?? [];
  const teams = d ? [...new Set(d.rows.map((r) => r.teamName))].sort((a, b) => a.localeCompare(b, 'de')) : [];
  return (
    <PageBody className="max-w-7xl">
      <HeaderActions>
        <Button size="sm" disabled={closable.length === 0} onClick={() => void close()}>
          <CheckCheckIcon /> Sammelabschluss ({closable.length})
        </Button>
      </HeaderActions>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Monat">{(id) => <Input id={id} type="month" value={month} max={today().slice(0, 7)} onChange={(e) => { setMonth(e.target.value); setResult(null); }} />}</Field>
        {d && <p className="pb-2 text-xs text-muted-foreground">{d.payrollCheck}</p>}
      </div>
      <FormError error={error ?? data.error} />
      {result && (
        <p className="rounded-md border bg-muted/30 p-3 text-sm">
          {result.closed} Mitarbeiter abgeschlossen.
          {result.skipped.length > 0 && ` Nicht abgeschlossen: ${result.skipped.map((s) => `${s.name} (${s.reason})`).join(', ')}.`}
        </p>
      )}
      {d && !d.monthEnded && <p className="text-sm text-muted-foreground">Der Monat läuft noch; abgeschlossen wird nach Monatsende.</p>}
      {d && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {d.teams.map((t) => (
            <Card key={t.name}>
              <CardContent className="space-y-1 p-4 text-sm">
                <p className="font-medium">{t.name}</p>
                <p className="text-muted-foreground">
                  <span className="num">{t.closed}</span> von <span className="num">{t.employees}</span> abgeschlossen
                </p>
                <p className={cn(t.missingApprovals ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground')}>
                  {t.missingApprovals ? `${t.missingApprovals} Stundenzettel nicht freigegeben` : 'alle Stundenzettel freigegeben'}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      {d && d.rows.length === 0 && <EmptyState>Keine Mitarbeiter in diesem Monat.</EmptyState>}
      {d && d.rows.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Mitarbeiter</Th>
              <Th className="hidden md:table-cell">Stundenzettel</Th>
              <Th num>Soll</Th>
              <Th num>Ist</Th>
              <Th num title="nach Inklusivstunden und Deckelung">Überstunden</Th>
              <Th num>festgeschrieben</Th>
              <Th>Stand</Th>
              <Th className="w-40" />
            </tr>
          </thead>
          <tbody>
            {teams.map((t) => (
              <Fragment key={t}>
                <tr>
                  <td colSpan={8} className="bg-muted/40 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t}</td>
                </tr>
                {d.rows
                  .filter((r) => r.teamName === t)
                  .map((r) => (
                    <Tr key={r.employeeId}>
                      <Td>
                        {r.name} <span className="text-xs text-muted-foreground">{r.shortcode}</span>
                      </Td>
                      <Td className="hidden md:table-cell">{MONTH_STATUS_LABELS[r.timesheetStatus]}</Td>
                      <Td num>{r.current ? `${fmtHours(r.current.sollMinutes)} h` : '—'}</Td>
                      <Td num>{r.current ? `${fmtHours(r.current.istMinutes)} h` : '—'}</Td>
                      <Td num>{r.current ? signed(r.current.creditedMinutes) : '—'}</Td>
                      <Td num>
                        {r.closed ? (
                          <span title={`abgeschlossen am ${fmtDate(r.closed.closedAt.slice(0, 10))}`}>
                            <LockIcon className="mr-1 inline size-3 text-muted-foreground" />
                            {signed(r.closed.creditedMinutes)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </Td>
                      <Td>
                        <Badge variant={STATE_VARIANT[r.state]}>{r.stateLabel}</Badge>
                      </Td>
                      <Td className="whitespace-nowrap text-right">
                        {r.state !== 'freelancer' && (
                          <Button size="sm" variant="ghost" onClick={() => setAccount(r.employeeId)} title="Überstundenkonto">
                            <WalletIcon /> Konto
                          </Button>
                        )}
                        {r.canClose && (
                          <Button size="sm" variant={r.state === 'closed_changed' ? 'default' : 'outline'} onClick={() => void close([r.employeeId])}>
                            {r.state === 'closed_changed' ? 'erneut abschließen' : 'abschließen'}
                          </Button>
                        )}
                      </Td>
                    </Tr>
                  ))}
              </Fragment>
            ))}
          </tbody>
        </Table>
      )}
      <p className="text-xs text-muted-foreground">
        Abschließen schreibt Soll, Ist und Überstunden des Monats fest; Voraussetzung ist der freigegebene Stundenzettel. Werden Zeiten danach korrigiert, gilt der neue Wert erst nach einem
        erneuten Abschluss.
      </p>
      {account && <OvertimeAccountDialog employeeId={account} onClose={() => setAccount(null)} />}
    </PageBody>
  );
}

interface Account {
  employee: { id: string; name: string; shortcode: string };
  balanceMinutes: number;
  lastClosedMonth: string | null;
  entries: { date: string; kind: 'month' | OvertimeAdjustmentKind; minutes: number; text: string; balance: number }[];
  adjustments: { id: string; date: string; kind: OvertimeAdjustmentKind; minutes: number; reason: string }[];
  canEdit: boolean;
}

export function OvertimeAccountDialog({ employeeId, onClose }: { employeeId: string; onClose: () => void }) {
  const key = ['overtime-account', employeeId];
  const data = useQuery({ queryKey: key, queryFn: () => api<Account>(`/closing/overtime/${employeeId}`) });
  const [form, setForm] = useState({ date: today(), kind: 'correction' as OvertimeAdjustmentKind, hours: '', reason: '' });
  const add = useApiMutation(
    () => {
      const h = Number(form.hours.replace(',', '.'));
      return { path: `/closing/overtime/${employeeId}/adjustments`, method: 'POST', body: { date: form.date, kind: form.kind, minutes: Number.isFinite(h) ? Math.round(h * 60) : 0, reason: form.reason } };
    },
    [key],
  );
  const del = useApiMutation((id: string) => ({ path: `/closing/overtime/${employeeId}/adjustments/${id}`, method: 'DELETE' }), [key]);
  const a = data.data;
  return (
    <FormDialog
      open
      wide
      onOpenChange={(o) => !o && onClose()}
      title={a ? `Überstundenkonto ${a.employee.name}` : 'Überstundenkonto'}
      description={a ? `Saldo ${signed(a.balanceMinutes)}${a.lastClosedMonth ? ` · zuletzt abgeschlossen ${a.lastClosedMonth.slice(5, 7)}/${a.lastClosedMonth.slice(0, 4)}` : ' · noch kein Monat abgeschlossen'}` : undefined}
      submitLabel={a?.canEdit ? 'Buchen' : 'Schließen'}
      onSubmit={() => (a?.canEdit ? add.mutate(undefined, { onSuccess: () => setForm({ ...form, hours: '', reason: '' }) }) : onClose())}
      pending={add.isPending}
      error={add.error ?? del.error ?? data.error}
    >
      {a && (
        <>
          {a.entries.length === 0 ? (
            <EmptyState>Noch keine Buchungen.</EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Datum</Th>
                  <Th>Buchung</Th>
                  <Th num>Stunden</Th>
                  <Th num>Saldo</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {a.entries.map((e, i) => {
                  const adj = e.kind !== 'month' ? a.adjustments.find((x) => x.date.slice(0, 10) === e.date && x.kind === e.kind && x.minutes === e.minutes) : null;
                  return (
                    <Tr key={i}>
                      <Td className="num">{fmtDate(e.date)}</Td>
                      <Td>{e.text}</Td>
                      <Td num>{signed(e.minutes)}</Td>
                      <Td num className="font-medium">{signed(e.balance)}</Td>
                      <Td className="text-right">
                        {a.canEdit && adj && (
                          <Button size="icon-sm" variant="ghost" aria-label="Buchung löschen" onClick={() => del.mutate(adj.id)}>
                            <Trash2Icon />
                          </Button>
                        )}
                      </Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          )}
          {a.canEdit && (
            <div className="grid gap-3 border-t pt-3 sm:grid-cols-4">
              <Field label="Datum">{(id) => <Input id={id} type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />}</Field>
              <Field label="Art">
                {(id) => (
                  <Select id={id} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as OvertimeAdjustmentKind })}>
                    {OVERTIME_ADJUSTMENT_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {OVERTIME_ADJUSTMENT_LABELS[k]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Stunden" hint={form.kind === 'payout' ? 'wird abgezogen' : '± möglich'}>
                {(id) => <Input id={id} className="num" inputMode="decimal" required value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} />}
              </Field>
              <Field label="Grund">{(id) => <Input id={id} required maxLength={500} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />}</Field>
            </div>
          )}
        </>
      )}
    </FormDialog>
  );
}

/* 10.2 Quartalszyklus ------------------------------------------------------------------------------------------ */

interface QuarterCheck {
  today: string;
  nextQuarter: string[];
  withoutForecast: { id: string; number: string; name: string; teamName: string | null }[];
  expiredPlanned: { id: string; text: string; documentDate: string; periodTo: string | null; recurrenceUntil: string | null; mode: string; amountCents: number }[];
}

export function QuarterCyclePage() {
  const data = useQuery({ queryKey: ['closing-quarter'], queryFn: () => api<QuarterCheck>('/closing/quarter-check') });
  const d = data.data;
  const q = d ? `Q${Math.floor(Number(d.nextQuarter[0]!.slice(5, 7)) / 3) + 1}/${d.nextQuarter[0]!.slice(0, 4)}` : '';
  return (
    <PageBody className="max-w-6xl">
      <p className="text-sm text-muted-foreground">
        Zum Quartalsende erstellt der Projektleiter den Forecast für das folgende Quartal (5.6); die Forecastabweichung misst gegen die Fassung zum Quartalsbeginn (8.5, Zielkontrolle).
      </p>
      <FormError error={data.error} />
      {d && (
        <>
          <Section
            title={`Projekte ohne Forecast für ${q}`}
            actions={
              <Button size="sm" variant="outline" asChild>
                <Link to="/projekte/forecast">Forecast öffnen</Link>
              </Button>
            }
          >
            {d.withoutForecast.length === 0 ? (
              <EmptyState>Alle laufenden Projekte haben einen Forecast für das nächste Quartal.</EmptyState>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Projekt</Th>
                    <Th>Team</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.withoutForecast.map((p) => (
                    <Tr key={p.id}>
                      <Td>
                        <Link to="/projekte/$projectId" params={{ projectId: p.id }} className="hover:underline">
                          <span className="num mr-2 text-muted-foreground">{p.number}</span>
                          {p.name}
                        </Link>
                      </Td>
                      <Td>{p.teamName ?? '—'}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Section>
          <Section
            title="Abgelaufene Planbuchungen"
            actions={
              <Button size="sm" variant="outline" asChild>
                <Link to="/erfassung/kosten">Kostenbuchung öffnen</Link>
              </Button>
            }
          >
            {d.expiredPlanned.length === 0 ? (
              <EmptyState>Keine abgelaufenen Planeinträge.</EmptyState>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Buchung</Th>
                    <Th>Zeitraum</Th>
                    <Th num>Betrag</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.expiredPlanned.map((b) => (
                    <Tr key={b.id}>
                      <Td>{b.text}</Td>
                      <Td>
                        {b.mode === 'spread' && b.periodTo ? `bis ${fmtDate(b.periodTo)}` : b.mode === 'recurring' && b.recurrenceUntil ? `wiederkehrend bis ${fmtDate(b.recurrenceUntil)}` : fmtDate(b.documentDate)}
                      </Td>
                      <Td num>
                        <span className="num">{fmtEuro(b.amountCents)}</span>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
            <p className="text-xs text-muted-foreground">Planwerte, deren Zeitraum vorbei ist, durch die tatsächlichen Kosten ersetzen oder löschen (Liquiditätsplan 9.4).</p>
          </Section>
        </>
      )}
    </PageBody>
  );
}
