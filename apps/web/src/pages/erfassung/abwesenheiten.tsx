/**
 * 6.2 Abwesenheiten und Urlaub: Antrag über einen Dialog (ein- oder mehrtägig, halbe Tage), Urlaubskonto,
 * Urlaubsplan als Balkendiagramm über das Jahr (beantragt/genehmigt), Genehmigung und Storno.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Card, CardContent, CardDescription, CardHeader, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { fmtDate, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { ABSENCE_COLORS, ABSENCE_STATUS_LABELS, type AbsenceRow } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';

const num = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 2 });

export function AbsencesPage() {
  const [year, setYear] = useState(Number(today().slice(0, 4)));
  const data = useQuery(q.absences(year));
  const balance = useQuery(q.absenceBalance(null, year));
  const [open, setOpen] = useState(false);
  const own = data.data?.employees.find((e) => e.own);
  const mine = (data.data?.absences ?? []).filter((a) => a.employeeId === own?.id);

  return (
    <PageBody className="max-w-7xl">
      <HeaderActions>
        <div className="flex items-center">
          <Button variant="ghost" size="icon-sm" aria-label="Vorjahr" onClick={() => setYear(year - 1)}><ChevronLeftIcon /></Button>
          <span className="num w-14 text-center text-sm font-medium">{year}</span>
          <Button variant="ghost" size="icon-sm" aria-label="Folgejahr" onClick={() => setYear(year + 1)}><ChevronRightIcon /></Button>
        </div>
        <Button size="sm" onClick={() => setOpen(true)}><PlusIcon /> Abwesenheit</Button>
      </HeaderActions>
      {balance.data && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Kpi label="Urlaubsanspruch" value={num(balance.data.entitlement)} />
          <Kpi label={balance.data.expiredCarry ? 'Übertrag (davon verfallen)' : 'Übertrag Vorjahr'} value={balance.data.expiredCarry ? `${num(balance.data.carriedIn)} (${num(balance.data.expiredCarry)})` : num(balance.data.carriedIn)} />
          <Kpi label="genommen / genehmigt" value={num(balance.data.taken)} />
          <Kpi label="beantragt" value={num(balance.data.requested)} />
          <Kpi label="Rest" value={num(balance.data.remaining)} strong />
        </div>
      )}
      {balance.data && (balance.data.note || balance.data.specialDays > 0) && (
        <p className="text-xs text-muted-foreground">
          {balance.data.note}
          {balance.data.specialDays > 0 && ` Sonderurlaub: ${num(balance.data.specialDays)} Tage (mindert den Anspruch nicht).`}
        </p>
      )}

      <Section title="Urlaubsplan">
        {data.data && <Plan year={year} employees={data.data.employees} absences={data.data.absences} />}
      </Section>

      <Section title="Meine Abwesenheiten">
        {mine.length === 0 ? <EmptyState>Keine Abwesenheiten in {year}.</EmptyState> : <AbsenceTable rows={mine} />}
      </Section>
      {data.data && data.data.employees.length > 1 && (
        <Section title="Abwesenheiten im Team">
          <AbsenceTable rows={data.data.absences.filter((a) => a.employeeId !== own?.id)} employees={data.data.employees} />
        </Section>
      )}
      {open && <RequestDialog employees={data.data?.employees ?? []} onClose={() => setOpen(false)} />}
    </PageBody>
  );
}

function Kpi({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Card>
      <CardHeader className="pb-1"><CardDescription>{label}</CardDescription></CardHeader>
      <CardContent><span className={cn('num text-2xl font-semibold', strong && 'text-primary')}>{value}</span> <span className="text-sm text-muted-foreground">Tage</span></CardContent>
    </Card>
  );
}

function AbsenceTable({ rows, employees }: { rows: AbsenceRow[]; employees?: { id: string; shortcode: string }[] }) {
  const qc = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const run = async (path: string, body: unknown) => {
    setError(null);
    try {
      await api(path, { method: 'POST', body });
      await Promise.all(['absences', 'absence-balance', 'time-month', 'approvals', 'counters'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    } catch (e) {
      setError(e);
    }
  };
  return (
    <>
      <FormError error={error} />
      <Table>
        <thead>
          <tr>
            {employees && <Th>Mitarbeiter</Th>}
            <Th>Art</Th>
            <Th>Zeitraum</Th>
            <Th>Status</Th>
            <Th className="hidden md:table-cell">Bemerkung</Th>
            <Th className="w-44" />
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <Tr key={a.id}>
              {employees && <Td className="num">{employees.find((e) => e.id === a.employeeId)?.shortcode}</Td>}
              <Td><span className="mr-1.5 inline-block size-2.5 rounded-full" style={{ background: ABSENCE_COLORS[a.kind] }} />{a.typeName}</Td>
              <Td className="num whitespace-nowrap">
                {fmtDate(a.dateFrom)}{a.dateTo !== a.dateFrom && ` – ${fmtDate(a.dateTo)}`}
                {(a.halfDayStart || a.halfDayEnd) && <span className="ml-1 text-xs text-muted-foreground">(½)</span>}
              </Td>
              <Td><Badge variant={a.status === 'approved' ? 'default' : a.status === 'requested' ? 'outline' : 'muted'}>{ABSENCE_STATUS_LABELS[a.status]}</Badge></Td>
              <Td className="hidden text-muted-foreground md:table-cell">{[a.comment, a.decisionComment].filter(Boolean).join(' · ') || '—'}</Td>
              <Td className="whitespace-nowrap text-right">
                {a.canDecide && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => void run(`/absences/${a.id}/decide`, { approve: true })}>Genehmigen</Button>{' '}
                    <Button size="sm" variant="ghost" onClick={() => void run(`/absences/${a.id}/decide`, { approve: false })}>Ablehnen</Button>
                  </>
                )}
                {!a.canDecide && a.canCancel && a.status !== 'rejected' && (
                  <Button size="sm" variant="ghost" onClick={() => void run(`/absences/${a.id}/cancel`, {})}>Stornieren</Button>
                )}
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </>
  );
}

/** Urlaubsplan: je Mitarbeiter eine Zeile mit 365 Tagen; genehmigt voll, beantragt schraffiert. */
function Plan({ year, employees, absences }: { year: number; employees: { id: string; shortcode: string; name: string; teamName: string | null }[]; absences: AbsenceRow[] }) {
  const start = Date.UTC(year, 0, 1);
  const days = Math.round((Date.UTC(year + 1, 0, 1) - start) / 86_400_000);
  const pos = (iso: string) => Math.max(0, Math.min(days, Math.round((Date.parse(`${iso}T00:00:00Z`) - start) / 86_400_000)));
  const months = Array.from({ length: 12 }, (_, i) => ({ i, left: (pos(`${year}-${String(i + 1).padStart(2, '0')}-01`) / days) * 100 }));
  const todayPos = today().startsWith(String(year)) ? (pos(today()) / days) * 100 : null;
  if (employees.length === 0) return <EmptyState>Keine Mitarbeiter sichtbar.</EmptyState>;
  return (
    <div className="overflow-x-auto rounded-md border bg-card">
      <div className="min-w-[44rem]">
        <div className="grid grid-cols-[6rem_1fr] border-b text-xs text-muted-foreground">
          <div />
          <div className="relative h-6">
            {months.map((m) => (
              <span key={m.i} className="absolute top-1 border-l pl-1" style={{ left: `${m.left}%` }}>
                {new Date(Date.UTC(year, m.i, 1)).toLocaleDateString('de-DE', { month: 'short', timeZone: 'UTC' })}
              </span>
            ))}
          </div>
        </div>
        {employees.map((e) => (
          <div key={e.id} className="grid grid-cols-[6rem_1fr] items-center border-b last:border-b-0">
            <div className="truncate px-2 py-1.5 text-xs" title={`${e.name}${e.teamName ? ` · ${e.teamName}` : ''}`}><span className="num font-medium">{e.shortcode}</span></div>
            <div className="relative h-7">
              {months.map((m) => <span key={m.i} className="absolute inset-y-0 border-l border-dashed border-border/60" style={{ left: `${m.left}%` }} />)}
              {todayPos !== null && <span className="absolute inset-y-0 w-px bg-primary/60" style={{ left: `${todayPos}%` }} />}
              {absences
                .filter((a) => a.employeeId === e.id && (a.status === 'approved' || a.status === 'requested'))
                .map((a) => {
                  const left = (pos(a.dateFrom) / days) * 100;
                  const width = Math.max(0.35, ((pos(a.dateTo) - pos(a.dateFrom) + 1) / days) * 100);
                  return (
                    <span
                      key={a.id}
                      title={`${a.typeName} ${fmtDate(a.dateFrom)}–${fmtDate(a.dateTo)} (${ABSENCE_STATUS_LABELS[a.status]})`}
                      className="absolute top-1.5 h-4 rounded-sm"
                      style={{
                        left: `${left}%`,
                        width: `${width}%`,
                        background: a.status === 'approved' ? ABSENCE_COLORS[a.kind] : `repeating-linear-gradient(45deg, ${ABSENCE_COLORS[a.kind]}, ${ABSENCE_COLORS[a.kind]} 3px, transparent 3px, transparent 6px)`,
                        opacity: a.status === 'approved' ? 0.85 : 0.9,
                      }}
                    />
                  );
                })}
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-3 border-t px-3 py-2 text-xs text-muted-foreground">
        {Object.entries({ vacation: 'Urlaub', sick: 'Krankheit', training: 'Fortbildung', special_leave: 'Sonderurlaub', overtime_compensation: 'Überstundenausgleich', child_sick: 'Kind krank' }).map(([k, v]) => (
          <span key={k} className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm" style={{ background: ABSENCE_COLORS[k] }} />{v}</span>
        ))}
        <span>· schraffiert = beantragt</span>
      </div>
    </div>
  );
}

function RequestDialog({ employees, onClose }: { employees: { id: string; shortcode: string; name: string; own: boolean }[]; onClose: () => void }) {
  const types = useQuery(q.absenceTypes);
  const ownId = employees.find((e) => e.own)?.id ?? '';
  const [d, setD] = useState({ employeeId: ownId, absenceTypeId: '', dateFrom: today(), dateTo: today(), halfDayStart: false, halfDayEnd: false, comment: '' });
  const save = useApiMutation(
    () => ({ path: '/absences', method: 'POST', body: { ...d, employeeId: d.employeeId && d.employeeId !== ownId ? d.employeeId : undefined, comment: d.comment || undefined } }),
    [['absences'], ['absence-balance'], ['time-month'], ['approvals'], ['counters']],
  );
  const type = types.data?.find((t) => t.id === d.absenceTypeId);
  const single = d.dateFrom === d.dateTo;
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Abwesenheit"
      description="Nur genehmigte Abwesenheiten zählen und werden in der Zeiterfassung gebucht (6.2). Feiertage bucht das Programm selbst."
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      pending={save.isPending}
      error={save.error}
    >
      {employees.length > 1 && (
        <Field label="Mitarbeiter" hint="Für andere erfassen nur Genehmigende; die Abwesenheit gilt dann als genehmigt.">
          {(id) => (
            <Select id={id} value={d.employeeId} onChange={(e) => setD({ ...d, employeeId: e.target.value })}>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.shortcode} – {e.name}{e.own ? ' (ich)' : ''}</option>)}
            </Select>
          )}
        </Field>
      )}
      <Field label="Art">
        {(id) => (
          <Select id={id} required value={d.absenceTypeId} onChange={(e) => setD({ ...d, absenceTypeId: e.target.value })}>
            <option value="">bitte wählen</option>
            {types.data?.map((t) => <option key={t.id} value={t.id}>{t.name}{!t.requiresApproval ? ' (ohne Genehmigung)' : ''}</option>)}
          </Select>
        )}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="von">{(id) => <Input id={id} type="date" required value={d.dateFrom} onChange={(e) => setD({ ...d, dateFrom: e.target.value, dateTo: e.target.value > d.dateTo ? e.target.value : d.dateTo })} />}</Field>
        <Field label="bis">{(id) => <Input id={id} type="date" required min={d.dateFrom} value={d.dateTo} onChange={(e) => setD({ ...d, dateTo: e.target.value })} />}</Field>
      </div>
      <div className="flex flex-wrap gap-4">
        <Checkbox label={single ? 'halber Tag' : 'erster Tag halb'} checked={d.halfDayStart} onChange={(e) => setD({ ...d, halfDayStart: e.target.checked })} />
        {!single && <Checkbox label="letzter Tag halb" checked={d.halfDayEnd} onChange={(e) => setD({ ...d, halfDayEnd: e.target.checked })} />}
      </div>
      <Field label="Bemerkung">{(id) => <Input id={id} value={d.comment} onChange={(e) => setD({ ...d, comment: e.target.value })} />}</Field>
      {type?.kind === 'overtime_compensation' && <p className="text-xs text-muted-foreground">Überstundenausgleich baut Überstunden ab (zählt nicht als Ist).</p>}
      {type?.kind === 'child_sick' && <p className="text-xs text-muted-foreground">„Kind krank“ belastet das Überstundenkonto nicht.</p>}
    </FormDialog>
  );
}
