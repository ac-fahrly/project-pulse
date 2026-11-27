/**
 * 6.1 Zeiterfassung: Monatsübersicht Soll gegen Ist, Tageserfassung mit Projekt, Phase, Tätigkeit,
 * Beginn/Ende/Pause oder Dauer, Zusatzleistung, Bemerkung; Stechuhr; Vortag übernehmen; Prüfungen;
 * Monatsfreigabe. Teamleiter/GF wählen Mitarbeiter, korrigieren, buchen um und tragen Monatssummen nach.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { AlertTriangleIcon, ChevronLeftIcon, ChevronRightIcon, CopyIcon, DownloadIcon, PencilIcon, PlayIcon, PlusIcon, SquareIcon, Trash2Icon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Card, CardContent, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Select, Table, Td, Textarea, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api, ApiError } from '@/lib/api';
import { fmtDate, fmtHours, parseHours, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { MONTH_STATUS_LABELS, type BookableProject, type FindingRow, type TimeEntryRow, type TimeMonth } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';

const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const shiftMonth = (m: string, delta: number) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
};
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const signed = (min: number) => `${min > 0 ? '+' : min < 0 ? '−' : ''}${fmtHours(Math.abs(min))}`;

export function TimeTrackingPage() {
  const employees = useQuery(q.timeEmployees);
  const search = useSearch({ strict: false }) as { employeeId?: string; month?: string };
  const [employeeId, setEmployeeId] = useState<string | null>(search.employeeId ?? null);
  const [month, setMonth] = useState(search.month && /^\d{4}-\d{2}$/.test(search.month) ? search.month : today().slice(0, 7));
  const [day, setDay] = useState(today());
  const data = useQuery(q.timeMonth(employeeId, month));
  const m = data.data;
  useEffect(() => {
    if (!day.startsWith(month)) setDay(month === today().slice(0, 7) ? today() : `${month}-01`);
  }, [month, day]);

  return (
    <PageBody className="max-w-7xl">
      <HeaderActions>
        {(employees.data?.length ?? 0) > 1 && (
          <Select className="h-8 w-auto text-sm" value={employeeId ?? ''} onChange={(e) => setEmployeeId(e.target.value || null)} aria-label="Mitarbeiter">
            {!employees.data?.some((e) => e.own) && <option value="">Mitarbeiter wählen …</option>}
            {employees.data?.map((e) => <option key={e.id} value={e.own ? '' : e.id}>{e.shortcode} – {e.name}{e.own ? ' (ich)' : ''}</option>)}
          </Select>
        )}
        <div className="flex items-center">
          <Button variant="ghost" size="icon-sm" aria-label="Vormonat" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeftIcon /></Button>
          <span className="w-32 text-center text-sm font-medium">{monthLabel(month)}</span>
          <Button variant="ghost" size="icon-sm" aria-label="Folgemonat" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRightIcon /></Button>
        </div>
      </HeaderActions>
      {data.error ? (
        <p className="text-sm text-destructive">{(data.error as Error).message}</p>
      ) : !m ? null : (
        <>
          <MonthHeader m={m} employeeId={employeeId} />
          {m.access.own && month === today().slice(0, 7) && <Clock />}
          <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
            <MonthList m={m} day={day} onDay={setDay} />
            <DayPanel m={m} day={day} employeeId={employeeId} />
          </div>
          <Findings findings={m.findings} gaps={m.gaps} onDay={setDay} />
        </>
      )}
    </PageBody>
  );
}

function useInvalidateTime() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: ['time-month'] }), qc.invalidateQueries({ queryKey: ['approvals'] }), qc.invalidateQueries({ queryKey: ['counters'] }), qc.invalidateQueries({ queryKey: ['time-projects'] })]);
}

function MonthHeader({ m, employeeId }: { m: TimeMonth; employeeId: string | null }) {
  const invalidate = useInvalidateTime();
  const [confirm, setConfirm] = useState<{ gaps: TimeMonth['gaps']; findings: FindingRow[] } | null>(null);
  const [decision, setDecision] = useState<null | 'return' | 'reopen'>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<unknown>(null);
  const body = { employeeId: employeeId ?? undefined, month: m.month };
  const submit = async (acknowledge: boolean) => {
    setError(null);
    try {
      const res = await api<{ needsConfirmation?: boolean; gaps: TimeMonth['gaps']; findings: FindingRow[] }>('/time/months/submit', { method: 'POST', body: { ...body, acknowledge } });
      if (res.needsConfirmation) setConfirm({ gaps: res.gaps, findings: res.findings });
      else {
        setConfirm(null);
        await invalidate();
      }
    } catch (e) {
      setError(e);
    }
  };
  const decide = async (action: 'approve' | 'return' | 'reopen') => {
    setError(null);
    try {
      await api(`/time/months/${action}`, { method: 'POST', body: { employeeId: m.employee.id, month: m.month, reason: reason || undefined } });
      setDecision(null);
      setReason('');
      await invalidate();
    } catch (e) {
      setError(e);
    }
  };
  const overtime = m.totals.overtime;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label={m.totals.monthComplete ? 'Soll' : 'Soll bis heute'} value={`${fmtHours(m.totals.sollToDate)} h`} hint={m.totals.monthComplete ? undefined : `Monat ${fmtHours(m.totals.soll)} h`} />
        <Stat label={m.totals.monthComplete ? 'Ist' : 'Ist bis heute'} value={`${fmtHours(m.totals.istToDate)} h`} hint={m.totals.monthComplete ? undefined : `Monat ${fmtHours(m.totals.ist)} h`} />
        <Stat label="Differenz" value={`${signed(m.totals.diffToDate)} h`} tone={m.totals.diffToDate < 0 ? 'neg' : m.totals.diffToDate > 0 ? 'pos' : undefined} />
        <Stat
          label="Überstunden (Modell)"
          value={overtime ? `${signed(overtime.credited)} h` : '—'}
          hint={overtime ? (overtime.inclusive > 0 ? `${fmtHours(overtime.inclusive)} h inklusive` : undefined) : 'nach Monatsende'}
        />
        <div className="col-span-2 flex flex-col justify-center gap-2 rounded-md border bg-card px-3 py-2 md:col-span-1">
          <span className="flex items-center gap-2 text-sm">
            Status <Badge variant={m.status === 'approved' ? 'default' : m.status === 'returned' ? 'outline' : 'muted'}>{MONTH_STATUS_LABELS[m.status]}</Badge>
          </span>
          <div className="flex flex-wrap gap-1.5">
            {m.access.canSubmit && <Button size="sm" onClick={() => void submit(false)}>Monat einreichen</Button>}
            {m.access.canApprove && (
              <>
                <Button size="sm" onClick={() => void decide('approve')}>Freigeben</Button>
                <Button size="sm" variant="outline" onClick={() => setDecision('return')}>Zurückgeben</Button>
              </>
            )}
            {m.access.canReopen && <Button size="sm" variant="outline" onClick={() => setDecision('reopen')}>Wiedereröffnen</Button>}
            <Button size="sm" variant="ghost" asChild>
              <a href={`/api/v1/time/export.csv?month=${m.month.slice(0, 7)}${employeeId ? `&employeeId=${employeeId}` : ''}`}><DownloadIcon /> Excel</a>
            </Button>
          </div>
        </div>
      </div>
      {m.statusComment && <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">Hinweis des Teamleiters: {m.statusComment}</p>}
      <FormError error={error} />
      <FormDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Monat trotzdem einreichen?"
        description="Das Programm hat Lücken zur Soll-Zeit oder Hinweise gefunden. Der Teamleiter sieht sie bei der Freigabe."
        onSubmit={() => void submit(true)}
        submitLabel="Einreichen"
      >
        {confirm && confirm.gaps.missing.length > 0 && <p className="text-sm">Ohne Eintrag: {confirm.gaps.missing.map(fmtDate).join(', ')}</p>}
        {confirm && confirm.gaps.short.length > 0 && <p className="text-sm">Unter Soll: {confirm.gaps.short.map(fmtDate).join(', ')}</p>}
        {confirm?.findings.filter((f) => f.severity !== 'notice').map((f, i) => (
          <p key={i} className="text-sm"><span className="num">{fmtDate(f.date)}</span> · {f.ruleLabel}: {f.message}</p>
        ))}
      </FormDialog>
      <FormDialog
        open={!!decision}
        onOpenChange={(o) => !o && setDecision(null)}
        title={decision === 'return' ? 'Stundenzettel zurückgeben' : 'Monat wiedereröffnen'}
        description={decision === 'reopen' ? 'Korrekturen nach der Freigabe nur mit Begründung; sie werden protokolliert (6.1).' : undefined}
        onSubmit={() => void decide(decision!)}
        error={error}
      >
        <Field label={decision === 'return' ? 'Kommentar an den Mitarbeiter' : 'Begründung'}>
          {(id) => <Textarea id={id} required value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </FormDialog>
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'pos' | 'neg' }) {
  return (
    <div className="rounded-md border bg-card px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('num text-lg font-semibold', tone === 'neg' && 'text-destructive', tone === 'pos' && 'text-primary')}>{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function MonthList({ m, day, onDay }: { m: TimeMonth; day: string; onDay: (d: string) => void }) {
  const findingDays = new Set(m.findings.filter((f) => f.severity !== 'notice').map((f) => f.date));
  const missing = new Set([...m.gaps.missing, ...m.gaps.short]);
  return (
    <Card className="h-fit overflow-hidden">
      <ul className="max-h-[32rem] divide-y overflow-y-auto text-sm lg:max-h-[42rem]">
        {m.days.map((d) => (
          <li key={d.date}>
            <button
              type="button"
              onClick={() => onDay(d.date)}
              className={cn(
                'grid w-full grid-cols-[3.5rem_1fr_auto] items-center gap-2 px-3 py-1.5 text-left hover:bg-accent',
                d.date === day && 'bg-accent',
                (d.weekday === 0 || d.weekday === 6) && d.soll === 0 && 'text-muted-foreground',
              )}
            >
              <span className="num">{WD[d.weekday]} {d.date.slice(8)}.</span>
              <span className="truncate text-xs text-muted-foreground">
                {d.holiday ?? ''}
                {missing.has(d.date) && <Badge variant="outline" className="ml-1">Lücke</Badge>}
                {findingDays.has(d.date) && <AlertTriangleIcon className="ml-1 inline size-3.5 text-amber-600" aria-label="Prüfhinweis" />}
              </span>
              <span className="num text-right text-xs">
                {d.soll || d.ist ? (
                  <>
                    {fmtHours(d.ist)}/{fmtHours(d.soll)}{' '}
                    <span className={cn(d.diff < 0 ? 'text-destructive' : d.diff > 0 ? 'text-primary' : 'text-muted-foreground')}>{signed(d.diff)}</span>
                  </>
                ) : (
                  ''
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

type Form = {
  id?: string;
  projectId: string;
  phaseId: string;
  activityId: string;
  startTime: string;
  endTime: string;
  breakMinutes: string;
  duration: string;
  isAdditionalService: boolean;
  remark: string;
};
const emptyForm = (projectId = ''): Form => ({ projectId, phaseId: '', activityId: '', startTime: '', endTime: '', breakMinutes: '0', duration: '', isAdditionalService: false, remark: '' });

function DayPanel({ m, day, employeeId }: { m: TimeMonth; day: string; employeeId: string | null }) {
  const projects = useQuery(q.timeProjects);
  const invalidate = useInvalidateTime();
  const [form, setForm] = useState<Form>(emptyForm());
  const [result, setResult] = useState<{ error?: unknown; findings?: FindingRow[] } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<null | 'rebook' | 'total'>(null);
  const entries = m.entries.filter((e) => e.date === day);
  const d = m.days.find((x) => x.date === day);
  const canEditDay = m.access.canCorrect || (m.access.canEditOwn && !!m.access.editableFrom && day >= m.access.editableFrom);
  const project = projects.data?.find((p) => p.id === form.projectId);
  useEffect(() => {
    setForm(emptyForm());
    setResult(null);
    setSelected([]);
  }, [day, employeeId]);

  const save = async () => {
    setResult(null);
    const minutes = form.startTime ? null : parseHours(form.duration);
    if (!form.startTime && (minutes === null || minutes === 0)) return setResult({ error: new Error('Beginn und Ende oder eine Dauer angeben.') });
    const body = {
      employeeId: employeeId ?? undefined,
      date: day,
      projectId: form.projectId,
      phaseId: form.phaseId || null,
      activityId: form.activityId || null,
      startTime: form.startTime || null,
      endTime: form.endTime || null,
      breakMinutes: Number(form.breakMinutes || 0),
      durationMinutes: minutes,
      isAdditionalService: form.isAdditionalService,
      remark: form.remark,
    };
    try {
      const res = await api<{ findings: FindingRow[] }>(form.id ? `/time/entries/${form.id}` : '/time/entries', { method: form.id ? 'PUT' : 'POST', body });
      setResult({ findings: res.findings });
      setForm(emptyForm(form.projectId));
      await invalidate();
    } catch (e) {
      setResult({ error: e });
    }
  };
  const remove = async (id: string) => {
    try {
      await api(`/time/entries/${id}`, { method: 'DELETE' });
      await invalidate();
    } catch (e) {
      setResult({ error: e });
    }
  };
  const copyPrevious = async () => {
    try {
      const res = await api<{ copiedFrom: string; count: number; findings: FindingRow[] }>('/time/copy-previous', { method: 'POST', body: { employeeId: employeeId ?? undefined, date: day } });
      setResult({ findings: res.findings });
      await invalidate();
    } catch (e) {
      setResult({ error: e });
    }
  };
  const edit = (e: TimeEntryRow) =>
    setForm({
      id: e.id,
      projectId: e.projectId,
      phaseId: e.phaseId ?? '',
      activityId: e.activityId ?? '',
      startTime: e.startTime ?? '',
      endTime: e.endTime ?? '',
      breakMinutes: String(e.breakMinutes),
      duration: e.startTime ? '' : fmtHours(e.durationMinutes),
      isAdditionalService: e.isAdditionalService,
      remark: e.remark ?? '',
    });
  const blocked = result?.error instanceof ApiError && result.error.code === 'blocked_by_check';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold">
          {WD[new Date(`${day}T00:00:00Z`).getUTCDay()]}, {fmtDate(day)}
        </h3>
        {d && <span className="num text-sm text-muted-foreground">Soll {fmtHours(d.soll)} h · Ist {fmtHours(d.ist)} h · {signed(d.diff)} h</span>}
        <span className="ml-auto flex gap-2">
          {canEditDay && <Button size="sm" variant="outline" onClick={() => void copyPrevious()}><CopyIcon /> Vortag übernehmen</Button>}
          {m.access.canCorrect && selected.length > 0 && <Button size="sm" variant="outline" onClick={() => setDialog('rebook')}>Umbuchen ({selected.length})</Button>}
          {m.access.canCorrect && <Button size="sm" variant="ghost" onClick={() => setDialog('total')}>Monatssumme nachtragen</Button>}
        </span>
      </div>
      {entries.length === 0 ? (
        <EmptyState>Keine Einträge an diesem Tag.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              {m.access.canCorrect && <Th className="w-8" />}
              <Th>Projekt / Phase</Th>
              <Th className="hidden md:table-cell">Tätigkeit</Th>
              <Th>Zeit</Th>
              <Th num>Stunden</Th>
              <Th className="hidden lg:table-cell">Bemerkung</Th>
              <Th className="w-20" />
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <Tr key={e.id} className={e.source !== 'manual' ? 'text-muted-foreground' : undefined}>
                {m.access.canCorrect && (
                  <Td>
                    {e.source !== 'holiday' && e.source !== 'absence' && (
                      <input type="checkbox" className="size-4 accent-[var(--primary)]" aria-label="zum Umbuchen auswählen" checked={selected.includes(e.id)} onChange={(ev) => setSelected(ev.target.checked ? [...selected, e.id] : selected.filter((x) => x !== e.id))} />
                    )}
                  </Td>
                )}
                <Td>
                  <span className="num mr-1.5 text-xs">{e.projectNumber}</span>
                  {e.projectName}
                  {e.phaseName && <span className="block text-xs text-muted-foreground">{e.phaseName}</span>}
                </Td>
                <Td className="hidden md:table-cell">{e.activityName ?? '—'}</Td>
                <Td className="num whitespace-nowrap text-xs">
                  {e.startTime ? `${e.startTime}–${e.endTime}` : e.source === 'monthly_total' ? 'Monatssumme' : e.source === 'manual' ? 'Dauer' : 'automatisch'}
                  {e.breakMinutes > 0 && <span className="block text-muted-foreground">Pause {e.breakMinutes} min</span>}
                </Td>
                <Td num>{fmtHours(e.durationMinutes)}</Td>
                <Td className="hidden lg:table-cell">
                  {e.isAdditionalService && <Badge variant="outline" className="mr-1">Zusatzleistung</Badge>}
                  {e.remark}
                </Td>
                <Td className="whitespace-nowrap text-right">
                  {e.editable && e.source === 'manual' && <Button variant="ghost" size="icon-sm" aria-label="Eintrag bearbeiten" onClick={() => edit(e)}><PencilIcon /></Button>}
                  {e.editable && <Button variant="ghost" size="icon-sm" aria-label="Eintrag löschen" onClick={() => void remove(e.id)}><Trash2Icon /></Button>}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}

      {canEditDay ? (
        <EntryForm form={form} setForm={setForm} projects={projects.data ?? []} project={project} onSave={() => void save()} />
      ) : (
        <p className="text-sm text-muted-foreground">
          {m.status === 'approved'
            ? 'Der Monat ist freigegeben und gesperrt.'
            : m.status === 'submitted'
              ? 'Der Monat ist eingereicht. Korrekturen macht der Teamleiter.'
              : 'Eigene Zeiten lassen sich höchstens 2 Tage rückwirkend ändern; ältere Korrekturen über Teamleiter oder Geschäftsführung.'}
        </p>
      )}
      {result?.error ? (
        <div role="alert" className={cn('rounded-md border px-3 py-2 text-sm', blocked ? 'border-destructive/40 bg-destructive/10' : '')}>
          <FormError error={result.error} />
        </div>
      ) : null}
      {result?.findings && result.findings.length > 0 && (
        <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          {result.findings.map((f, i) => <p key={i}>{f.message}</p>)}
        </div>
      )}
      {dialog === 'rebook' && <RebookDialog ids={selected} onClose={() => { setDialog(null); setSelected([]); }} />}
      {dialog === 'total' && <MonthlyTotalDialog m={m} onClose={() => setDialog(null)} />}
    </div>
  );
}

function ProjectSelect({ projects, value, onChange, id }: { projects: BookableProject[]; value: string; onChange: (v: string) => void; id?: string }) {
  const favs = projects.filter((p) => p.favorite && !p.systemKind);
  const rest = projects.filter((p) => !p.favorite && !p.systemKind);
  const special = projects.filter((p) => p.systemKind);
  const opt = (p: BookableProject) => <option key={p.id} value={p.id}>{p.number} {p.name}</option>;
  return (
    <Select id={id} required value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Projekt wählen …</option>
      {favs.length > 0 && <optgroup label="Meine Projekte">{favs.map(opt)}</optgroup>}
      <optgroup label="Projekte">{rest.map(opt)}</optgroup>
      <optgroup label="Sonderprojekte">{special.map(opt)}</optgroup>
    </Select>
  );
}

function EntryForm({ form, setForm, projects, project, onSave }: { form: Form; setForm: (f: Form) => void; projects: BookableProject[]; project: BookableProject | undefined; onSave: () => void }) {
  const phase = project?.phases.find((p) => p.id === form.phaseId);
  const timed = !!form.startTime || !!form.endTime;
  return (
    <form
      className="grid gap-3 rounded-md border bg-card p-3 sm:grid-cols-6"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <Field label="Projekt" className="sm:col-span-3">{(id) => <ProjectSelect id={id} projects={projects} value={form.projectId} onChange={(v) => setForm({ ...form, projectId: v, phaseId: '', activityId: '' })} />}</Field>
      <Field
        label={`Phase${project?.rule === 'phase_required' ? ' (Pflicht)' : ''}`}
        className="sm:col-span-3"
        hint={phase && phase.planMinutes !== null ? `Plan ${fmtHours(phase.planMinutes)} h · Ist ${fmtHours(phase.istMinutes ?? 0)} h` : undefined}
      >
        {(id) => (
          <Select id={id} value={form.phaseId} onChange={(e) => setForm({ ...form, phaseId: e.target.value })} disabled={!project || project.phases.length === 0}>
            <option value="">{project?.phases.length ? '— ohne Phase' : '—'}</option>
            {project?.phases.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        )}
      </Field>
      <Field label="Tätigkeit" className="sm:col-span-2">
        {(id) => (
          <Select id={id} value={form.activityId} onChange={(e) => setForm({ ...form, activityId: e.target.value })} disabled={!project}>
            <option value="">—</option>
            {project?.activities.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        )}
      </Field>
      <Field label="Beginn">{(id) => <Input id={id} type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />}</Field>
      <Field label="Ende">{(id) => <Input id={id} type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />}</Field>
      <Field label="Pause (min)">{(id) => <Input id={id} type="number" min={0} disabled={!timed} value={form.breakMinutes} onChange={(e) => setForm({ ...form, breakMinutes: e.target.value })} />}</Field>
      <Field label="oder Dauer (h)">{(id) => <Input id={id} className="num" inputMode="decimal" placeholder="z. B. 2,5" disabled={timed} value={form.duration} onChange={(e) => setForm({ ...form, duration: e.target.value })} />}</Field>
      <Field label={`Bemerkung${project?.remarkRequired ? ' (Pflicht)' : ''}`} className="sm:col-span-4">{(id) => <Input id={id} value={form.remark} onChange={(e) => setForm({ ...form, remark: e.target.value })} />}</Field>
      <div className="flex items-end gap-3 sm:col-span-2">
        <Checkbox label="Zusatzleistung" checked={form.isAdditionalService} onChange={(e) => setForm({ ...form, isAdditionalService: e.target.checked })} />
      </div>
      <div className="flex gap-2 sm:col-span-6">
        <Button type="submit" size="sm" disabled={!form.projectId}>{form.id ? 'Änderung speichern' : <><PlusIcon /> Eintrag speichern</>}</Button>
        {form.id && <Button type="button" size="sm" variant="ghost" onClick={() => setForm(emptyForm(form.projectId))}>Abbrechen</Button>}
      </div>
    </form>
  );
}

function Findings({ findings, gaps, onDay }: { findings: FindingRow[]; gaps: TimeMonth['gaps']; onDay: (d: string) => void }) {
  if (findings.length === 0 && gaps.missing.length === 0 && gaps.short.length === 0) return null;
  const sev = { notice: 'Hinweis', warning: 'Warnung', violation: 'Verstoß' } as const;
  return (
    <Card>
      <CardContent className="space-y-2 pt-5 text-sm">
        <h3 className="font-semibold">Prüfungen im Monat (Pausen, Arbeitszeitgesetz, Lücken)</h3>
        {gaps.missing.length > 0 && <p>Ohne Eintrag: {gaps.missing.map((d) => <DayLink key={d} d={d} onDay={onDay} />)}</p>}
        {gaps.short.length > 0 && <p>Unter Soll: {gaps.short.map((d) => <DayLink key={d} d={d} onDay={onDay} />)}</p>}
        <ul className="space-y-1">
          {findings.map((f, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-2">
              <DayLink d={f.date} onDay={onDay} />
              <Badge variant={f.severity === 'violation' ? 'default' : 'muted'} className={f.severity === 'violation' ? 'bg-destructive/15 text-destructive' : undefined}>{sev[f.severity]}</Badge>
              <span className="font-medium">{f.ruleLabel}</span>
              <span className="text-muted-foreground">{f.message}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">Geprüft wird, abgezogen wird nie automatisch. Erinnerungen per Mail folgen mit dem Mail-Versand.</p>
      </CardContent>
    </Card>
  );
}

function DayLink({ d, onDay }: { d: string; onDay: (d: string) => void }) {
  return (
    <button type="button" className="num mr-2 underline decoration-dotted underline-offset-2 hover:text-primary" onClick={() => onDay(d)}>
      {fmtDate(d)}
    </button>
  );
}

function Clock() {
  const clock = useQuery(q.clock);
  const projects = useQuery(q.timeProjects);
  const invalidate = useInvalidateTime();
  const qc = useQueryClient();
  const [projectId, setProjectId] = useState('');
  const [phaseId, setPhaseId] = useState('');
  const [error, setError] = useState<unknown>(null);
  const running = clock.data?.running;
  const project = projects.data?.find((p) => p.id === (running?.projectId ?? projectId));
  const since = useMemo(() => (running ? new Date(running.startedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : null), [running]);
  const act = async (path: string, body?: unknown) => {
    setError(null);
    try {
      await api(path, { method: 'POST', body: body ?? {} });
      await qc.invalidateQueries({ queryKey: ['clock'] });
      await invalidate();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm">
      <span className="font-medium">Stechuhr</span>
      {running ? (
        <>
          <span className="text-muted-foreground">läuft seit <span className="num">{since}</span> · {project?.number} {project?.name}</span>
          <Button size="sm" onClick={() => void act('/time/clock/stop')}><SquareIcon /> Stoppen</Button>
        </>
      ) : (
        <>
          <div className="w-64"><ProjectSelect projects={projects.data ?? []} value={projectId} onChange={(v) => { setProjectId(v); setPhaseId(''); }} /></div>
          {project && project.phases.length > 0 && (
            <Select className="w-56" value={phaseId} onChange={(e) => setPhaseId(e.target.value)} aria-label="Phase">
              <option value="">— Phase</option>
              {project.phases.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          )}
          <Button size="sm" variant="outline" disabled={!projectId} onClick={() => void act('/time/clock/start', { projectId, phaseId: phaseId || null })}><PlayIcon /> Starten</Button>
        </>
      )}
      <FormError error={error} />
    </div>
  );
}

function RebookDialog({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const projects = useQuery(q.timeProjects);
  const employees = useQuery(q.timeEmployees);
  const [d, setD] = useState({ projectId: '', phaseId: '', date: '', employeeId: '' });
  const project = projects.data?.find((p) => p.id === d.projectId);
  const save = useApiMutation(
    () => ({
      path: '/time/rebook',
      method: 'POST',
      body: {
        entryIds: ids,
        ...(d.projectId ? { projectId: d.projectId, phaseId: d.phaseId || null } : {}),
        ...(d.date ? { date: d.date } : {}),
        ...(d.employeeId ? { employeeId: d.employeeId } : {}),
      },
    }),
    [['time-month'], ['time-projects']],
  );
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`${ids.length} Einträge umbuchen`} description="Leere Felder bleiben unverändert." onSubmit={() => save.mutate(undefined, { onSuccess: onClose })} pending={save.isPending} error={save.error}>
      <Field label="Projekt">{(id) => <ProjectSelect id={id} projects={projects.data ?? []} value={d.projectId} onChange={(v) => setD({ ...d, projectId: v, phaseId: '' })} />}</Field>
      {project && project.phases.length > 0 && (
        <Field label="Phase">
          {(id) => (
            <Select id={id} value={d.phaseId} onChange={(e) => setD({ ...d, phaseId: e.target.value })}>
              <option value="">—</option>
              {project.phases.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          )}
        </Field>
      )}
      <Field label="Datum">{(id) => <Input id={id} type="date" value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} />}</Field>
      <Field label="Mitarbeiter">
        {(id) => (
          <Select id={id} value={d.employeeId} onChange={(e) => setD({ ...d, employeeId: e.target.value })}>
            <option value="">unverändert</option>
            {employees.data?.map((e) => <option key={e.id} value={e.id}>{e.shortcode} – {e.name}</option>)}
          </Select>
        )}
      </Field>
    </FormDialog>
  );
}

function MonthlyTotalDialog({ m, onClose }: { m: TimeMonth; onClose: () => void }) {
  const projects = useQuery(q.timeProjects);
  const [d, setD] = useState({ projectId: '', phaseId: '', hours: '', remark: '' });
  const project = projects.data?.find((p) => p.id === d.projectId);
  const save = useApiMutation(() => {
    const h = Number(d.hours.replace(',', '.'));
    if (!h || h <= 0) throw new Error('Stunden angeben.');
    return { path: '/time/monthly-total', method: 'POST', body: { employeeId: m.employee.id, month: m.month.slice(0, 7), projectId: d.projectId, phaseId: d.phaseId || null, minutes: Math.round(h * 60), remark: d.remark || undefined } };
  }, [['time-month'], ['time-projects']]);
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Monatssumme nachtragen – ${m.employee.name}`} description="Projektstunden als Summe des Monats, z. B. bei der Einführung (6.1). Gebucht auf den Monatsletzten." onSubmit={() => save.mutate(undefined, { onSuccess: onClose })} pending={save.isPending} error={save.error}>
      <Field label="Projekt">{(id) => <ProjectSelect id={id} projects={projects.data ?? []} value={d.projectId} onChange={(v) => setD({ ...d, projectId: v, phaseId: '' })} />}</Field>
      {project && project.phases.length > 0 && (
        <Field label="Phase">
          {(id) => (
            <Select id={id} value={d.phaseId} onChange={(e) => setD({ ...d, phaseId: e.target.value })}>
              <option value="">—</option>
              {project.phases.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          )}
        </Field>
      )}
      <Field label="Stunden">{(id) => <Input id={id} className="num" inputMode="decimal" required value={d.hours} onChange={(e) => setD({ ...d, hours: e.target.value })} />}</Field>
      <Field label="Bemerkung">{(id) => <Input id={id} value={d.remark} onChange={(e) => setD({ ...d, remark: e.target.value })} />}</Field>
    </FormDialog>
  );
}
