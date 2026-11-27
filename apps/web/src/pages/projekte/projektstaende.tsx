/**
 * 9.3 Projektstände: alle Projekte bzw. Phasen tabellarisch oder grafisch mit Summen (Auftragssumme getrennt nach Hauptvertrag
 * und Nachträgen, offene Nachträge, Angebotssumme,
 * Auftragsreserve, abrechenbare Leistungen); Fortschritt direkt editierbar; Ampel kalkulierte vs. geleistete Stunden;
 * aktive Warnungen. Filter nach Marker und persönlichem Projektfilter.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AlertTriangleIcon, ChevronDownIcon, ChevronRightIcon } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Button } from '@/components/ui/button';
import { FilterBar, SearchInput } from '@/components/ui/filters';
import { Checkbox, EmptyState, FormError, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { fmtEuro, fmtPct } from '@/lib/format';
import { q } from '@/lib/queries';
import { STATUS_LABELS, type PhaseFigures, type StatusRow } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';
import { Hours, Money, ProgressInput, TrafficDot } from './controlling-ui';
import { StatusBadge } from './projektliste';

type View = 'table' | 'chart';
type StatusFilter = 'running' | 'offers' | 'all';

const RUNNING = ['commissioned', 'in_progress', 'warranty', 'paused'];
const OFFERS = ['offer_preparation', 'offer_submitted'];

export function ProjectStatusPage() {
  const data = useQuery(q.projectStatus);
  const markers = useQuery(q.markers);
  const [view, setView] = useState<View>('table');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('running');
  const [teamId, setTeamId] = useState('');
  const [markerId, setMarkerId] = useState('');
  const [favorites, setFavorites] = useState(false);
  const [warningsOnly, setWarningsOnly] = useState(false);
  const [overhead, setOverhead] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (data.data?.rows ?? []).filter(
      (r) =>
        (overhead || !r.isOverheadProject) &&
        (status === 'all' || (status === 'running' ? RUNNING.includes(r.status) : OFFERS.includes(r.status))) &&
        (!teamId || r.teamId === teamId) &&
        (!markerId || r.markerIds.includes(markerId)) &&
        (!favorites || r.favorite) &&
        (!warningsOnly || r.warnings.length > 0) &&
        (!s || `${r.number} ${r.name} ${r.clientName ?? ''} ${r.manager ?? ''}`.toLowerCase().includes(s)),
    );
  }, [data.data, search, status, teamId, markerId, favorites, warningsOnly, overhead]);

  const teams = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of data.data?.rows ?? []) if (r.teamId) m.set(r.teamId, r.teamName ?? '');
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [data.data]);

  const toggle = (id: string) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
  };
  const allExpanded = rows.length > 0 && rows.every((r) => expanded.has(r.id));

  return (
    <PageBody className="max-w-none">
      <HeaderActions>
        <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Darstellung">
          {(['table', 'chart'] as const).map((v) => (
            <Button key={v} size="sm" variant={view === v ? 'secondary' : 'ghost'} className="h-7" aria-pressed={view === v} onClick={() => setView(v)}>
              {v === 'table' ? 'Tabelle' : 'Grafik'}
            </Button>
          ))}
        </div>
      </HeaderActions>

      <FilterBar className="gap-2">
        <SearchInput value={search} onChange={setSearch} placeholder="Projekt, Auftraggeber, PL" className="w-full sm:w-64" />
        <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} aria-label="Status">
          <option value="running">laufende Projekte</option>
          <option value="offers">Angebote</option>
          <option value="all">alle Status</option>
        </Select>
        <Select className="w-auto" value={teamId} onChange={(e) => setTeamId(e.target.value)} aria-label="Team">
          <option value="">alle Teams</option>
          {teams.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </Select>
        <Select className="w-auto" value={markerId} onChange={(e) => setMarkerId(e.target.value)} aria-label="Marker">
          <option value="">alle Marker</option>
          {markers.data?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </Select>
        <Checkbox label="persönlicher Filter" checked={favorites} onChange={(e) => setFavorites(e.target.checked)} />
        <Checkbox label="nur mit Warnungen" checked={warningsOnly} onChange={(e) => setWarningsOnly(e.target.checked)} />
        <Checkbox label="Gemeinkostenprojekte" checked={overhead} onChange={(e) => setOverhead(e.target.checked)} />
        {view === 'table' && (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setExpanded(allExpanded ? new Set() : new Set(rows.map((r) => r.id)))}>
            {allExpanded ? 'Phasen zuklappen' : 'Alle Phasen zeigen'}
          </Button>
        )}
      </FilterBar>

      <FormError error={data.error} />
      {data.isLoading ? null : rows.length === 0 ? (
        <EmptyState>Keine Projekte für diese Auswahl.</EmptyState>
      ) : view === 'table' ? (
        <StatusTable rows={rows} expanded={expanded} onToggle={toggle} showOffer={status !== 'running'} />
      ) : (
        <StatusChart rows={rows} />
      )}
      <p className="text-xs text-muted-foreground">
        Ampel: kalkulierte gegen geleistete Stunden (gelb ab {data.data?.options.trafficYellowPct ?? 80} %, rot ab {data.data?.options.trafficRedPct ?? 100} % der Planstunden).
        Kosten sind negativ, Ergebnisse positiv = Gewinn. Abgerechnet = Rechnungen der App netto; abrechenbar = erbrachte Leistung − abgerechnet.
        Fortschritt eingeben und Enter drücken: Das speichert eine neue Meldung mit heutigem Datum.
      </p>
    </PageBody>
  );
}

function sum(rows: StatusRow[], pick: (r: StatusRow) => number | null): number | null {
  const values = rows.map(pick).filter((v): v is number => v !== null);
  return values.length ? values.reduce((s, v) => s + v, 0) : null;
}

function StatusTable({ rows, expanded, onToggle, showOffer }: { rows: StatusRow[]; expanded: Set<string>; onToggle: (id: string) => void; showOffer: boolean }) {
  const totals = {
    order: sum(rows, (r) => r.orderSumCents),
    main: sum(rows, (r) => r.mainOrderCents),
    addenda: sum(rows, (r) => r.addendaOrderCents),
    openAddenda: sum(rows, (r) => r.openAddendaCents),
    offer: sum(rows, (r) => r.offerSumCents),
    plan: sum(rows, (r) => r.totals.planMinutes),
    ist: sum(rows, (r) => r.totals.actualMinutes),
    earned: sum(rows, (r) => r.totals.kpis.earnedValueCents),
    billable: sum(rows, (r) => r.totals.kpis.billableCents),
    reserve: sum(rows, (r) => r.totals.kpis.orderReserveCents),
    costs: sum(rows, (r) => r.totals.kpis.costSumCents),
    result: sum(rows, (r) => r.totals.kpis.resultForecastCents),
  };
  return (
    <Table>
      <thead>
        <tr>
          <Th className="w-8" />
          <Th>Projekt</Th>
          <Th className="hidden lg:table-cell">Status</Th>
          <Th num title="Hauptvertrag + beauftragte Nachträge">Auftrags­summe</Th>
          <Th num className="hidden xl:table-cell" title="Nachtragsangebote versendet, noch nicht entschieden">offene Nachträge</Th>
          {showOffer && <Th num>Angebots­summe</Th>}
          <Th num>Plan h</Th>
          <Th num>Ist h</Th>
          <Th num title="Ist-Stunden in % der Planstunden">Std. %</Th>
          <Th num>Fortschritt</Th>
          <Th num className="hidden md:table-cell">Erbrachte Leistung</Th>
          <Th num className="hidden lg:table-cell">Abrechenbar</Th>
          <Th num className="hidden xl:table-cell">Auftrags­reserve</Th>
          <Th num title="Planstunden − Stundenprognose">Stunden­reserve</Th>
          <Th num className="hidden md:table-cell">Kosten­summe</Th>
          <Th num title="vereinbartes Honorar − Kostenprognose">Ergebnis Prognose</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const open = expanded.has(r.id);
          const editTotal = r.canEdit && r.progressMode === 'total';
          return (
            <Fragment key={r.id}>
              <Tr className="font-medium">
                <Td className="px-1">
                  {r.phases.length > 0 && (
                    <Button size="icon-sm" variant="ghost" aria-label={open ? 'Phasen zuklappen' : 'Phasen zeigen'} aria-expanded={open} onClick={() => onToggle(r.id)}>
                      {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
                    </Button>
                  )}
                </Td>
                <Td className="min-w-64 max-w-80">
                  <Link to="/projekte/$projectId" params={{ projectId: r.id }} search={{ tab: 'controlling' }} className="block truncate hover:underline" title={r.name}>
                    <span className="num mr-2 text-muted-foreground">{r.number}</span>
                    {r.name}
                  </Link>
                  <p className="truncate text-xs font-normal text-muted-foreground">
                    {[r.manager?.split(' – ')[0], r.teamName].filter(Boolean).join(' · ')}
                    <WarningsCell warnings={r.warnings} />
                  </p>
                </Td>
                <Td className="hidden lg:table-cell"><StatusBadge status={r.status} /></Td>
                <Td num>
                  <Money cents={r.orderSumCents} />
                  <OrderSplit main={r.mainOrderCents} addenda={r.addendaOrderCents} />
                </Td>
                <Td num className="hidden xl:table-cell">
                  {r.openAddendaCount > 0 ? (
                    <>
                      <Money cents={r.openAddendaCents} />
                      <span className="block text-xs font-normal text-muted-foreground">{r.openAddendaCount} Nachtrag{r.openAddendaCount > 1 ? 'e' : ''}</span>
                    </>
                  ) : (
                    <Money cents={null} />
                  )}
                </Td>
                {showOffer && <Td num><Money cents={r.offerSumCents} /></Td>}
                <FigureCells f={r.totals} projectId={r.id} editable={editTotal} phaseId={null} />
              </Tr>
              {open &&
                r.phases.map((ph) => (
                  <PhaseRow key={ph.id ?? 'none'} r={r} ph={ph} showOffer={showOffer} />
                ))}
            </Fragment>
          );
        })}
      </tbody>
      <tfoot>
        <tr className="bg-muted/40 font-semibold">
          <Td />
          <Td>Summe ({rows.length} Projekte)</Td>
          <Td className="hidden lg:table-cell" />
          <Td num>
            <Money cents={totals.order} />
            <OrderSplit main={totals.main} addenda={totals.addenda} />
          </Td>
          <Td num className="hidden xl:table-cell"><Money cents={totals.openAddenda} /></Td>
          {showOffer && <Td num><Money cents={totals.offer} /></Td>}
          <Td num><Hours minutes={totals.plan} /></Td>
          <Td num><Hours minutes={totals.ist} /></Td>
          <Td num />
          <Td num />
          <Td num className="hidden md:table-cell"><Money cents={totals.earned} /></Td>
          <Td num className="hidden lg:table-cell"><Money cents={totals.billable} /></Td>
          <Td num className="hidden xl:table-cell"><Money cents={totals.reserve} /></Td>
          <Td num />
          <Td num className="hidden md:table-cell"><Money cents={totals.costs} signed /></Td>
          <Td num><Money cents={totals.result} signed /></Td>
        </tr>
      </tfoot>
    </Table>
  );
}

/** 9.3 Auftragssumme getrennt nach Hauptvertrag und Nachträgen (nur wenn es beauftragte Nachträge gibt) */
function OrderSplit({ main, addenda }: { main: number | null; addenda: number | null }) {
  if (!addenda || main === null) return null;
  return (
    <span className="block text-xs font-normal text-muted-foreground" title="Hauptvertrag / Nachträge">
      HV {fmtEuro(main)} · NT {fmtEuro(addenda)}
    </span>
  );
}

function PhaseRow({ r, ph, showOffer }: { r: StatusRow; ph: PhaseFigures; showOffer: boolean }) {
  const warnings = r.warnings.filter((w) => w.phaseId === ph.id);
  const editable = r.canEdit && ph.isLeaf && ph.id !== null && r.progressMode !== 'total';
  return (
    <Tr className="bg-muted/15 text-[13px]">
      <Td />
      <Td>
        <span style={{ paddingLeft: `${ph.depth * 1}rem` }} className={cn('inline-block', !ph.isLeaf && 'font-medium')}>
          {ph.code && <span className="num mr-1.5 text-muted-foreground">{ph.code}</span>}
          {ph.name}
        </span>
        <WarningsCell warnings={warnings} block />
      </Td>
      <Td className="hidden lg:table-cell" />
      <Td num><Money cents={ph.agreedFeeCents} /></Td>
      <Td num className="hidden xl:table-cell" />
      {showOffer && <Td num />}
      <FigureCells f={ph} projectId={r.id} editable={editable} phaseId={ph.id} />
    </Tr>
  );
}

function FigureCells({ f, projectId, editable, phaseId }: { f: StatusRow['totals'] | PhaseFigures; projectId: string; editable: boolean; phaseId: string | null }) {
  const k = f.kpis;
  return (
    <>
      <Td num><Hours minutes={f.planMinutes} /></Td>
      <Td num>
        <Hours minutes={f.actualMinutes} />
        {f.unratedMinutes > 0 && <span className="ml-1 text-amber-600" title={`${(f.unratedMinutes / 60).toLocaleString('de-DE')} h ohne Satz (erster Monat mit Zeiten)`}>*</span>}
      </Td>
      <Td num>
        <span className="inline-flex items-center justify-end gap-1.5">
          <TrafficDot light={f.light} />
          {fmtPct(k.hoursPct, 0)}
        </span>
      </Td>
      <Td num>{editable ? <ProgressInput projectId={projectId} phaseId={phaseId} value={f.progressPct} /> : fmtPct(f.progressPct)}</Td>
      <Td num className="hidden md:table-cell"><Money cents={k.earnedValueCents} /></Td>
      <Td num className="hidden lg:table-cell"><Money cents={k.billableCents} /></Td>
      <Td num className="hidden xl:table-cell"><Money cents={k.orderReserveCents} /></Td>
      <Td num><Hours minutes={k.hoursReserveMinutes} signed /></Td>
      <Td num className="hidden md:table-cell"><Money cents={k.costSumCents} signed /></Td>
      <Td num><Money cents={k.resultForecastCents} signed /></Td>
    </>
  );
}

function WarningsCell({ warnings, block }: { warnings: StatusRow['warnings']; block?: boolean }) {
  if (warnings.length === 0) return null;
  return (
    <span
      className={cn('inline-flex items-center gap-1 text-xs font-normal text-amber-700 dark:text-amber-400', block ? 'mt-0.5 flex' : 'ml-2')}
      title={warnings.map((w) => `${w.label}: ${w.detail}`).join('\n')}
    >
      <AlertTriangleIcon className="size-3.5" />
      {warnings.length === 1 ? warnings[0]!.label : `${warnings.length} Meldungen`}
    </span>
  );
}

/** Grafik: Fortschritt gegen verbrauchte Stunden je Projekt (gleiche Skala, 100 % markiert). */
function StatusChart({ rows }: { rows: StatusRow[] }) {
  const max = Math.max(100, ...rows.map((r) => Math.max(Number(r.totals.kpis.hoursPct ?? 0), Number(r.totals.progressPct ?? 0))));
  const scale = Math.min(200, Math.ceil(max / 25) * 25);
  const w = (v: string | null) => `${Math.min(100, (Number(v ?? 0) / scale) * 100)}%`;
  return (
    <div className="space-y-3 rounded-md border bg-card p-4">
      <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><span className="inline-block h-2.5 w-4 rounded-sm bg-primary" /> Fortschritt</span>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block h-2.5 w-4 rounded-sm bg-amber-500/80" /> Stunden in % der Planstunden</span>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block h-3 w-px bg-foreground/60" /> 100 %</span>
      </div>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.id} className="grid gap-1 sm:grid-cols-[16rem_1fr_8rem] sm:items-center sm:gap-3">
            <Link to="/projekte/$projectId" params={{ projectId: r.id }} search={{ tab: 'controlling' }} className="truncate text-sm hover:underline">
              <span className="num mr-1.5 text-muted-foreground">{r.number}</span>
              {r.name}
            </Link>
            <div className="relative space-y-1" aria-label={`Fortschritt ${fmtPct(r.totals.progressPct)}, Stunden ${fmtPct(r.totals.kpis.hoursPct, 0)}`}>
              <div className="h-2.5 rounded-sm bg-muted"><div className="h-full rounded-sm bg-primary" style={{ width: w(r.totals.progressPct) }} /></div>
              <div className="h-2.5 rounded-sm bg-muted"><div className={cn('h-full rounded-sm', r.totals.light === 'red' ? 'bg-red-500/80' : 'bg-amber-500/80')} style={{ width: w(r.totals.kpis.hoursPct) }} /></div>
              <div className="absolute inset-y-0 w-px bg-foreground/60" style={{ left: `${(100 / scale) * 100}%` }} />
            </div>
            <p className="num text-right text-sm">
              <Money cents={r.totals.kpis.resultForecastCents} signed />
            </p>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Rechts: Projektergebnis Prognose. Skala bis {scale} %.</p>
      {rows.some((r) => !r.canSeeCosts) && <p className="text-xs text-muted-foreground">Ergebnisse nur mit „Auswertungen sehen“ und „Honorare sehen“.</p>}
      <p className="sr-only">{rows.map((r) => `${r.number}: ${STATUS_LABELS[r.status]}`).join(', ')}</p>
    </div>
  );
}
