/**
 * 11.1 Arbeit mit der Projektliste: Suche über die Projektfelder, Filter nach OE, Status und Marker,
 * abgeschlossene ein-/ausblenden, persönlicher Projektfilter, Aktionsmenü je Projekt, Mehrfachauswahl
 * zum Löschen, Statuswechsel oder Projektleiterwechsel („Verschieben“, Entscheidung Phase 3).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { CopyIcon, MoreHorizontalIcon, PlusIcon, StarIcon, Trash2Icon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { FilterBar, SearchInput } from '@/components/ui/filters';
import { Checkbox, EmptyState, Field, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/overlays';
import { api } from '@/lib/api';
import { fmtEuro, fmtHours, parseEuro, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { useMe } from '@/lib/session';
import { CLOSED_STATUSES, REJECTION_LABELS, STATUS_LABELS, type ProjectListItem, type ProjectStatus } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';

export function StatusBadge({ status }: { status: ProjectStatus }) {
  const variant = status === 'in_progress' || status === 'commissioned' ? 'default' : CLOSED_STATUSES.includes(status) ? 'muted' : 'outline';
  return <Badge variant={variant}>{STATUS_LABELS[status]}</Badge>;
}

export function ProjectListPage() {
  const me = useMe();
  const projects = useQuery(q.projects);
  const lookups = useQuery(q.projectLookups);
  const org = useQuery({ ...q.org, enabled: me.permissions.includes('org.view') });
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [orgUnitId, setOrgUnitId] = useState('');
  const [status, setStatus] = useState('');
  const [markerId, setMarkerId] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const [onlyMine, setOnlyMine] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<null | 'create' | 'status' | 'manager' | { copy: ProjectListItem }>(null);
  const [bulkResult, setBulkResult] = useState<string | null>(null);

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    // Kundenprojekte zuerst (neueste oben), interne Gemeinkostenprojekte am Ende
    const sorted = [...(projects.data ?? [])].sort((a, b) =>
      a.isOverheadProject !== b.isOverheadProject ? (a.isOverheadProject ? 1 : -1) : b.number.localeCompare(a.number, 'de', { numeric: true }),
    );
    return sorted.filter(
      (p) =>
        (!s || `${p.number} ${p.name} ${p.clientName ?? ''} ${p.manager?.name ?? ''} ${p.manager?.shortcode ?? ''}`.toLowerCase().includes(s)) &&
        (!orgUnitId || p.orgUnitId === orgUnitId) &&
        (!status || p.status === status) &&
        (!markerId || p.markerIds.includes(markerId)) &&
        (showClosed || !CLOSED_STATUSES.includes(p.status)) &&
        (!onlyMine || p.favorite),
    );
  }, [projects.data, search, orgUnitId, status, markerId, showClosed, onlyMine]);

  const canCreate = me.permissions.includes('project.create');
  const canSeeFees = me.permissions.includes('fee.view');
  const toggleFavorite = async (p: ProjectListItem) => {
    await api(`/projects/${p.id}/favorite`, { method: 'PUT', body: { on: !p.favorite } });
    await qc.invalidateQueries({ queryKey: ['projects'] });
  };
  const runBulk = async (body: Record<string, unknown>) => {
    const res = await api<{ results: { id: string; ok: boolean; error?: string }[] }>('/projects/bulk', { method: 'POST', body: { ...body, ids: selected } });
    const failed = res.results.filter((r) => !r.ok);
    const label = (id: string) => projects.data?.find((p) => p.id === id)?.number ?? id;
    setBulkResult(
      failed.length === 0
        ? `${res.results.length} Projekt(e) geändert.`
        : `${res.results.length - failed.length} geändert, ${failed.length} nicht: ${failed.map((f) => `${label(f.id)} (${f.error})`).join('; ')}`,
    );
    setSelected([]);
    await qc.invalidateQueries({ queryKey: ['projects'] });
  };
  const allSelected = rows.length > 0 && rows.every((r) => selected.includes(r.id));

  return (
    <PageBody className="max-w-7xl">
      {canCreate && (
        <HeaderActions>
          <Button size="sm" onClick={() => setDialog('create')}>
            <PlusIcon /> Projekt anlegen
          </Button>
        </HeaderActions>
      )}
      <FilterBar>
        <SearchInput value={search} onChange={setSearch} placeholder="Nummer, Name, Auftraggeber, Projektleiter" className="w-full sm:w-72" />
        {org.data && (
          <Select className="w-auto" value={orgUnitId} onChange={(e) => setOrgUnitId(e.target.value)} aria-label="Organisationseinheit">
            <option value="">alle Einheiten</option>
            {org.data.orgUnits.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        )}
        <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">alle Status</option>
          {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select className="w-auto" value={markerId} onChange={(e) => setMarkerId(e.target.value)} aria-label="Marker">
          <option value="">alle Marker</option>
          {lookups.data?.markers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </Select>
        <Checkbox label="abgeschlossene zeigen" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
        <Checkbox label="nur meine Projekte" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
      </FilterBar>

      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-accent/50 px-3 py-2 text-sm">
          <span className="font-medium"><span className="num">{selected.length}</span> ausgewählt</span>
          <Button size="sm" variant="outline" onClick={() => setDialog('status')}>Status ändern</Button>
          <Button size="sm" variant="outline" onClick={() => setDialog('manager')}>Projektleiter wechseln</Button>
          <Button size="sm" variant="outline" onClick={() => void runBulk({ action: 'delete' })}><Trash2Icon /> Löschen</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Auswahl aufheben</Button>
        </div>
      )}
      {bulkResult && (
        <p className="text-sm text-muted-foreground" role="status">
          {bulkResult}{' '}
          <button type="button" className="underline" onClick={() => setBulkResult(null)}>ok</button>
        </p>
      )}

      {projects.error ? (
        <p className="text-sm text-destructive">{(projects.error as Error).message}</p>
      ) : rows.length === 0 && !projects.isLoading ? (
        <EmptyState>Keine Projekte für diese Auswahl.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th className="w-8">
                <input type="checkbox" className="size-4 accent-[var(--primary)]" aria-label="alle auswählen" checked={allSelected} onChange={(e) => setSelected(e.target.checked ? rows.map((r) => r.id) : [])} />
              </Th>
              <Th className="w-8" />
              <Th>Nummer</Th>
              <Th>Projekt</Th>
              <Th className="hidden lg:table-cell">Auftraggeber</Th>
              <Th className="hidden md:table-cell">Projektleiter</Th>
              <Th className="hidden xl:table-cell">Team</Th>
              <Th>Status</Th>
              {canSeeFees && <Th num className="hidden sm:table-cell">Honorar</Th>}
              <Th num className="hidden sm:table-cell">Planstunden</Th>
              <Th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <Tr key={p.id} className={cn(selected.includes(p.id) && 'bg-accent/40')}>
                <Td>
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--primary)]"
                    aria-label={`${p.number} auswählen`}
                    checked={selected.includes(p.id)}
                    onChange={(e) => setSelected(e.target.checked ? [...selected, p.id] : selected.filter((x) => x !== p.id))}
                  />
                </Td>
                <Td>
                  <button type="button" aria-label={p.favorite ? 'aus meinen Projekten entfernen' : 'zu meinen Projekten'} onClick={() => void toggleFavorite(p)}>
                    <StarIcon className={cn('size-4', p.favorite ? 'fill-amber-400 text-amber-500' : 'text-muted-foreground')} />
                  </button>
                </Td>
                <Td className="num whitespace-nowrap font-medium">
                  <Link to="/projekte/$projectId" params={{ projectId: p.id }} className="hover:underline">{p.number}</Link>
                </Td>
                <Td>
                  <Link to="/projekte/$projectId" params={{ projectId: p.id }} className="hover:underline">{p.name}</Link>
                  {p.isOverheadProject && <Badge variant="muted" className="ml-2">Gemeinkosten</Badge>}
                </Td>
                <Td className="hidden text-muted-foreground lg:table-cell">{p.clientName ?? '—'}</Td>
                <Td className="hidden md:table-cell">{p.manager ? <span title={p.manager.name}>{p.manager.shortcode}</span> : '—'}</Td>
                <Td className="hidden text-muted-foreground xl:table-cell">{p.teamName ?? '—'}</Td>
                <Td><StatusBadge status={p.status} /></Td>
                {canSeeFees && <Td num className="hidden sm:table-cell">{p.agreedFeeCents === null ? '—' : fmtEuro(p.agreedFeeCents)}</Td>}
                <Td num className="hidden sm:table-cell">{fmtHours(p.planMinutes)}</Td>
                <Td>
                  <ProjectActions p={p} onCopy={() => setDialog({ copy: p })} onMessage={setBulkResult} />
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {dialog === 'create' && <CreateProjectDialog onClose={() => setDialog(null)} />}
      {dialog === 'status' && <BulkStatusDialog onClose={() => setDialog(null)} onRun={runBulk} />}
      {dialog === 'manager' && <BulkManagerDialog onClose={() => setDialog(null)} onRun={runBulk} />}
      {dialog && typeof dialog === 'object' && <CopyDialog source={dialog.copy} onClose={() => setDialog(null)} />}
    </PageBody>
  );
}

function ProjectActions({ p, onCopy, onMessage }: { p: ProjectListItem; onCopy: () => void; onMessage: (m: string) => void }) {
  const navigate = useNavigate();
  const del = useApiMutation(() => ({ path: `/projects/${p.id}`, method: 'DELETE' }), [['projects']]);
  const open = (tab: string) => void navigate({ to: '/projekte/$projectId', params: { projectId: p.id }, search: { tab } });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Aktionen für ${p.number}`}>
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => open('phasen')}>Phasen</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => open('budget')}>Budgetierung</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => open('status')}>Status und Fortschritt</DropdownMenuItem>
        <DropdownMenuItem disabled>Projektblatt (Phase 8)</DropdownMenuItem>
        <DropdownMenuItem disabled>Kosten erfassen (Phase 4)</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onCopy}><CopyIcon /> Kopieren</DropdownMenuItem>
        {p.canEdit && (
          <DropdownMenuItem
            onSelect={() => del.mutate(undefined, { onSuccess: () => onMessage(`${p.number} gelöscht.`), onError: (e) => onMessage(`${p.number}: ${e.message}`) })}
            className="text-destructive"
          >
            <Trash2Icon /> Löschen
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CreateProjectDialog({ onClose }: { onClose: () => void }) {
  const lookups = useQuery(q.projectLookups);
  const navigate = useNavigate();
  const lk = lookups.data;
  const [d, setD] = useState({ number: '', name: '', managerEmployeeId: '', managerFrom: today(), clientAddressId: '', isOverheadProject: false, templateId: '', totalFee: '' });
  const number = d.number || lk?.nextNumber || '';
  const save = useApiMutation(() => {
    const fee = d.totalFee.trim() === '' ? 0 : parseEuro(d.totalFee);
    if (fee === null) throw new Error('Honorar in Euro eingeben, z. B. 120.000,00');
    return {
      path: '/projects',
      method: 'POST',
      body: {
        number,
        name: d.name,
        managerEmployeeId: d.managerEmployeeId,
        managerFrom: d.managerFrom,
        clientAddressId: d.clientAddressId || null,
        isOverheadProject: d.isOverheadProject,
        templateId: d.templateId || null,
        totalFeeCents: fee,
      },
    };
  }, [['projects'], ['project-lookups']]);
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Projekt anlegen"
      description="Das Projekt beginnt mit dem Status „Angebotserstellung“. Das Team ergibt sich aus dem Projektleiter (4.1)."
      onSubmit={() => save.mutate(undefined, { onSuccess: (r) => { onClose(); void navigate({ to: '/projekte/$projectId', params: { projectId: (r as { id: string }).id } }); } })}
      pending={save.isPending}
      error={save.error}
      wide
    >
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="Nummer">{(id) => <Input id={id} className="num" required value={number} onChange={(e) => setD({ ...d, number: e.target.value })} />}</Field>
        <Field label="Name" className="sm:col-span-3">{(id) => <Input id={id} required value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />}</Field>
        <Field label="Projektleiter" className="sm:col-span-2">
          {(id) => (
            <Select id={id} required value={d.managerEmployeeId} onChange={(e) => setD({ ...d, managerEmployeeId: e.target.value })}>
              <option value="">bitte wählen</option>
              {lk?.employees.map((e) => <option key={e.id} value={e.id}>{e.shortcode} – {e.name}{e.teamName ? ` (${e.teamName})` : ''}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Projektleiter ab" className="sm:col-span-2">{(id) => <Input id={id} type="date" required value={d.managerFrom} onChange={(e) => setD({ ...d, managerFrom: e.target.value })} />}</Field>
        <Field label="Auftraggeber" className="sm:col-span-4">
          {(id) => (
            <Select id={id} value={d.clientAddressId} onChange={(e) => setD({ ...d, clientAddressId: e.target.value })}>
              <option value="">— (internes Projekt)</option>
              {lk?.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Phasen aus Vorlage" className="sm:col-span-2">
          {(id) => (
            <Select id={id} value={d.templateId} onChange={(e) => setD({ ...d, templateId: e.target.value })}>
              <option value="">keine (später anlegen)</option>
              {lk?.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Honorar gesamt (€)" className="sm:col-span-2" hint="wird nach den Anteilen der Vorlage verteilt">
          {(id) => <Input id={id} className="num" inputMode="decimal" disabled={!d.templateId} value={d.totalFee} onChange={(e) => setD({ ...d, totalFee: e.target.value })} />}
        </Field>
        <Checkbox
          className="sm:col-span-4"
          label="Gemeinkostenprojekt (intern oder Akquise; Stunden nur zum Mitarbeiterkostensatz)"
          checked={d.isOverheadProject}
          onChange={(e) => setD({ ...d, isOverheadProject: e.target.checked })}
        />
      </div>
    </FormDialog>
  );
}

function CopyDialog({ source, onClose }: { source: ProjectListItem; onClose: () => void }) {
  const lookups = useQuery(q.projectLookups);
  const navigate = useNavigate();
  const [name, setName] = useState(`${source.name} (Kopie)`);
  const [number, setNumber] = useState('');
  const save = useApiMutation(() => ({ path: `/projects/${source.id}/copy`, method: 'POST', body: { number: number || lookups.data?.nextNumber, name } }), [['projects'], ['project-lookups']]);
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${source.number} kopieren`}
      description="Kopiert Phasen mit Honorar und Budgetparametern, Regeln, Marker und Messgrößen – ohne Status- und Fortschrittshistorie."
      onSubmit={() => save.mutate(undefined, { onSuccess: (r) => { onClose(); void navigate({ to: '/projekte/$projectId', params: { projectId: (r as { id: string }).id } }); } })}
      pending={save.isPending}
      error={save.error}
    >
      <Field label="Nummer">{(id) => <Input id={id} className="num" placeholder={lookups.data?.nextNumber} value={number} onChange={(e) => setNumber(e.target.value)} />}</Field>
      <Field label="Name">{(id) => <Input id={id} required value={name} onChange={(e) => setName(e.target.value)} />}</Field>
    </FormDialog>
  );
}

function BulkStatusDialog({ onClose, onRun }: { onClose: () => void; onRun: (body: Record<string, unknown>) => Promise<void> }) {
  const [status, setStatus] = useState<ProjectStatus>('paused');
  const [effectiveDate, setDate] = useState(today());
  const [reason, setReason] = useState('');
  const [error, setError] = useState<unknown>(null);
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Status für die Auswahl ändern"
      description="Jedes Projekt wird einzeln geprüft (4.3); nicht mögliche Wechsel werden gemeldet."
      onSubmit={() => onRun({ action: 'status', status, effectiveDate, rejectionReason: reason || null }).then(onClose, setError)}
      error={error}
    >
      <Field label="Neuer Status">
        {(id) => (
          <Select id={id} value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)}>
            {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        )}
      </Field>
      {status === 'rejected' && (
        <Field label="Absagegrund">
          {(id) => (
            <Select id={id} required value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">bitte wählen</option>
              {Object.entries(REJECTION_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          )}
        </Field>
      )}
      <Field label="Datum des Wechsels">{(id) => <Input id={id} type="date" required value={effectiveDate} onChange={(e) => setDate(e.target.value)} />}</Field>
    </FormDialog>
  );
}

function BulkManagerDialog({ onClose, onRun }: { onClose: () => void; onRun: (body: Record<string, unknown>) => Promise<void> }) {
  const lookups = useQuery(q.projectLookups);
  const [employeeId, setEmployeeId] = useState('');
  const [validFrom, setValidFrom] = useState(today());
  const [error, setError] = useState<unknown>(null);
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Projektleiter für die Auswahl wechseln"
      description="Ab dem Datum gehören die Projekte zum Team des neuen Projektleiters; bereits gebuchte Werte bleiben beim bisherigen Team (4.1)."
      onSubmit={() => onRun({ action: 'manager', employeeId, validFrom }).then(onClose, setError)}
      error={error}
    >
      <Field label="Neuer Projektleiter">
        {(id) => (
          <Select id={id} required value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">bitte wählen</option>
            {lookups.data?.employees.map((e) => <option key={e.id} value={e.id}>{e.shortcode} – {e.name}{e.teamName ? ` (${e.teamName})` : ''}</option>)}
          </Select>
        )}
      </Field>
      <Field label="gültig ab">{(id) => <Input id={id} type="date" required value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />}</Field>
    </FormDialog>
  );
}
