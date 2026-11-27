/**
 * 4.1 Projekt mit acht Seiten: Projektdaten, Projektadresse und Auftraggeber, Foto, Projektphasen,
 * Honorar/Stunden (Budgetierung 5.2), Controlling (Kostenstellendetails 9.3), Zeiterfassung (Regeln, Tätigkeiten), Status und Leistungsstand (4.3, 5.5),
 * Messgrößen (und Marker); dazu Honorarberechnung (4.2) und die Rechnungen des Projekts (7.1).
 */
import { VAT_MODE_LABELS, vatModesFor, vatRateFor, type IsoDate } from '@pulse/domain';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { ArrowLeftIcon, EyeOffIcon, ExternalLinkIcon, ImageUpIcon, PlusIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react';
import { useRef, useState } from 'react';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Section, Select, Table, Tabs, TabsContent, TabsList, TabsTrigger, Td, Textarea, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { fmtDate, fmtEuro, fmtHours, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { PRIORITY_LABELS, type ProjectDetail } from '@/lib/types';
import { PageBody } from '@/pages/page-body';
import { StatusBadge } from './projektliste';
import { BudgetTab } from './projekt-budget';
import { ControllingTab } from './projekt-controlling';
import { PhasesTab } from './projekt-phasen';
import { StatusTab } from './projekt-status';
import { FeeTab } from './projekt-honorar';
import { SubcontractTab } from './projekt-nachunternehmer';
import { ProjectInvoicesTab } from './projekt-rechnungen';
import { ProjectRolesSection } from './projekt-beteiligte';
import { ProjectTasksTab } from './quartalsplan';
import { useMe } from '@/lib/session';
import { useModules } from '@/lib/modules';
import { isProjectTabEnabled } from '@pulse/domain';

export const invalidateProject = (id: string) => [['projects', id], ['projects']];

const TABS = ['daten', 'adresse', 'phasen', 'aufgaben', 'honorar', 'budget', 'nachunternehmer', 'controlling', 'zeiterfassung', 'status', 'rechnungen', 'messgroessen', 'foto'] as const;

export function ProjectDetailPage() {
  const { projectId } = useParams({ strict: false }) as { projectId: string };
  const search = useSearch({ strict: false }) as { tab?: string };
  const navigate = useNavigate();
  const project = useQuery(q.project(projectId));
  const me = useMe();
  const modules = useModules();
  // MVP-Zuschnitt: Reiter abgeschalteter Module entfallen
  const on = (t: (typeof TABS)[number]) => isProjectTabEnabled(t, modules);
  const showFees = me.permissions.includes('fee.view') && on('honorar');
  const showInvoices = me.permissions.includes('invoice_out.create') || me.permissions.includes('invoice_out.approve');
  const showSubcontracts = ['subcontract.manage', 'invoice_in.approve', 'invoice_in.approve_large'].some((x) => me.permissions.includes(x as never)) && on('nachunternehmer');
  const requested = TABS.includes(search.tab as (typeof TABS)[number]) ? (search.tab as (typeof TABS)[number]) : 'daten';
  const tab = !on(requested) || (requested === 'honorar' && !showFees) || (requested === 'rechnungen' && !showInvoices) || (requested === 'nachunternehmer' && !showSubcontracts) ? 'daten' : requested;

  if (project.error) {
    return (
      <PageBody>
        <BackLink />
        <p className="text-sm text-destructive">{(project.error as Error).message}</p>
      </PageBody>
    );
  }
  const p = project.data;
  if (!p) return <PageBody><BackLink /></PageBody>;
  return (
    <PageBody className="max-w-7xl">
      <BackLink />
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold tracking-tight">
            <span className="num mr-2 text-muted-foreground">{p.number}</span>
            {p.name}
          </h2>
          <p className="text-sm text-muted-foreground">
            {[p.client?.name, p.manager.current?.name && `PL ${p.manager.current.name}`, p.team?.name, p.orgUnit?.name].filter(Boolean).join(' · ')}
          </p>
        </div>
        {p.isOverheadProject && <Badge variant="muted">Gemeinkostenprojekt</Badge>}
        <StatusBadge status={p.status} />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Kpi label="Vereinbartes Honorar" value={p.totals.agreedFeeCents === null ? '—' : fmtEuro(p.totals.agreedFeeCents)} />
        <Kpi label="Planstunden" value={`${fmtHours(p.totals.planMinutes)} h`} />
        <Kpi label="Fortschritt" value={p.totals.progressPct === null ? '—' : `${Number(p.totals.progressPct).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`} />
        <Kpi label="Erbrachte Leistung" value={p.totals.earnedValueCents === null ? '—' : fmtEuro(p.totals.earnedValueCents)} />
      </div>

      <Tabs value={tab} onValueChange={(t) => void navigate({ to: '.', search: { tab: t }, replace: true })}>
        <TabsList>
          <TabsTrigger value="daten">Projektdaten</TabsTrigger>
          <TabsTrigger value="adresse">Ort und Beteiligte</TabsTrigger>
          <TabsTrigger value="phasen">Phasen</TabsTrigger>
          <TabsTrigger value="aufgaben">Aufgaben</TabsTrigger>
          {showFees && <TabsTrigger value="honorar">Honorarberechnung</TabsTrigger>}
          <TabsTrigger value="budget">Honorar und Budget</TabsTrigger>
          {showSubcontracts && <TabsTrigger value="nachunternehmer">Nachunternehmer</TabsTrigger>}
          {on('controlling') && <TabsTrigger value="controlling">Controlling</TabsTrigger>}
          {on('zeiterfassung') && <TabsTrigger value="zeiterfassung">Zeiterfassung</TabsTrigger>}
          <TabsTrigger value="status">Status und Leistungsstand</TabsTrigger>
          {showInvoices && <TabsTrigger value="rechnungen">Rechnungen</TabsTrigger>}
          {on('messgroessen') && <TabsTrigger value="messgroessen">Messgrößen und Marker</TabsTrigger>}
          {on('foto') && <TabsTrigger value="foto">Foto</TabsTrigger>}
        </TabsList>
        <TabsContent value="daten"><DataTab p={p} /></TabsContent>
        <TabsContent value="adresse"><AddressTab p={p} /></TabsContent>
        <TabsContent value="phasen"><PhasesTab p={p} /></TabsContent>
        <TabsContent value="aufgaben"><ProjectTasksTab projectId={p.id} /></TabsContent>
        {showFees && <TabsContent value="honorar"><FeeTab p={p} /></TabsContent>}
        <TabsContent value="budget"><BudgetTab p={p} /></TabsContent>
        {showSubcontracts && <TabsContent value="nachunternehmer"><SubcontractTab p={p} /></TabsContent>}
        {on('controlling') && <TabsContent value="controlling"><ControllingTab p={p} /></TabsContent>}
        {on('zeiterfassung') && <TabsContent value="zeiterfassung"><TimeTab p={p} /></TabsContent>}
        <TabsContent value="status"><StatusTab p={p} /></TabsContent>
        {showInvoices && <TabsContent value="rechnungen"><ProjectInvoicesTab p={p} /></TabsContent>}
        {on('messgroessen') && <TabsContent value="messgroessen"><MeasuresTab p={p} /></TabsContent>}
        {on('foto') && <TabsContent value="foto"><PhotoTab p={p} /></TabsContent>}
      </Tabs>
    </PageBody>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-card px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="num text-lg font-semibold">{value}</p>
    </div>
  );
}

function BackLink() {
  return (
    <Link to="/projekte" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeftIcon className="size-4" /> Projektliste
    </Link>
  );
}

/** Formular für einfache Projektfelder (PATCH /projects/:id). */
function useProjectForm<T extends Record<string, unknown>>(p: ProjectDetail, initial: T) {
  const [d, setD] = useState(initial);
  const save = useApiMutation(() => ({ path: `/projects/${p.id}`, method: 'PATCH', body: d }), invalidateProject(p.id));
  return { d, setD, save };
}

function DataTab({ p }: { p: ProjectDetail }) {
  const lookups = useQuery(q.projectLookups);
  const { d, setD, save } = useProjectForm(p, {
    number: p.number,
    name: p.name,
    constructionProject: p.constructionProject,
    startDate: p.startDate,
    endDate: p.endDate,
    contractType: p.contractType,
    folderUrl: p.folderUrl,
    priority: p.priority,
    isOverheadProject: p.isOverheadProject,
    vatRatePct: Number(p.vatRatePct).toLocaleString('de-DE'),
    vatMode: p.vatMode,
    vatCountry: p.vatCountry,
    notes: p.notes,
  });
  const [pmOpen, setPmOpen] = useState(false);
  const vat = useQuery(q.vatRates);
  const country = d.vatCountry ?? vat.data?.tenantCountry ?? 'DE';
  const [pm, setPm] = useState({ employeeId: '', validFrom: today() });
  const changePm = useApiMutation(() => ({ path: `/projects/${p.id}/managers`, method: 'POST', body: pm }), invalidateProject(p.id));
  const edit = p.access.canEdit;
  const txt = (k: keyof typeof d, label: string, cls = '', type = 'text') => (
    <Field label={label} className={cls}>
      {(id) => <Input id={id} type={type} disabled={!edit} value={(d[k] as string | null) ?? ''} onChange={(e) => setD({ ...d, [k]: type === 'date' ? e.target.value || null : e.target.value })} />}
    </Field>
  );
  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_20rem]">
      <form className="grid gap-4 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {txt('number', 'Nummer')}
        {txt('name', 'Name', 'sm:col-span-3')}
        {txt('constructionProject', 'Bauvorhaben', 'sm:col-span-4')}
        {txt('startDate', 'Laufzeit von', '', 'date')}
        {txt('endDate', 'bis', '', 'date')}
        {txt('contractType', 'Vertragsart', 'sm:col-span-2')}
        <Field label="Umsatzsteuer" hint={`Satz nach Leistungszeitraum aus der zentralen Tabelle (7.1), Land ${country}`}>
          {(id) => (
            <Select
              id={id}
              disabled={!edit}
              value={d.vatMode}
              onChange={(e) => setD({ ...d, vatMode: e.target.value as typeof d.vatMode })}
            >
              {vatModesFor(vat.data?.rates ?? [], country).map((m) => (
                <option key={m} value={m}>
                  {VAT_MODE_LABELS[m]}
                  {m !== 'manual' && m !== 'zero' && vat.data ? ` (${Number(vatRateFor(vat.data.rates, m, today() as IsoDate, '0', country)).toLocaleString('de-DE')} %)` : ''}
                </option>
              ))}
              {/* bisher gewählte Art, die es im Land nicht gibt, bleibt sichtbar */}
              {vat.data && !vatModesFor(vat.data.rates, country).includes(d.vatMode) && <option value={d.vatMode}>{VAT_MODE_LABELS[d.vatMode]} (im Land nicht vorhanden)</option>}
            </Select>
          )}
        </Field>
        <Field label="USt-Land" hint={`leer = Sitzland der Firma (${vat.data?.tenantCountry ?? '…'})`}>
          {(id) => (
            <Select id={id} disabled={!edit} value={d.vatCountry ?? ''} onChange={(e) => setD({ ...d, vatCountry: e.target.value || null })}>
              <option value="">Sitzland ({vat.data?.tenantCountry ?? '…'})</option>
              {[...new Set((vat.data?.rates ?? []).map((r) => r.country))].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {d.vatMode === 'manual' && (
          <Field label="fester Satz %">
            {(id) => <Input id={id} className="num" inputMode="decimal" disabled={!edit} value={d.vatRatePct} onChange={(e) => setD({ ...d, vatRatePct: e.target.value })} />}
          </Field>
        )}
        <Field label="Projektordner (Link)" className="sm:col-span-3" hint="Ablage im Cloud-Speicher, z. B. SharePoint (4.1)">
          {(id) => <Input id={id} type="url" disabled={!edit} value={d.folderUrl ?? ''} onChange={(e) => setD({ ...d, folderUrl: e.target.value })} />}
        </Field>
        <Field label="Priorität">
          {(id) => (
            <Select id={id} disabled={!edit} value={d.priority} onChange={(e) => setD({ ...d, priority: e.target.value as typeof d.priority })}>
              {Object.entries(PRIORITY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          )}
        </Field>
        <Checkbox
          className="sm:col-span-4"
          label="Gemeinkostenprojekt (intern/Akquise; entfällt mit der Beauftragung, 4.3)"
          disabled={!edit || p.commissioned}
          checked={d.isOverheadProject}
          onChange={(e) => setD({ ...d, isOverheadProject: e.target.checked })}
        />
        <Field label="Notizen" className="sm:col-span-4">
          {(id) => <Textarea id={id} disabled={!edit} value={d.notes ?? ''} onChange={(e) => setD({ ...d, notes: e.target.value })} />}
        </Field>
        {p.folderUrl && (
          <a href={p.folderUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-sm text-primary hover:underline sm:col-span-4">
            <ExternalLinkIcon className="size-4" /> Projektordner öffnen
          </a>
        )}
        {edit && (
          <div className="flex items-center gap-3 sm:col-span-4">
            <Button type="submit" disabled={save.isPending}>Speichern</Button>
            {save.isSuccess && <span className="text-sm text-muted-foreground">Gespeichert.</span>}
            <FormError error={save.error} />
          </div>
        )}
      </form>
      <Card className="h-fit">
        <CardHeader>
          <CardTitle className="text-sm">Projektleiter (gültig ab)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <ul className="space-y-1">
            {[...p.manager.history].reverse().map((m) => (
              <li key={m.id} className="flex items-center gap-2">
                <span className="num text-xs text-muted-foreground">ab {fmtDate(m.validFrom)}</span>
                <span>{m.name}</span>
                {m.employeeId === p.manager.current?.employeeId && <Badge>aktuell</Badge>}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            Team <strong>{p.team?.name ?? '—'}</strong>, Organisationseinheit <strong>{p.orgUnit?.name ?? '—'}</strong>. Wechselt der Projektleiter oder dessen Team, gehört das Projekt ab diesem Datum zum neuen Team (4.1).
          </p>
          {edit && <Button size="sm" variant="outline" onClick={() => setPmOpen(true)}>Projektleiter wechseln</Button>}
        </CardContent>
        <FormDialog open={pmOpen} onOpenChange={setPmOpen} title="Projektleiter wechseln" onSubmit={() => changePm.mutate(undefined, { onSuccess: () => setPmOpen(false) })} pending={changePm.isPending} error={changePm.error}>
          <Field label="Neuer Projektleiter">
            {(id) => (
              <Select id={id} required value={pm.employeeId} onChange={(e) => setPm({ ...pm, employeeId: e.target.value })}>
                <option value="">bitte wählen</option>
                {lookups.data?.employees.map((e) => <option key={e.id} value={e.id}>{e.shortcode} – {e.name}{e.teamName ? ` (${e.teamName})` : ''}</option>)}
              </Select>
            )}
          </Field>
          <Field label="gültig ab">{(id) => <Input id={id} type="date" required value={pm.validFrom} onChange={(e) => setPm({ ...pm, validFrom: e.target.value })} />}</Field>
        </FormDialog>
      </Card>
    </div>
  );
}

function AddressTab({ p }: { p: ProjectDetail }) {
  const lookups = useQuery(q.projectLookups);
  const { d, setD, save } = useProjectForm(p, {
    siteStreet: p.siteStreet,
    sitePostalCode: p.sitePostalCode,
    siteCity: p.siteCity,
    siteCountry: p.siteCountry,
    clientAddressId: p.clientAddressId,
    clientContactId: p.clientContactId,
    salutationOverride: p.salutationOverride,
  });
  const client = useQuery({ ...q.address(d.clientAddressId ?? ''), enabled: !!d.clientAddressId });
  const edit = p.access.canEdit;
  return (
    <div className="grid max-w-4xl gap-6">
    <form className="grid max-w-3xl gap-6" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <Section title="Projektadresse (Baustelle)">
        <div className="grid gap-4 sm:grid-cols-6">
          <Field label="Straße" className="sm:col-span-6">{(id) => <Input id={id} disabled={!edit} value={d.siteStreet ?? ''} onChange={(e) => setD({ ...d, siteStreet: e.target.value })} />}</Field>
          <Field label="PLZ" className="sm:col-span-2">{(id) => <Input id={id} disabled={!edit} value={d.sitePostalCode ?? ''} onChange={(e) => setD({ ...d, sitePostalCode: e.target.value })} />}</Field>
          <Field label="Ort" className="sm:col-span-3">{(id) => <Input id={id} disabled={!edit} value={d.siteCity ?? ''} onChange={(e) => setD({ ...d, siteCity: e.target.value })} />}</Field>
          <Field label="Land">{(id) => <Input id={id} disabled={!edit} maxLength={2} value={d.siteCountry ?? ''} onChange={(e) => setD({ ...d, siteCountry: e.target.value.toUpperCase() })} />}</Field>
        </div>
      </Section>
      <Section title="Auftraggeber (aus der Adressdatenbank)">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Auftraggeber">
            {(id) => (
              <Select id={id} disabled={!edit} value={d.clientAddressId ?? ''} onChange={(e) => setD({ ...d, clientAddressId: e.target.value || null, clientContactId: null })}>
                <option value="">—</option>
                {lookups.data?.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Ansprechpartner">
            {(id) => (
              <Select id={id} disabled={!edit || !d.clientAddressId} value={d.clientContactId ?? ''} onChange={(e) => setD({ ...d, clientContactId: e.target.value || null })}>
                <option value="">—</option>
                {client.data?.contacts.map((c) => <option key={c.id} value={c.id}>{[c.firstName, c.lastName].filter(Boolean).join(' ')}{c.function ? ` (${c.function})` : ''}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Anredeformel für Angebote und Rechnungen" className="sm:col-span-2" hint={`Ohne Eingabe gilt die des Auftraggebers: ${client.data?.salutation ?? '—'}`}>
            {(id) => <Input id={id} disabled={!edit} value={d.salutationOverride ?? ''} onChange={(e) => setD({ ...d, salutationOverride: e.target.value })} />}
          </Field>
        </div>
      </Section>
      {edit && (
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={save.isPending}>Speichern</Button>
          {save.isSuccess && <span className="text-sm text-muted-foreground">Gespeichert.</span>}
          <FormError error={save.error} />
        </div>
      )}
    </form>
    <ProjectRolesSection projectId={p.id} clientName={p.client?.name ?? null} />
    </div>
  );
}

function TimeTab({ p }: { p: ProjectDetail }) {
  const { d, setD, save } = useProjectForm(p, { timeBookingRule: p.timeBookingRule, remarkRequired: p.remarkRequired });
  const acts = useQuery(q.projectActivities(p.id));
  const [name, setName] = useState('');
  const keys = [['projects', p.id, 'activities']];
  const add = useApiMutation((body: Record<string, string>) => ({ path: `/projects/${p.id}/activities`, method: 'POST', body }), keys);
  const del = useApiMutation((aid: string) => ({ path: `/projects/${p.id}/activities/${aid}`, method: 'DELETE' }), keys);
  const edit = p.access.canEdit;
  const hidden = acts.data?.level.filter((a) => a.hidesActivityId) ?? [];
  const own = acts.data?.level.filter((a) => !a.hidesActivityId) ?? [];
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Section title="Regeln für die Zeiterfassung (6.1)">
          <Field label="Erfassung" hint="Die Spalte „Aktiv“ der Phase greift zusätzlich (5.1.1). Geprüft wird ab Phase 4.">
            {(id) => (
              <Select id={id} disabled={!edit} value={d.timeBookingRule} onChange={(e) => setD({ ...d, timeBookingRule: e.target.value as typeof d.timeBookingRule })}>
                <option value="project_and_phase">auf Projekt und Phasen</option>
                <option value="phase_required">nur auf Phasen (Phase ist Pflicht)</option>
                <option value="locked">gesperrt</option>
              </Select>
            )}
          </Field>
          <Checkbox label="Bemerkung ist Pflicht" disabled={!edit} checked={d.remarkRequired} onChange={(e) => setD({ ...d, remarkRequired: e.target.checked })} />
          {edit && (
            <div className="flex items-center gap-3">
              <Button type="submit" size="sm" disabled={save.isPending}>Speichern</Button>
              <FormError error={save.error} />
            </div>
          )}
        </Section>
      </form>
      <Section title="Tätigkeitsliste (global → OE → Projekt)">
        <ul className="divide-y rounded-md border text-sm">
          {acts.data?.inherited.map((a) => (
            <li key={a.id} className="flex items-center px-3 py-1.5">
              <span className="flex-1">{a.name}</span>
              <span className="mr-2 text-xs text-muted-foreground">geerbt</span>
              {edit && <Button variant="ghost" size="sm" onClick={() => add.mutate({ hidesActivityId: a.id })}><EyeOffIcon /> ausblenden</Button>}
            </li>
          ))}
          {hidden.map((a) => (
            <li key={a.id} className="flex items-center px-3 py-1.5 text-muted-foreground">
              <span className="flex-1 line-through">{acts.data?.inherited.find((x) => x.id === a.hidesActivityId)?.name ?? 'ausgeblendete Tätigkeit'}</span>
              {edit && <Button variant="ghost" size="sm" onClick={() => del.mutate(a.id)}><RotateCcwIcon /> einblenden</Button>}
            </li>
          ))}
          {own.map((a) => (
            <li key={a.id} className="flex items-center px-3 py-1.5">
              <span className="flex-1">{a.name}</span>
              <Badge variant="outline" className="mr-2">Projekt</Badge>
              {edit && <Button variant="ghost" size="icon-sm" aria-label={`${a.name} entfernen`} onClick={() => del.mutate(a.id)}><Trash2Icon /></Button>}
            </li>
          ))}
        </ul>
        {edit && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate({ name }, { onSuccess: () => setName('') }); }}>
            <Input placeholder="Tätigkeit nur für dieses Projekt" value={name} onChange={(e) => setName(e.target.value)} aria-label="Neue Tätigkeit" />
            <Button type="submit" disabled={!name.trim()}><PlusIcon /> Hinzufügen</Button>
          </form>
        )}
        <FormError error={add.error ?? del.error} />
      </Section>
    </div>
  );
}

function MeasuresTab({ p }: { p: ProjectDetail }) {
  const lookups = useQuery(q.projectLookups);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(p.measures.map((m) => [m.key, m.value.replace('.', ',')])));
  const [markerIds, setMarkerIds] = useState(p.markerIds);
  const saveMeasures = useApiMutation(() => {
    const out: Record<string, number | null> = {};
    for (const [k, v] of Object.entries(values)) {
      if (v.trim() === '') out[k] = null;
      else {
        const n = Number(v.replace(/\./g, '').replace(',', '.'));
        if (Number.isNaN(n) || n < 0) throw new Error('Messgrößen als positive Zahl eingeben.');
        out[k] = n;
      }
    }
    return { path: `/projects/${p.id}/measures`, method: 'PUT', body: { values: out } };
  }, invalidateProject(p.id));
  const saveMarkers = useApiMutation(() => ({ path: `/projects/${p.id}/markers`, method: 'PUT', body: { ids: markerIds } }), invalidateProject(p.id));
  const edit = p.access.canEdit;
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <Section title="Messgrößen (für Aufwandsvergleiche, 8.4)">
        <Table>
          <tbody>
            {lookups.data?.measureTypes.map((m) => (
              <Tr key={m.key}>
                <Td>{m.name}</Td>
                <Td className="w-40">
                  <Input className="num text-right" inputMode="decimal" disabled={!edit} aria-label={m.name} value={values[m.key] ?? ''} onChange={(e) => setValues({ ...values, [m.key]: e.target.value })} />
                </Td>
                <Td className="num w-12 text-muted-foreground">{m.unit}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
        {edit && (
          <div className="flex items-center gap-3">
            <Button size="sm" onClick={() => saveMeasures.mutate()} disabled={saveMeasures.isPending}>Speichern</Button>
            <FormError error={saveMeasures.error} />
          </div>
        )}
      </Section>
      <Section title="Marker des Projekts">
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {lookups.data?.markers.map((m) => (
            <Checkbox
              key={m.id}
              disabled={!edit}
              label={<span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: m.color }} />{m.name}</span>}
              checked={markerIds.includes(m.id)}
              onChange={(e) => setMarkerIds(e.target.checked ? [...markerIds, m.id] : markerIds.filter((x) => x !== m.id))}
            />
          ))}
          {lookups.data?.markers.length === 0 && <EmptyState>Keine Marker angelegt (Stammdaten → Vorlagen).</EmptyState>}
        </div>
        {edit && (
          <div className="flex items-center gap-3">
            <Button size="sm" onClick={() => saveMarkers.mutate()} disabled={saveMarkers.isPending}>Speichern</Button>
            <FormError error={saveMarkers.error} />
          </div>
        )}
        <p className="text-xs text-muted-foreground">Marker an Phasen vergeben Sie im Reiter „Phasen“, auch für viele Phasen auf einmal.</p>
      </Section>
    </div>
  );
}

async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 960 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  let quality = 0.85;
  let url = canvas.toDataURL('image/jpeg', quality);
  while (url.length > 380_000 && quality > 0.4) {
    quality -= 0.1;
    url = canvas.toDataURL('image/jpeg', quality);
  }
  return url;
}

function PhotoTab({ p }: { p: ProjectDetail }) {
  const input = useRef<HTMLInputElement>(null);
  const save = useApiMutation((photo: string | null) => ({ path: `/projects/${p.id}/photo`, method: 'PUT', body: { photo } }), invalidateProject(p.id));
  return (
    <div className="space-y-3">
      {p.photo ? <img src={p.photo} alt={`Projektbild ${p.name}`} className="max-h-96 rounded-md border object-contain" /> : <EmptyState>Kein Projektbild.</EmptyState>}
      {p.access.canEdit && (
        <div className="flex gap-2">
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) save.mutate(await shrink(file));
              e.target.value = '';
            }}
          />
          <Button variant="outline" size="sm" onClick={() => input.current?.click()}><ImageUpIcon /> Bild hochladen</Button>
          {p.photo && <Button variant="ghost" size="sm" onClick={() => save.mutate(null)}>Entfernen</Button>}
        </div>
      )}
      <FormError error={save.error} />
    </div>
  );
}

