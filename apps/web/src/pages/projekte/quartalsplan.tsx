/**
 * Quartalsplan (Erweiterung 26.11.2026, Bezug 5.3): Wochenaufgaben je Mitarbeiter als To-do-Liste. Zeilen = Kalenderwochen
 * (nach Monat gruppiert), Spalten = Mitarbeiter (nach Organisationseinheit gruppiert). Farbe nach dem Text: Abgabe grün,
 * Abstimmen gelb, Urlaub blau (Abwesenheiten automatisch aus 6.2); leere Wochen ab der laufenden Woche rot.
 * Teamleiter und Projektleiter planen, alle anderen sehen den Plan (Leseansicht) und melden ihren Fortschritt.
 */
import { TASK_KIND_LABELS, type TaskKind, type TaskStatus } from '@pulse/domain';
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon, EyeIcon, PencilIcon, PlusIcon, RepeatIcon, Trash2Icon, XIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Section, Select, Table, Tabs, TabsContent, TabsList, TabsTrigger, Td, Textarea, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';

/* Typen der API ------------------------------------------------------------------------------------------------- */

export interface PlanTask {
  id: string;
  employeeId: string;
  employeeName: string;
  week: string;
  weekNo: number;
  originWeek: string;
  text: string;
  kind: TaskKind;
  projectId: string | null;
  projectNumber: string | null;
  projectName: string | null;
  phaseId: string | null;
  phaseLabel: string | null;
  progressPct: number;
  status: TaskStatus;
  statusLabel: string;
  carriedCount: number;
  decisionComment: string | null;
  approver: string;
  own: boolean;
  canEdit: boolean;
  canProgress: boolean;
  canDecide: boolean;
}
interface Column { id: string; name: string; shortcode: string; teamId: string | null; teamName: string; orgUnitId: string | null; orgUnitName: string; category: string | null; isMe: boolean; canPlan: boolean }
interface CellAbsence { id: string; typeName: string; kind: string; status: string; days: number[] }
interface Cell { absences: CellAbsence[]; holidays: number[]; workdays: number; tone: 'empty_due' | 'empty' | 'absent' | 'planned' }
interface Plan {
  year: number;
  quarter: number;
  today: string;
  currentWeek: string;
  weeks: { monday: string; week: number; month: string }[];
  columns: Column[];
  teams: { id: string; name: string }[];
  tasks: PlanTask[];
  cells: Record<string, Record<string, Cell>>;
  me: { id: string; name: string } | null;
  canPlanAny: boolean;
  canPlanProjects: boolean;
}
interface PlanProject { id: string; number: string; name: string; own: boolean; phases: { id: string; label: string }[] }
interface PlanNote {
  id: string;
  employeeName: string;
  teamName: string;
  week: string;
  weekNo: number;
  weekYear: number;
  kind: 'missed' | 'rejected';
  kindLabel: string;
  taskText: string;
  projectId: string | null;
  projectNumber: string | null;
  progressPct: number;
  comment: string | null;
  createdAt: string;
  createdByName: string | null;
  acknowledgedAt: string | null;
  acknowledgedByName: string | null;
  acknowledgeComment: string | null;
}

const qPlan = (year: number, quarter: number, teamId: string) =>
  queryOptions({ queryKey: ['taskplan', 'plan', year, quarter, teamId], queryFn: () => api<Plan>(`/taskplan?year=${year}&quarter=${quarter}${teamId ? `&teamId=${teamId}` : ''}`) });
const qProjects = queryOptions({ queryKey: ['taskplan', 'projects'], queryFn: () => api<PlanProject[]>('/taskplan/projects') });
const qApprovals = queryOptions({ queryKey: ['taskplan', 'approvals'], queryFn: () => api<PlanTask[]>('/taskplan/approvals') });
export const qTaskCounters = queryOptions({ queryKey: ['taskplan', 'counters'], queryFn: () => api<{ approvals: number; notes: number }>('/taskplan/counters'), refetchInterval: 60_000 });

/** alle Abfragen des Quartalsplans neu laden (Raster, Freigaben, Vermerke, Zähler, Projektreiter) */
function useRefresh() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: ['taskplan'] }), qc.invalidateQueries({ queryKey: ['project-tasks'] })]);
}

/* Farben ------------------------------------------------------------------------------------------------------- */

const KIND_STYLE: Record<TaskKind, { bar: string; text: string }> = {
  delivery: { bar: 'border-l-emerald-500', text: 'text-emerald-700 dark:text-emerald-400' },
  coordination: { bar: 'border-l-amber-400', text: 'text-amber-700 dark:text-amber-400' },
  vacation: { bar: 'border-l-sky-500', text: 'text-sky-700 dark:text-sky-400' },
  task: { bar: 'border-l-transparent', text: '' },
};
const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr'];
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const quarterNow = () => {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
  return { year: Number(d.slice(0, 4)), quarter: Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1 };
};

/* Seite -------------------------------------------------------------------------------------------------------- */

export function QuarterPlanPage() {
  const search = useSearch({ strict: false }) as { year?: number; quarter?: number; team?: string; tab?: string };
  const navigate = useNavigate();
  const now = quarterNow();
  const year = Number(search.year) || now.year;
  const quarter = Number(search.quarter) || now.quarter;
  const teamId = search.team ?? '';
  const tab = search.tab === 'freigaben' || search.tab === 'vermerke' ? search.tab : 'plan';
  const setSearch = (patch: Record<string, unknown>) => void navigate({ to: '.', search: { ...search, ...patch }, replace: true });
  const plan = useQuery(qPlan(year, quarter, teamId));
  const counters = useQuery(qTaskCounters);
  const shift = (delta: number) => {
    const idx = year * 4 + (quarter - 1) + delta;
    setSearch({ year: Math.floor(idx / 4), quarter: (idx % 4) + 1 });
  };
  const p = plan.data;
  const showApprovals = (counters.data?.approvals ?? 0) > 0 || !!p?.canPlanAny || !!p?.canPlanProjects;
  return (
    <PageBody className="max-w-none">
      <HeaderActions>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" onClick={() => shift(-1)} aria-label="Vorheriges Quartal"><ChevronLeftIcon /></Button>
          <span className="num min-w-20 text-center text-sm font-medium">Q{quarter} {year}</span>
          <Button variant="ghost" size="icon-sm" onClick={() => shift(1)} aria-label="Nächstes Quartal"><ChevronRightIcon /></Button>
          {(year !== now.year || quarter !== now.quarter) && <Button variant="outline" size="sm" onClick={() => setSearch({ year: undefined, quarter: undefined })}>Heute</Button>}
        </div>
      </HeaderActions>
      <Tabs value={tab} onValueChange={(t) => setSearch({ tab: t === 'plan' ? undefined : t })}>
        <TabsList>
          <TabsTrigger value="plan">Plan</TabsTrigger>
          {showApprovals && <TabsTrigger value="freigaben">Freigaben{counters.data?.approvals ? <Badge className="ml-1.5">{counters.data.approvals}</Badge> : null}</TabsTrigger>}
          {showApprovals && <TabsTrigger value="vermerke">Vermerke{counters.data?.notes ? <Badge className="ml-1.5">{counters.data.notes}</Badge> : null}</TabsTrigger>}
        </TabsList>
        <TabsContent value="plan">
          <FormError error={plan.error} />
          {p && <PlanGrid plan={p} teamId={teamId} onTeam={(t) => setSearch({ team: t || undefined })} />}
        </TabsContent>
        {showApprovals && (
          <TabsContent value="freigaben">
            <TaskApprovals />
          </TabsContent>
        )}
        {showApprovals && (
          <TabsContent value="vermerke">
            <NotesTab teams={p?.teams ?? []} />
          </TabsContent>
        )}
      </Tabs>
    </PageBody>
  );
}

/* Raster ------------------------------------------------------------------------------------------------------- */

function PlanGrid({ plan, teamId, onTeam }: { plan: Plan; teamId: string; onTeam: (id: string) => void }) {
  const [mineOnly, setMineOnly] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(plan.weeks.filter((w) => w.monday < plan.currentWeek).map((w) => w.monday)));
  const [dialog, setDialog] = useState<{ task?: PlanTask; employeeId?: string; week?: string } | null>(null);
  const columns = mineOnly && plan.me ? plan.columns.filter((c) => c.id === plan.me!.id) : plan.columns;
  const groups = useMemo(() => {
    const out: { name: string; cols: Column[] }[] = [];
    for (const c of columns) {
      const last = out.at(-1);
      if (last && last.name === c.orgUnitName) last.cols.push(c);
      else out.push({ name: c.orgUnitName, cols: [c] });
    }
    return out;
  }, [columns]);
  const tasksBy = useMemo(() => {
    const m = new Map<string, PlanTask[]>();
    for (const t of plan.tasks) {
      const k = `${t.employeeId}|${t.week}`;
      m.set(k, [...(m.get(k) ?? []), t]);
    }
    return m;
  }, [plan.tasks]);
  const toggle = (w: string) => setCollapsed((s) => {
    const n = new Set(s);
    if (n.has(w)) n.delete(w);
    else n.add(w);
    return n;
  });
  const readOnly = !plan.canPlanAny && !plan.canPlanProjects;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h2 className="num text-base font-semibold">Q{plan.quarter} {plan.year}</h2>
          <p className="text-xs text-muted-foreground">
            {plan.columns.length} Mitarbeiter · {plan.weeks.length} Wochen · {plan.tasks.length} Aufgaben
          </p>
        </div>
        {readOnly && <Badge variant="muted"><EyeIcon className="mr-1 size-3" />Leseansicht</Badge>}
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <Legend />
          {plan.me && <Checkbox label="Nur meine Aufgaben" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} />}
          <Select aria-label="Team" value={teamId} onChange={(e) => onTeam(e.target.value)} className="w-48">
            <option value="">Alle Teams</option>
            {plan.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </div>
      </div>
      {columns.length === 0 ? (
        <EmptyState>Keine Mitarbeiter in diesem Quartal.</EmptyState>
      ) : (
        <div className="max-h-[calc(100dvh-14rem)] overflow-auto rounded-md border bg-card">
          <table className="border-separate border-spacing-0 text-xs">
            <thead className="sticky top-0 z-20 bg-card">
              <tr>
                <th className="sticky left-0 z-30 w-12 border-b bg-card" />
                <th className="sticky left-12 z-30 w-10 border-r border-b bg-card" />
                {groups.map((g) => (
                  <th key={g.name} colSpan={g.cols.length} className="border-r border-b px-2 py-1 text-left text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">{g.name}</th>
                ))}
              </tr>
              <tr>
                <th className="sticky left-0 z-30 border-b bg-card px-2 py-1.5 text-left font-medium text-muted-foreground">Monat</th>
                <th className="sticky left-12 z-30 border-r border-b bg-card px-2 py-1.5 text-right font-medium text-muted-foreground">KW</th>
                {columns.map((c) => (
                  <th key={c.id} className={cn('min-w-52 border-r border-b px-2 py-1.5 text-left align-top', c.isMe && 'bg-primary/5')}>
                    <div className="font-semibold">{c.name}</div>
                    <div className="num text-[10px] font-normal text-muted-foreground">{[c.shortcode, c.teamName].join(' · ')}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {plan.weeks.map((w, i) => {
                const firstOfMonth = i === 0 || plan.weeks[i - 1]!.month !== w.month;
                const isCurrent = w.monday === plan.currentWeek;
                const isCollapsed = collapsed.has(w.monday);
                return (
                  <tr key={w.monday} className={cn(isCurrent && '[&>td]:bg-primary/4')}>
                    <td className={cn('sticky left-0 z-10 bg-card px-2 py-1.5 align-top font-medium', firstOfMonth && 'border-t')}>
                      {firstOfMonth ? MONTHS[Number(w.month.slice(5, 7)) - 1] : ''}
                    </td>
                    <td className={cn('sticky left-12 z-10 border-r bg-card px-2 py-1.5 text-right align-top', firstOfMonth && 'border-t')}>
                      <button type="button" onClick={() => toggle(w.monday)} className={cn('num inline-flex items-center gap-0.5 hover:text-foreground', isCurrent ? 'font-semibold text-primary' : 'text-muted-foreground')} title={`${fmtDate(w.monday)} – ${isCollapsed ? 'aufklappen' : 'zuklappen'}`}>
                        {w.week}
                      </button>
                    </td>
                    {columns.map((c) => (
                      <PlanCell
                        key={c.id}
                        column={c}
                        week={w.monday}
                        cell={plan.cells[c.id]?.[w.monday]}
                        tasks={tasksBy.get(`${c.id}|${w.monday}`) ?? []}
                        canAdd={(c.canPlan || plan.canPlanProjects) && w.monday >= plan.currentWeek}
                        collapsed={isCollapsed}
                        onToggle={() => toggle(w.monday)}
                        borderTop={firstOfMonth}
                        onOpen={(task) => setDialog({ task })}
                        onAdd={() => setDialog({ employeeId: c.id, week: w.monday })}
                      />
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {dialog && <TaskDialog plan={plan} init={dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}

function Legend() {
  const item = (cls: string, label: string) => (
    <span className="inline-flex items-center gap-1"><span className={cn('inline-block h-3 w-1 rounded-sm', cls)} />{label}</span>
  );
  return (
    <div className="hidden items-center gap-3 text-xs text-muted-foreground lg:flex">
      {item('bg-emerald-500', 'Abgabe')}
      {item('bg-amber-400', 'Abstimmen')}
      {item('bg-sky-500', 'Urlaub')}
      {item('bg-red-500/60', 'Aufgabe fehlt')}
      <span className="line-through">freigegeben</span>
    </div>
  );
}

function PlanCell({
  column,
  week,
  cell,
  tasks,
  canAdd,
  collapsed,
  onToggle,
  borderTop,
  onOpen,
  onAdd,
}: {
  column: Column;
  week: string;
  cell: Cell | undefined;
  tasks: PlanTask[];
  canAdd: boolean;
  collapsed: boolean;
  onToggle: () => void;
  borderTop: boolean;
  onOpen: (t: PlanTask) => void;
  onAdd: () => void;
}) {
  const tone = cell?.tone ?? 'empty';
  const done = tasks.filter((t) => t.status === 'approved').length;
  return (
    <td
      className={cn(
        'max-w-60 border-r px-1.5 py-1 align-top',
        borderTop && 'border-t',
        tone === 'empty_due' && 'bg-red-500/8',
        tone === 'absent' && 'bg-sky-500/6',
        column.isMe && tone !== 'empty_due' && 'bg-primary/3',
      )}
      data-week={week}
    >
      {cell?.absences.map((a) => <AbsenceChip key={a.id} a={a} />)}
      {cell && cell.holidays.length > 0 && <p className="mb-0.5 text-[10px] text-sky-700 dark:text-sky-400">Feiertag {cell.holidays.map((d) => WEEKDAYS[d]).join(', ')}</p>}
      {tasks.length > 0 && (
        <button type="button" onClick={onToggle} className="flex items-center gap-0.5 text-[10px] text-muted-foreground hover:text-foreground">
          <ChevronDownIcon className={cn('size-3 transition-transform', collapsed && '-rotate-90')} />
          {tasks.length} {tasks.length === 1 ? 'Aufgabe' : 'Aufgaben'}{done > 0 && ` · ${done} erledigt`}
        </button>
      )}
      {!collapsed && tasks.map((t) => <TaskLine key={t.id} t={t} onOpen={() => onOpen(t)} />)}
      {canAdd && (
        <button
          type="button"
          onClick={onAdd}
          className={cn('mt-0.5 inline-flex items-center gap-0.5 rounded px-1 text-[11px] hover:bg-accent', tone === 'empty_due' ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground')}
        >
          <PlusIcon className="size-3" /> Aufgabe
        </button>
      )}
    </td>
  );
}

function AbsenceChip({ a }: { a: CellAbsence }) {
  const all = a.days.length === 5;
  return (
    <div className={cn('mb-1 border-l-2 border-l-sky-500 pl-1.5', a.status === 'requested' && 'border-dashed opacity-80')}>
      <p className="text-[11px] text-sky-700 dark:text-sky-400">
        {a.typeName}
        {a.status === 'requested' && <span className="ml-1 text-[10px] text-muted-foreground">(beantragt)</span>}
      </p>
      <div className="mt-0.5 flex items-center gap-0.5">
        {all && <span className="mr-1 rounded bg-sky-500/15 px-1 text-[10px] text-sky-700 dark:text-sky-300">ganze Woche</span>}
        {WEEKDAYS.map((d, i) => (
          <span key={d} className={cn('rounded px-0.5 text-[10px]', a.days.includes(i) ? 'bg-sky-500/20 text-sky-800 dark:text-sky-200' : 'text-muted-foreground/60')}>{d}</span>
        ))}
      </div>
    </div>
  );
}

function TaskLine({ t, onOpen }: { t: PlanTask; onOpen: () => void }) {
  const style = KIND_STYLE[t.kind];
  const label = t.projectNumber && !t.text.includes(t.projectNumber) ? `${t.projectNumber} ${t.text}` : t.text;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn('group my-0.5 block w-full rounded-sm border-l-2 py-0.5 pr-1 pl-1.5 text-left text-[11px] leading-snug hover:bg-accent', style.bar, style.text, t.status === 'approved' && 'text-muted-foreground line-through decoration-1')}
      title={`${label}\n${t.statusLabel} · ${t.progressPct} %${t.carriedCount ? ` · ${t.carriedCount}× verschoben` : ''}`}
    >
      <span>{label}</span>
      {t.status !== 'approved' && (
        <span className="mt-0.5 flex items-center gap-1 no-underline">
          <span className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
            <span className={cn('block h-full rounded-full', t.status === 'submitted' ? 'bg-emerald-500' : 'bg-primary/60')} style={{ width: `${t.progressPct}%` }} />
          </span>
          <span className="num text-[10px] text-muted-foreground">{t.progressPct} %</span>
          {t.status === 'submitted' && <ClockIcon className="size-3 text-emerald-600" aria-label="wartet auf Freigabe" />}
          {t.carriedCount > 0 && <RepeatIcon className="size-3 text-red-500" aria-label={`${t.carriedCount}× verschoben`} />}
        </span>
      )}
    </button>
  );
}

/* Dialog: anlegen, bearbeiten, Fortschritt, Freigabe ---------------------------------------------------------- */

function TaskDialog({ plan, init, onClose }: { plan: Plan; init: { task?: PlanTask; employeeId?: string; week?: string }; onClose: () => void }) {
  const t = init.task;
  const projects = useQuery(qProjects);
  const refresh = useRefresh();
  const [d, setD] = useState({
    employeeId: t?.employeeId ?? init.employeeId ?? '',
    week: t?.week ?? init.week ?? plan.currentWeek,
    text: t?.text ?? '',
    projectId: t?.projectId ?? '',
    phaseId: t?.phaseId ?? '',
  });
  const [pct, setPct] = useState(t?.progressPct ?? 0);
  const [reject, setReject] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const editable = !t || t.canEdit;
  const column = plan.columns.find((c) => c.id === d.employeeId);
  // ohne Teamleiter-Recht für den Mitarbeiter nur eigene Projekte
  const projectChoices = (projects.data ?? []).filter((p) => column?.canPlan || p.own || p.id === t?.projectId);
  const phases = projectChoices.find((p) => p.id === d.projectId)?.phases ?? [];
  const futureWeeks = plan.weeks.filter((w) => w.monday >= plan.currentWeek || w.monday === d.week);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    setPending(true);
    try {
      await fn();
      await refresh();
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  };
  const body = { employeeId: d.employeeId, week: d.week, text: d.text, projectId: d.projectId || null, phaseId: d.phaseId || null };
  const save = () =>
    run(async () => {
      if (t) {
        if (t.canEdit) await api(`/taskplan/tasks/${t.id}`, { method: 'PATCH', body });
        if (t.canProgress && pct !== t.progressPct) await api(`/taskplan/tasks/${t.id}/progress`, { method: 'POST', body: { pct } });
      } else {
        await api('/taskplan/tasks', { method: 'POST', body });
      }
    });
  const kind = d.text ? (/abgabe/i.test(d.text) ? 'delivery' : /abstimm/i.test(d.text) ? 'coordination' : /urlaub/i.test(d.text) ? 'vacation' : 'task') : 'task';
  const canSave = !t || t.canEdit || (t.canProgress && pct !== t.progressPct);

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t ? (editable ? 'Aufgabe bearbeiten' : 'Aufgabe') : 'Aufgabe planen'}
      description={column ? `${column.name} · KW ${plan.weeks.find((w) => w.monday === d.week)?.week ?? ''}` : undefined}
      onSubmit={() => (canSave ? void save() : onClose())}
      pending={pending}
      error={error}
      submitLabel={canSave ? 'Speichern' : 'Schließen'}
    >
      {editable ? (
        <>
          <Field label="Aufgabe" hint={`Farbe nach dem Text: „Abgabe“ grün, „abstimmen“ gelb, „Urlaub“ blau – erkannt: ${TASK_KIND_LABELS[kind]}`}>
            {(id) => <Textarea id={id} rows={2} value={d.text} maxLength={500} autoFocus onChange={(e) => setD({ ...d, text: e.target.value })} required />}
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Mitarbeiter">
              {(id) => (
                <Select id={id} value={d.employeeId} onChange={(e) => setD({ ...d, employeeId: e.target.value })}>
                  {plan.columns.filter((c) => c.canPlan || plan.canPlanProjects || c.id === d.employeeId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Woche">
              {(id) => (
                <Select id={id} value={d.week} onChange={(e) => setD({ ...d, week: e.target.value })}>
                  {futureWeeks.map((w) => <option key={w.monday} value={w.monday}>KW {w.week} (ab {fmtDate(w.monday)})</option>)}
                </Select>
              )}
            </Field>
            <Field label="Projekt" hint={column?.canPlan ? 'optional; ohne Projekt gibt der Teamleiter frei' : 'nur Ihre Projekte'}>
              {(id) => (
                <Select id={id} value={d.projectId} onChange={(e) => setD({ ...d, projectId: e.target.value, phaseId: '' })}>
                  {column?.canPlan && <option value="">ohne Projekt (Büroaufgabe)</option>}
                  {!column?.canPlan && !d.projectId && <option value="">Projekt wählen …</option>}
                  {projectChoices.map((p) => <option key={p.id} value={p.id}>{p.number} {p.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Phase">
              {(id) => (
                <Select id={id} value={d.phaseId} disabled={!d.projectId} onChange={(e) => setD({ ...d, phaseId: e.target.value })}>
                  <option value="">–</option>
                  {phases.map((ph) => <option key={ph.id} value={ph.id}>{ph.label}</option>)}
                </Select>
              )}
            </Field>
          </div>
        </>
      ) : (
        t && (
          <div className="space-y-1 text-sm">
            <p className={cn('border-l-2 pl-2 font-medium', KIND_STYLE[t.kind].bar)}>{t.text}</p>
            {t.projectNumber && (
              <p className="text-muted-foreground">
                Projekt <Link to="/projekte/$projectId" params={{ projectId: t.projectId! }} className="num text-primary hover:underline">{t.projectNumber}</Link> {t.projectName}
                {t.phaseLabel && ` · ${t.phaseLabel}`}
              </p>
            )}
          </div>
        )
      )}

      {t && (
        <div className="space-y-2 rounded-md border p-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant={t.status === 'approved' ? 'muted' : t.status === 'submitted' ? 'default' : 'outline'}>{t.statusLabel}</Badge>
            {t.carriedCount > 0 && <Badge variant="outline" className="text-red-600">{t.carriedCount}× in die nächste Woche verschoben (geplant KW {weekNoOf(plan, t.originWeek)})</Badge>}
            <span className="text-xs text-muted-foreground">Freigabe: {t.approver}</span>
          </div>
          {t.decisionComment && <p className="text-xs text-muted-foreground">Letzte Entscheidung: {t.decisionComment}</p>}
          {t.canProgress ? (
            <Field label={`Fortschritt: ${pct} %`} hint={pct === 100 ? `Mit 100 % geht die Aufgabe zur Freigabe an: ${t.approver}.` : 'Bei 100 % wird die Aufgabe zur Freigabe gemeldet.'}>
              {(id) => <input id={id} type="range" min={0} max={100} step={5} value={pct} onChange={(e) => setPct(Number(e.target.value))} className="w-full accent-[var(--primary)]" />}
            </Field>
          ) : (
            <p className="text-sm">Fortschritt <span className="num">{t.progressPct} %</span></p>
          )}
          {t.canDecide && (
            <div className="space-y-2 border-t pt-2">
              <p className="text-sm font-medium">Fertigmeldung prüfen</p>
              {reject !== null && (
                <Field label="Begründung der Ablehnung" hint="Die Aufgabe bleibt offen; der Teamleiter erhält einen Vermerk.">
                  {(id) => <Input id={id} value={reject} onChange={(e) => setReject(e.target.value)} autoFocus />}
                </Field>
              )}
              <div className="flex gap-2">
                <Button type="button" size="sm" disabled={pending} onClick={() => void run(() => api(`/taskplan/tasks/${t.id}/decision`, { method: 'POST', body: { approve: true } }))}>
                  <CheckIcon /> Als fertig freigeben
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending || (reject !== null && !reject.trim())}
                  onClick={() => (reject === null ? setReject('') : void run(() => api(`/taskplan/tasks/${t.id}/decision`, { method: 'POST', body: { approve: false, comment: reject } })))}
                >
                  <XIcon /> Ablehnen
                </Button>
              </div>
            </div>
          )}
          {t.canEdit && (
            <Button type="button" size="sm" variant="ghost" className="text-destructive" disabled={pending} onClick={() => window.confirm('Aufgabe löschen?') && void run(() => api(`/taskplan/tasks/${t.id}`, { method: 'DELETE' }))}>
              <Trash2Icon /> Löschen
            </Button>
          )}
        </div>
      )}
    </FormDialog>
  );
}

const weekNoOf = (plan: Plan, monday: string) => plan.weeks.find((w) => w.monday === monday)?.week ?? fmtDate(monday);

/* Freigaben ---------------------------------------------------------------------------------------------------- */

/** Fertig gemeldete Aufgaben, die ich freigeben darf (auch auf der Seite Erfassung → Freigaben) */
export function TaskApprovals({ compact }: { compact?: boolean }) {
  const data = useQuery(qApprovals);
  const refresh = useRefresh();
  const [comment, setComment] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const decide = async (id: string, approve: boolean) => {
    setError(null);
    try {
      await api(`/taskplan/tasks/${id}/decision`, { method: 'POST', body: { approve, comment: comment[id] || undefined } });
      await refresh();
    } catch (e) {
      setError(e);
    }
  };
  const rows = data.data ?? [];
  if (compact && rows.length === 0) return null;
  return (
    <Section title="Aufgaben zur Freigabe (Quartalsplan)">
      <FormError error={error ?? data.error} />
      {rows.length === 0 ? (
        <EmptyState>Keine fertig gemeldeten Aufgaben.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr><Th>KW</Th><Th>Mitarbeiter</Th><Th>Aufgabe</Th><Th>Projekt</Th><Th className="hidden md:table-cell">Begründung bei Ablehnung</Th><Th className="w-64" /></tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <Tr key={t.id}>
                <Td className="num">{t.weekNo}</Td>
                <Td>{t.employeeName}</Td>
                <Td><span className={cn('border-l-2 pl-1.5', KIND_STYLE[t.kind].bar)}>{t.text}</span></Td>
                <Td>{t.projectId ? <Link to="/projekte/$projectId" params={{ projectId: t.projectId }} className="num text-primary hover:underline">{t.projectNumber}</Link> : <span className="text-muted-foreground">Büro</span>}</Td>
                <Td className="hidden md:table-cell"><Input value={comment[t.id] ?? ''} onChange={(e) => setComment({ ...comment, [t.id]: e.target.value })} placeholder="nur bei Ablehnung" /></Td>
                <Td className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" onClick={() => void decide(t.id, true)}><CheckIcon /> Freigeben</Button>
                    <Button size="sm" variant="outline" disabled={!comment[t.id]?.trim()} title="Begründung eingeben" onClick={() => void decide(t.id, false)}><XIcon /> Ablehnen</Button>
                  </div>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </Section>
  );
}

/* Vermerke ----------------------------------------------------------------------------------------------------- */

function NotesTab({ teams }: { teams: { id: string; name: string }[] }) {
  const [f, setF] = useState({ teamId: '', kind: '', open: '1' });
  const params = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();
  const notes = useQuery({ queryKey: ['taskplan', 'notes', params], queryFn: () => api<PlanNote[]>(`/taskplan/notes${params ? `?${params}` : ''}`) });
  const refresh = useRefresh();
  const [ack, setAck] = useState<PlanNote | null>(null);
  const [ackComment, setAckComment] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const rows = notes.data ?? [];
  return (
    <Section
      title="Vermerke für den Teamleiter"
      actions={
        <div className="flex flex-wrap gap-2">
          <Select aria-label="Team" value={f.teamId} onChange={(e) => setF({ ...f, teamId: e.target.value })} className="w-44">
            <option value="">Alle Teams</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
          <Select aria-label="Art" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} className="w-52">
            <option value="">Alle Arten</option>
            <option value="missed">Wochenziel nicht erreicht</option>
            <option value="rejected">Fertigmeldung abgelehnt</option>
          </Select>
          <Select aria-label="Stand" value={f.open} onChange={(e) => setF({ ...f, open: e.target.value })} className="w-40">
            <option value="1">offen</option>
            <option value="0">zur Kenntnis genommen</option>
            <option value="">alle</option>
          </Select>
        </div>
      }
    >
      <FormError error={notes.error} />
      {rows.length === 0 ? (
        <EmptyState>Keine Vermerke.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr><Th>KW</Th><Th>Mitarbeiter</Th><Th className="hidden lg:table-cell">Team</Th><Th>Vermerk</Th><Th>Aufgabe</Th><Th className="hidden md:table-cell">Projekt</Th><Th num>Stand</Th><Th className="hidden lg:table-cell">Begründung</Th><Th className="w-40" /></tr>
          </thead>
          <tbody>
            {rows.map((n) => (
              <Tr key={n.id}>
                <Td className="num">{n.weekNo}/{String(n.weekYear).slice(2)}</Td>
                <Td>{n.employeeName}</Td>
                <Td className="hidden lg:table-cell">{n.teamName}</Td>
                <Td><Badge variant={n.kind === 'rejected' ? 'default' : 'outline'} className={n.kind === 'missed' ? 'text-red-600' : ''}>{n.kindLabel}</Badge></Td>
                <Td>{n.taskText}</Td>
                <Td className="hidden md:table-cell">{n.projectId ? <Link to="/projekte/$projectId" params={{ projectId: n.projectId }} className="num text-primary hover:underline">{n.projectNumber}</Link> : '–'}</Td>
                <Td num>{n.progressPct} %</Td>
                <Td className="hidden text-muted-foreground lg:table-cell">{n.comment ?? ''}{n.createdByName && n.kind === 'rejected' ? ` (${n.createdByName})` : ''}</Td>
                <Td className="text-right">
                  {n.acknowledgedAt ? (
                    <span className="text-xs text-muted-foreground" title={n.acknowledgeComment ?? ''}>gesehen {fmtDate(n.acknowledgedAt.slice(0, 10))}{n.acknowledgedByName ? ` · ${n.acknowledgedByName}` : ''}</span>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => { setAck(n); setAckComment(''); setError(null); }}>Zur Kenntnis</Button>
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {ack && (
        <FormDialog
          open
          onOpenChange={(o) => !o && setAck(null)}
          title="Vermerk zur Kenntnis nehmen"
          description={`${ack.employeeName} · KW ${ack.weekNo} · ${ack.taskText}`}
          pending={pending}
          error={error}
          submitLabel="Zur Kenntnis genommen"
          onSubmit={() => {
            setPending(true);
            api(`/taskplan/notes/${ack.id}/acknowledge`, { method: 'POST', body: { comment: ackComment || undefined } })
              .then(() => refresh())
              .then(() => setAck(null))
              .catch(setError)
              .finally(() => setPending(false));
          }}
        >
          <Field label="Bemerkung (optional)">{(id) => <Input id={id} value={ackComment} onChange={(e) => setAckComment(e.target.value)} placeholder="z. B. im Teamgespräch besprochen" />}</Field>
        </FormDialog>
      )}
    </Section>
  );
}

/* Projektreiter „Aufgaben“ ------------------------------------------------------------------------------------- */

export function ProjectTasksTab({ projectId }: { projectId: string }) {
  const data = useQuery({ queryKey: ['project-tasks', projectId], queryFn: () => api<{ tasks: PlanTask[]; notes: { missed: number; rejected: number }; canPlan: boolean }>(`/projects/${projectId}/tasks`) });
  const d = data.data;
  const open = d?.tasks.filter((t) => t.status !== 'approved') ?? [];
  const done = d?.tasks.filter((t) => t.status === 'approved') ?? [];
  const table = (rows: PlanTask[]) => (
    <Table>
      <thead>
        <tr><Th>KW</Th><Th>Mitarbeiter</Th><Th>Aufgabe</Th><Th className="hidden md:table-cell">Phase</Th><Th num>Fortschritt</Th><Th>Stand</Th></tr>
      </thead>
      <tbody>
        {rows.map((t) => (
          <Tr key={t.id}>
            <Td className="num">{t.weekNo}</Td>
            <Td>{t.employeeName}</Td>
            <Td><span className={cn('border-l-2 pl-1.5', KIND_STYLE[t.kind].bar, KIND_STYLE[t.kind].text)}>{t.text}</span>{t.carriedCount > 0 && <span className="ml-1 text-xs text-red-600">({t.carriedCount}× verschoben)</span>}</Td>
            <Td className="hidden md:table-cell">{t.phaseLabel ?? '–'}</Td>
            <Td num>{t.progressPct} %</Td>
            <Td><Badge variant={t.status === 'approved' ? 'muted' : t.status === 'submitted' ? 'default' : 'outline'}>{t.statusLabel}</Badge></Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
  return (
    <div className="space-y-4">
      <FormError error={data.error} />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span>{open.length} offene, {done.length} freigegebene Aufgaben</span>
        {d && (d.notes.missed > 0 || d.notes.rejected > 0) && (
          <span className="text-muted-foreground">Vermerke: {d.notes.missed} × Wochenziel nicht erreicht, {d.notes.rejected} × abgelehnt</span>
        )}
        <Button asChild size="sm" variant="outline" className="ml-auto">
          <Link to="/projekte/quartalsplan"><PencilIcon /> Im Quartalsplan {d?.canPlan ? 'planen' : 'ansehen'}</Link>
        </Button>
      </div>
      <Section title="Offene Aufgaben">{open.length === 0 ? <EmptyState>Keine offenen Aufgaben.</EmptyState> : table(open)}</Section>
      {done.length > 0 && <Section title="Freigegeben">{table(done)}</Section>}
    </div>
  );
}

