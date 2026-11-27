/**
 * 4.2 Honorarberechnung im Projekt (Spec-Update 25.11.2026, Stufe 2a): Ansätze (Hauptvertrag, Varianten, Nachträge 4.3)
 * mit HOAI-2021-Leistungsbildern nach der Anleitung Honorarmodul – Rubriken je Leistungsbild, Positionen, Rundung,
 * Live-Vorschau mit dem Rechenkern aus @pulse/domain (Modus Angebot/Rechnung), automatisches Speichern; Kostenquellen
 * nach DIN 276:2018 je Projekt (4.2.2); Honorarzuordnung (5.1.2); Angebotsbeleg als Druckansicht (4.2.3).
 */
import { DIN276_2018, mergeCatalog, type ComputeResult, type CostSourceLike, type FeeCatalog, type Hint } from '@pulse/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowDownIcon, ArrowUpIcon, CopyIcon, PlusIcon, PrinterIcon, Trash2Icon } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { fmtDate, fmtEuro, today } from '@/lib/format';
import type { ProjectDetail } from '@/lib/types';
import { uuidv7 } from '@/lib/uuid';
import { OFFER_BADGE, offerStatusText, type OfferDoc } from './angebot-beleg';
import { cn } from '@/lib/utils';
import {
  computeLocal,
  ItemList,
  itemFromRow,
  MoneyInput,
  newService,
  NumInput,
  ServiceEditor,
  serviceFromRow,
  type FeeRow,
  type ItemDraft,
  type Profile,
  type ServiceDraft,
  type SourceView,
} from './fee-editor';

type AddendumStatus = 'draft' | 'sent' | 'commissioned' | 'rejected' | 'withdrawn';
type RetentionMode = 'none' | 'cumulative' | 'invoice' | 'flat';
type Stage = 'estimate' | 'calculation' | 'tender' | 'final';

interface Calc {
  id: string;
  name: string;
  basis: 'hoai2021' | 'free';
  vatRatePct: string;
  retentionPct: string;
  retentionMode: RetentionMode;
  retentionFlatCents: number;
  kind: 'main' | 'addendum';
  number: string | null;
  status: AddendumStatus | null;
  statusLabel: string | null;
  reason: string | null;
  offeredOn: string | null;
  acceptedOn: string | null;
  mappingMode: 'none' | 'auto';
  distributeSurcharges: boolean;
  roundingStepCents: number | null;
  roundingTargetCents: number | null;
  /** 7.1 offene Beträge aus Vorrechnungen in Folgerechnungen erneut ausweisen */
  carryOpenItems: boolean;
  /** 2.4 „Auftrag fest“: beim Beauftragen festgehaltene Katalogwerte */
  catalogSnapshot: FeeCatalog | null;
  rows: FeeRow[];
  result: ComputeResult & { retentionCents: number };
  mapping: { key: string; parentKey: string | null; code: string | null; name: string; amountCents: number; phaseAmountCents: number | null }[];
  mappingPending: boolean;
}

interface SourceLine {
  code: string;
  label: string | null;
  amountCents: number;
  qty: string | null;
  unit: string | null;
  unitPriceCents: number | null;
  mvbCents: number;
}

interface Fees {
  project: { id: string; number: string; name: string; vatRatePct: string; commissioned: boolean; consumer: boolean };
  canEdit: boolean;
  retentionModes: Record<RetentionMode, string>;
  addendumReasons: Record<string, string>;
  calculations: Calc[];
  sources: (SourceView & { note: string | null; dinVersion: string; lines: SourceLine[] })[];
  relevantSourceId: string | null;
  catalog: FeeCatalog;
}

type Run = (fn: () => Promise<unknown>) => Promise<boolean>;

export function FeeTab({ p }: { p: ProjectDetail }) {
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['fees', p.id], queryFn: () => api<Fees>(`/projects/${p.id}/fees`) });
  const profiles = useQuery({ queryKey: ['hoai-profiles'], queryFn: () => api<Profile[]>('/hoai/profiles'), staleTime: Infinity });
  const offers = useQuery({ queryKey: ['offer-documents', 'project', p.id], queryFn: () => api<{ offers: OfferDoc[] }>(`/projects/${p.id}/offer-documents`) });
  const [error, setError] = useState<unknown>(null);
  const refresh = () => Promise.all([['fees', p.id], ['projects', p.id], ['projects'], ['offers'], ['controlling']].map((k) => qc.invalidateQueries({ queryKey: k })));
  const run: Run = async (fn) => {
    setError(null);
    try {
      await fn();
      await refresh();
      return true;
    } catch (e) {
      setError(e);
      return false;
    }
  };
  const d = data.data;
  if (!d || !profiles.data) return <FormError error={data.error ?? profiles.error} />;
  return (
    <div className="space-y-8">
      <FormError error={error} />
      {d.calculations.length === 0 && <EmptyState>Noch keine Honorarberechnung. Ohne Ansatz wird das Honorar von Hand an den Phasen gepflegt (Zuordnung „keine“).</EmptyState>}
      {d.calculations.map((c) => (
        <CalcCard key={`${c.id}-${c.status}`} c={c} fees={d} profiles={profiles.data} run={run} offers={(offers.data?.offers ?? []).filter((o) => o.calculationId === c.id)} />
      ))}
      {d.canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void run(() => api(`/projects/${p.id}/fees`, { method: 'POST', body: {} }))}>
            <PlusIcon /> {d.calculations.length ? 'Weiteren Ansatz anlegen (Variante, Teilauftrag)' : 'Honorarberechnung anlegen'}
          </Button>
          {(d.project.commissioned || d.calculations.some((c) => c.kind === 'main')) && (
            <Button variant="outline" onClick={() => void run(() => api(`/projects/${p.id}/fees`, { method: 'POST', body: { kind: 'addendum' } }))}>
              <PlusIcon /> Nachtrag anlegen (4.3)
            </Button>
          )}
        </div>
      )}
      <CostSources fees={d} run={run} />
    </div>
  );
}

/* Ansatz --------------------------------------------------------------------------------------------------- */

interface Meta {
  name: string;
  vatRatePct: string | null;
  retentionMode: RetentionMode;
  retentionPct: string | null;
  retentionFlatCents: number | null;
  mappingMode: 'none' | 'auto';
  distributeSurcharges: boolean;
  reason: string;
  roundingStepCents: number | null;
  roundingTargetCents: number | null;
  carryOpenItems: boolean;
}

const ROUNDING_STEPS = [
  [null, 'keine'],
  [100, 'auf 1 €'],
  [1_000, 'auf 10 €'],
  [5_000, 'auf 50 €'],
  [10_000, 'auf 100 €'],
] as const;

/** erbrachte Anteile je Phase aus dem Server-Ergebnis (Leistungsstand 5.5) – damit rechnet die Vorschau im Modus Rechnung */
function deliveredShares(r: ComputeResult): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of r.lines) if ((l.kind === 'phase' || l.kind === 'extra_phase') && l.agreedCents) out[l.key] = (l.deliveredCents / l.agreedCents) * 100;
  return out;
}

function retentionOf(meta: Meta, grossCents: number) {
  if (meta.retentionMode === 'none') return 0;
  if (meta.retentionMode === 'flat') return Math.min(meta.retentionFlatCents ?? 0, grossCents);
  return Math.round((grossCents * Number(meta.retentionPct ?? 0)) / 100);
}

function CalcCard({ c, fees, profiles, run, offers }: { c: Calc; fees: Fees; profiles: Profile[]; run: Run; offers: OfferDoc[] }) {
  const qc = useQueryClient();
  const isAddendum = c.kind === 'addendum';
  // beauftragter Nachtrag: Honorar festgeschrieben (Änderungen als neuer Nachtrag)
  const frozen = isAddendum && c.status === 'commissioned';
  const edit = fees.canEdit && !frozen;
  const initial = useMemo(
    () => ({
      meta: {
        name: c.name,
        vatRatePct: c.vatRatePct,
        retentionMode: c.retentionMode,
        retentionPct: c.retentionPct,
        retentionFlatCents: c.retentionFlatCents,
        mappingMode: c.mappingMode,
        distributeSurcharges: c.distributeSurcharges,
        reason: c.reason ?? 'planning_change',
        roundingStepCents: c.roundingStepCents,
        roundingTargetCents: c.roundingTargetCents,
        carryOpenItems: c.carryOpenItems,
      } satisfies Meta,
      services: c.rows.filter((r) => r.kind === 'hoai').map(serviceFromRow),
      items: c.rows.filter((r) => r.kind !== 'hoai').map(itemFromRow),
    }),
    // nur beim ersten Aufbau – danach ist der lokale Stand führend (automatisches Speichern)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [meta, setMeta] = useState<Meta>(initial.meta);
  const [services, setServices] = useState<ServiceDraft[]>(initial.services);
  const [items, setItems] = useState<ItemDraft[]>(initial.items);
  const [selected, setSelected] = useState<string | null>(initial.services[0]?.id ?? null);
  const [mode, setMode] = useState<'offer' | 'invoice'>('offer');
  const [addKey, setAddKey] = useState('gebaeude');
  const [statusTo, setStatusTo] = useState<{ status: AddendumStatus; label: string; date: string } | null>(null);

  /* automatisches Speichern (Kopfdaten per PATCH, Inhalt per PUT) */
  const metaJson = JSON.stringify(meta);
  const contentJson = JSON.stringify({ services, items });
  const saved = useRef({ meta: JSON.stringify(initial.meta), content: JSON.stringify({ services: initial.services, items: initial.items }) });
  const [saveState, setSaveState] = useState<{ busy: boolean; error: unknown }>({ busy: false, error: null });
  const dirty = metaJson !== saved.current.meta || contentJson !== saved.current.content;
  useEffect(() => {
    if (!edit || !dirty) return;
    const t = setTimeout(async () => {
      setSaveState({ busy: true, error: null });
      try {
        if (metaJson !== saved.current.meta) {
          await api(`/fee-calculations/${c.id}`, {
            method: 'PATCH',
            body: {
              name: meta.name,
              vatRatePct: meta.vatRatePct ?? '0',
              retentionMode: meta.retentionMode,
              retentionPct: meta.retentionPct ?? '0',
              retentionFlatCents: meta.retentionFlatCents ?? 0,
              ...(isAddendum ? { reason: meta.reason } : { mappingMode: meta.mappingMode }),
              distributeSurcharges: meta.distributeSurcharges,
              roundingStepCents: meta.roundingStepCents,
              roundingTargetCents: meta.roundingTargetCents,
              carryOpenItems: meta.carryOpenItems,
            },
          });
          saved.current.meta = metaJson;
        }
        if (contentJson !== saved.current.content) {
          // gelöschte Kostenquelle → maßgebliche Quelle
          const known = new Set(fees.sources.map((x) => x.id));
          await api(`/fee-calculations/${c.id}/content`, { method: 'PUT', body: { services: services.map((s) => ({ ...s, costSourceId: s.costSourceId && known.has(s.costSourceId) ? s.costSourceId : null })), items } });
          saved.current.content = contentJson;
        }
        setSaveState({ busy: false, error: null });
        void qc.invalidateQueries({ queryKey: ['fees', fees.project.id] });
      } catch (e) {
        setSaveState({ busy: false, error: e });
      }
    }, 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metaJson, contentJson, edit]);

  /* Live-Vorschau mit demselben Rechenkern */
  const sources = fees.sources as unknown as CostSourceLike[];
  const delivered = useMemo(() => deliveredShares(c.result), [c.result]);
  const catalog = useMemo(() => (c.catalogSnapshot ? mergeCatalog(fees.catalog, c.catalogSnapshot) : fees.catalog), [fees.catalog, c.catalogSnapshot]);
  const rounding = { stepCents: meta.roundingStepCents, targetNetCents: meta.roundingTargetCents };
  const local = useMemo(() => computeLocal(services, items, sources, meta.vatRatePct ?? '0', rounding, mode, delivered, catalog), [contentJson, fees.sources, meta.vatRatePct, meta.roundingStepCents, meta.roundingTargetCents, mode, delivered, catalog]); // eslint-disable-line react-hooks/exhaustive-deps
  const result = local instanceof Error ? null : local;
  const pick = (l: { agreedCents: number; deliveredCents: number }) => (mode === 'offer' ? l.agreedCents : l.deliveredCents);

  const profileOf = (key: string) => profiles.find((x) => x.key === key)!;
  const groups = useMemo(() => [...new Set(profiles.map((x) => x.group))], [profiles]);
  const setService = (id: string, patch: Partial<ServiceDraft>) => setServices(services.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const move = (i: number, by: -1 | 1) => {
    const next = [...services];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    setServices(next);
  };
  const duplicate = (s: ServiceDraft) => {
    const id = uuidv7();
    setServices([...services, { ...structuredClone(s), id, label: s.label ? `${s.label} (Kopie)` : 'Kopie' }]);
    setItems([...items, ...items.filter((i) => i.serviceId === s.id).map((i) => ({ ...i, id: uuidv7(), serviceId: id }))]);
    setSelected(id);
  };
  const remove = (s: ServiceDraft) => {
    setServices(services.filter((x) => x.id !== s.id));
    setItems(items.filter((i) => i.serviceId !== s.id));
    if (selected === s.id) setSelected(services.find((x) => x.id !== s.id)?.id ?? null);
  };
  const togglePhase = (s: ServiceDraft, lp: number, on: boolean) => {
    const profile = profileOf(s.profileKey);
    const agreed = s.phases ?? profile.phases.map((p) => ({ lp: p.lp, pct: String(p.pct), teilleistungen: null, basis: null }));
    const next = profile.phases
      .map((p) => {
        const a = agreed.find((x) => x.lp === p.lp) ?? null;
        if (p.lp !== lp) return a;
        return on ? (a ?? { lp, pct: String(p.pct), teilleistungen: null, basis: null }) : null;
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
    setService(s.id, { phases: next });
  };

  const apply = () => run(() => api(`/projects/${fees.project.id}/fees/apply`, { method: 'POST', body: {} }));
  const changeStatus = (to: { status: AddendumStatus; date: string }) => run(() => api(`/fee-calculations/${c.id}/status`, { method: 'POST', body: to })).then((ok) => ok && setStatusTo(null));
  const STATUS_ACTIONS: Record<AddendumStatus, { status: AddendumStatus; label: string; ask?: boolean }[]> = {
    draft: [{ status: 'sent', label: 'Versendet', ask: true }, { status: 'commissioned', label: 'Beauftragt …', ask: true }, { status: 'withdrawn', label: 'Zurückziehen' }],
    sent: [{ status: 'commissioned', label: 'Beauftragt …', ask: true }, { status: 'rejected', label: 'Abgelehnt' }, { status: 'withdrawn', label: 'Zurückziehen' }],
    rejected: [{ status: 'draft', label: 'Wieder als Entwurf' }],
    withdrawn: [{ status: 'draft', label: 'Wieder als Entwurf' }],
    commissioned: [],
  };
  const sel = services.find((s) => s.id === selected) ?? null;
  const maxLp = Math.max(0, ...services.map((s) => Math.max(...profileOf(s.profileKey).phases.map((p) => p.lp))));
  const ansatzItems = items.filter((i) => !i.serviceId);
  const net = result ? (mode === 'offer' ? result.agreedNetCents : result.deliveredNetCents) : null;
  const gross = result ? result.grossCents : null;

  return (
    <section className={cn('space-y-4 rounded-lg border bg-card p-4', isAddendum && 'border-l-4 border-l-primary/60')}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={isAddendum ? 'default' : 'muted'}>{isAddendum ? `Nachtrag ${c.number}` : 'Hauptvertrag'}</Badge>
        {isAddendum && <Badge variant="outline">{c.statusLabel}</Badge>}
        {isAddendum && <span className="text-xs text-muted-foreground">{[c.offeredOn && `Angebot ${fmtDate(c.offeredOn)}`, c.acceptedOn && `angenommen ${fmtDate(c.acceptedOn)}`].filter(Boolean).join(' · ')}</span>}
        <SaveIndicator edit={edit} dirty={dirty} busy={saveState.busy} />
        {isAddendum && fees.canEdit && (
          <div className="ml-auto flex flex-wrap gap-1">
            {STATUS_ACTIONS[c.status!].map((a) => (
              <Button
                key={a.status}
                size="sm"
                variant={a.status === 'commissioned' ? 'default' : 'outline'}
                disabled={dirty}
                title={dirty ? 'Erst speichern lassen' : undefined}
                onClick={() => (a.ask ? setStatusTo({ status: a.status, label: a.label.replace(' …', ''), date: today() }) : void changeStatus({ status: a.status, date: today() }))}
              >
                {a.label}
              </Button>
            ))}
          </div>
        )}
      </div>
      <FormError error={saveState.error} />

      <header className="flex flex-wrap items-end gap-3">
        <Field label={isAddendum ? 'Bezeichnung' : 'Ansatz'} className="min-w-56 flex-1">{(id) => <Input id={id} disabled={!edit} value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} />}</Field>
        {isAddendum && (
          <Field label="Grund">
            {(id) => (
              <Select id={id} disabled={!edit} value={meta.reason} onChange={(e) => setMeta({ ...meta, reason: e.target.value })}>
                {Object.entries(fees.addendumReasons).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            )}
          </Field>
        )}
        <Field label="USt %" className="w-20">{(id) => <NumInput id={id} disabled={!edit} value={meta.vatRatePct} onChange={(v) => setMeta({ ...meta, vatRatePct: v })} />}</Field>
        <Field label="Sicherheitseinbehalt">
          {(id) => (
            <Select id={id} disabled={!edit} value={meta.retentionMode} onChange={(e) => setMeta({ ...meta, retentionMode: e.target.value as RetentionMode })}>
              {Object.entries(fees.retentionModes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          )}
        </Field>
        {(meta.retentionMode === 'cumulative' || meta.retentionMode === 'invoice') && <Field label="Einbehalt %" className="w-24">{(id) => <NumInput id={id} disabled={!edit} value={meta.retentionPct} onChange={(v) => setMeta({ ...meta, retentionPct: v })} />}</Field>}
        {meta.retentionMode === 'flat' && <Field label="Einbehalt €" className="w-32">{(id) => <MoneyInput id={id} disabled={!edit} cents={meta.retentionFlatCents} onChange={(v) => setMeta({ ...meta, retentionFlatCents: v })} />}</Field>}
        {!isAddendum && (
          <Field label="Honorarzuordnung (5.1.2)">
            {(id) => (
              <Select id={id} disabled={!edit} value={meta.mappingMode} onChange={(e) => setMeta({ ...meta, mappingMode: e.target.value as 'none' | 'auto' })}>
                <option value="none">keine (Honorar von Hand an den Phasen)</option>
                <option value="auto">automatisch (je Honorarposition eine Phase)</option>
              </Select>
            )}
          </Field>
        )}
        {meta.mappingMode === 'auto' && <Checkbox className="mb-2" label="Zuschläge verteilen" disabled={!edit} checked={meta.distributeSurcharges} onChange={(e) => setMeta({ ...meta, distributeSurcharges: e.target.checked })} />}
        <Checkbox
          className="mb-2"
          label="Offenes aus Vorrechnungen in Folgerechnungen erneut ausweisen"
          title="7.1: unbezahlte Beträge (auch durchlaufende Posten) erscheinen in jeder Folgerechnung im „Betrag zur Zahlung“; sonst einmal als offener Posten"
          disabled={!fees.canEdit}
          checked={meta.carryOpenItems}
          onChange={(e) => setMeta({ ...meta, carryOpenItems: e.target.checked })}
        />
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="ghost" asChild>
            <Link to="/projekte/$projectId/angebot/$calcId" params={{ projectId: fees.project.id, calcId: c.id }}><PrinterIcon /> Angebot</Link>
          </Button>
          {edit && !isAddendum && <Button size="sm" variant="ghost" aria-label="Ansatz löschen" onClick={() => void run(() => api(`/fee-calculations/${c.id}`, { method: 'DELETE' }))}><Trash2Icon /></Button>}
        </div>
      </header>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-4">
          {/* Übersicht der Leistungsbilder (Anleitung 3.2) */}
          {c.basis !== 'free' && (
            <div className="space-y-2">
              <h4 className="text-sm font-medium">Leistungsbilder</h4>
              {services.length === 0 ? (
                <p className="text-sm text-muted-foreground">Noch kein Leistungsbild.</p>
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Leistungsbild</Th>
                      <Th num>Bezugswert</Th>
                      <Th num>Zone</Th>
                      <Th num>Satz</Th>
                      <Th num>{mode === 'offer' ? 'Angebot' : 'erbracht'}</Th>
                      <Th className="w-10" title="drucken">Druck</Th>
                      <Th className="w-36" />
                    </tr>
                  </thead>
                  <tbody>
                    {services.map((s, i) => {
                      const p = profileOf(s.profileKey);
                      const r = result?.services.find((x) => x.id === s.id);
                      return (
                        <Tr key={s.id} className={cn('cursor-pointer', selected === s.id && 'bg-primary/5')} onClick={() => setSelected(s.id)}>
                          <Td>
                            <span className="font-medium">{p.name}</span>
                            {s.label && <span className="text-muted-foreground"> – {s.label}</span>}
                            <span className="ml-1.5 text-xs text-muted-foreground">{p.section}</span>
                            {s.shortCode && <Badge variant="outline" className="ml-1.5">{s.shortCode}</Badge>}
                            {p.tableSource === 'office' && <Badge variant="muted" className="ml-1.5">Bürotafel</Badge>}
                            {p.unchecked && <Badge variant="outline" className="ml-1.5 text-amber-700 dark:text-amber-400">ungeprüft</Badge>}
                          </Td>
                          <Td num>{r ? (r.unit === 'eur' ? fmtEuro(Math.round(Number(r.basis.value) * 100)) : `${Number(r.basis.value).toLocaleString('de-DE')} ${r.unit === 'ha' ? 'ha' : 'VE'}`) : '—'}</Td>
                          <Td num>{r ? p.zones[r.zone - 1] : '—'}</Td>
                          <Td num>{Number(s.ratePct).toLocaleString('de-DE')} %</Td>
                          <Td num className="font-medium">{r ? fmtEuro(mode === 'offer' ? r.agreedCents : r.deliveredCents) : '—'}</Td>
                          <Td onClick={(e) => e.stopPropagation()}>
                            <input type="checkbox" className="size-4 accent-[var(--primary)]" aria-label="drucken" disabled={!edit} checked={s.printService} onChange={(e) => setService(s.id, { printService: e.target.checked })} />
                          </Td>
                          <Td onClick={(e) => e.stopPropagation()} className="text-right whitespace-nowrap">
                            {edit && (
                              <>
                                <Button size="icon-sm" variant="ghost" aria-label="nach oben" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUpIcon /></Button>
                                <Button size="icon-sm" variant="ghost" aria-label="nach unten" disabled={i === services.length - 1} onClick={() => move(i, 1)}><ArrowDownIcon /></Button>
                                <Button size="icon-sm" variant="ghost" aria-label="duplizieren" onClick={() => duplicate(s)}><CopyIcon /></Button>
                                <Button size="icon-sm" variant="ghost" aria-label="Leistungsbild entfernen" onClick={() => remove(s)}><Trash2Icon /></Button>
                              </>
                            )}
                          </Td>
                        </Tr>
                      );
                    })}
                  </tbody>
                </Table>
              )}
              {edit && (
                <div className="flex flex-wrap items-center gap-2">
                  <Select aria-label="Leistungsbild wählen" className="h-8 max-w-md" value={addKey} onChange={(e) => setAddKey(e.target.value)}>
                    {groups.map((g) => (
                      <optgroup key={g} label={g}>
                        {profiles.filter((x) => x.group === g).map((x) => <option key={x.key} value={x.key}>{x.name} ({x.section}){x.unchecked ? ' – ungeprüft' : ''}</option>)}
                      </optgroup>
                    ))}
                  </Select>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const s = newService(profileOf(addKey));
                      setServices([...services, s]);
                      setSelected(s.id);
                    }}
                  >
                    <PlusIcon /> Leistungsbild hinzufügen
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* Phasenmatrix Leistungsbild × Leistungsphase */}
          {services.length > 0 && (
            <div className="space-y-1 overflow-x-auto">
              <h4 className="text-sm font-medium">Beauftragte Leistungsphasen</h4>
              <Table>
                <thead>
                  <tr>
                    <Th>Leistungsbild</Th>
                    {Array.from({ length: maxLp }, (_, k) => <Th key={k} className="w-12 text-center">LP {k + 1}</Th>)}
                  </tr>
                </thead>
                <tbody>
                  {services.map((s) => {
                    const p = profileOf(s.profileKey);
                    const agreed = s.phases ?? p.phases;
                    return (
                      <Tr key={s.id}>
                        <Td className="text-sm">{p.name}{s.label ? ` – ${s.label}` : ''}</Td>
                        {Array.from({ length: maxLp }, (_, k) => {
                          const ph = p.phases.find((x) => x.lp === k + 1);
                          return (
                            <Td key={k} className="text-center">
                              {ph && <input type="checkbox" className="size-4 accent-[var(--primary)]" aria-label={`${p.name} LP ${k + 1}`} title={ph.name} disabled={!edit} checked={agreed.some((a) => a.lp === k + 1)} onChange={(e) => togglePhase(s, k + 1, e.target.checked)} />}
                            </Td>
                          );
                        })}
                      </Tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
          )}

          {/* Rubriken des gewählten Leistungsbilds */}
          {sel && (
            <div className="space-y-2 rounded-md border p-3">
              <h4 className="text-sm font-medium">
                {profileOf(sel.profileKey).name}
                {sel.label && ` – ${sel.label}`} <span className="font-normal text-muted-foreground">({profileOf(sel.profileKey).section}{profileOf(sel.profileKey).custom ? `, ${profileOf(sel.profileKey).ruleSet}` : ' HOAI 2021'})</span>
              </h4>
              <ServiceEditor
                key={sel.id}
                s={sel}
                profile={profileOf(sel.profileKey)}
                result={result?.services.find((x) => x.id === sel.id) ?? null}
                delivered={result?.services.find((x) => x.id === sel.id) ?? null}
                items={items}
                sources={fees.sources}
                edit={edit}
                set={(patch) => setService(sel.id, patch)}
                setItems={setItems}
              />
            </div>
          )}

          {/* Positionen des Ansatzes (auf die Summe aller Leistungsbilder) */}
          <div className="space-y-2">
            <h4 className="text-sm font-medium">{c.basis === 'free' ? 'Honorarpositionen' : 'Weitere Positionen des Ansatzes'}</h4>
            <ItemList items={ansatzItems} edit={edit} onChange={(list) => setItems([...items.filter((i) => i.serviceId), ...list])} serviceId={null} lines={result?.lines ?? []} scope="ansatz" />
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <Field label="Rundung der Nettosumme">
              {(id) => (
                <Select id={id} disabled={!edit || meta.roundingTargetCents !== null} value={String(meta.roundingStepCents ?? '')} onChange={(e) => setMeta({ ...meta, roundingStepCents: e.target.value ? Number(e.target.value) : null })}>
                  {ROUNDING_STEPS.map(([v, l]) => <option key={l} value={v ?? ''}>{l}</option>)}
                </Select>
              )}
            </Field>
            <Field label="oder fester Nettobetrag €" hint="Differenz als Zeile „Rundung“">
              {(id) => <MoneyInput id={id} className="w-40" disabled={!edit} cents={meta.roundingTargetCents} onChange={(v) => setMeta({ ...meta, roundingTargetCents: v })} />}
            </Field>
          </div>
        </div>

        {/* Live-Vorschau */}
        <aside className="space-y-3 self-start rounded-md border bg-muted/20 p-3 xl:sticky xl:top-4">
          <div className="inline-flex w-full rounded-md border bg-card p-0.5" role="group" aria-label="Modus">
            {(['offer', 'invoice'] as const).map((m) => (
              <Button key={m} size="sm" variant={mode === m ? 'secondary' : 'ghost'} className="h-7 flex-1" aria-pressed={mode === m} onClick={() => setMode(m)}>
                {m === 'offer' ? 'Angebot' : 'Rechnung (erbracht)'}
              </Button>
            ))}
          </div>
          {local instanceof Error && <p className="text-sm text-destructive">Berechnung nicht möglich: {local.message}</p>}
          {result && (
            <>
              <table className="w-full text-sm">
                <tbody>
                  {result.services.map((s) => (
                    <tr key={s.id}>
                      <td className="py-0.5">{s.label}</td>
                      <td className="num py-0.5 text-right">{fmtEuro(mode === 'offer' ? s.agreedCents : s.deliveredCents)}</td>
                    </tr>
                  ))}
                  {result.lines.filter((l) => !l.serviceId).map((l) => (
                    <tr key={l.key}>
                      <td className="py-0.5">{l.label}</td>
                      <td className="num py-0.5 text-right">{fmtEuro(pick(l))}</td>
                    </tr>
                  ))}
                  <tr className="border-t font-semibold">
                    <td className="pt-1">Netto</td>
                    <td className="num pt-1 text-right">{fmtEuro(net)}</td>
                  </tr>
                  <tr>
                    <td>USt {Number(meta.vatRatePct ?? 0).toLocaleString('de-DE')} %</td>
                    <td className="num text-right">{fmtEuro(result.vatCents)}</td>
                  </tr>
                  <tr className="font-semibold">
                    <td>Brutto</td>
                    <td className="num text-right">{fmtEuro(gross)}</td>
                  </tr>
                  {meta.retentionMode !== 'none' && gross !== null && (
                    <tr className="text-muted-foreground">
                      <td>Sicherheitseinbehalt</td>
                      <td className="num text-right">{fmtEuro(retentionOf(meta, gross))}</td>
                    </tr>
                  )}
                </tbody>
              </table>
              {mode === 'invoice' && <p className="text-xs text-muted-foreground">Erbracht aus dem Leistungsstand im Projekt (5.5), je Teilleistung gewichtet; Zuschläge anteilig.</p>}
              <Hints hints={result.hints} services={services} profileOf={profileOf} />
            </>
          )}
        </aside>
      </div>

      <OffersSection c={c} fees={fees} offers={offers} run={run} dirty={dirty} />

      {c.mappingMode === 'auto' && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-medium">{isAddendum ? (frozen ? 'Phasen des Nachtrags' : 'Phasen bei Beauftragung (4.3)') : 'Zuordnung an die Projektphasen'}</h4>
            {edit && !isAddendum && c.mappingPending && !dirty && !fees.project.commissioned && <Button size="sm" variant="outline" onClick={() => void apply()}>An Phasen übernehmen</Button>}
          </div>
          {!isAddendum && c.mappingPending && fees.project.commissioned && (
            <p role="status" className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
              Das Projekt ist beauftragt: Die Berechnung weicht vom vereinbarten Honorar ab. Änderungen am Honorar werden als Nachtrag angelegt (unten „Nachtrag anlegen“); der Hauptvertrag bleibt unverändert.
            </p>
          )}
          <Table>
            <thead><tr><Th>Phase</Th><Th num>aus Berechnung</Th><Th num>an der Phase</Th></tr></thead>
            <tbody>
              {c.mapping.map((m) => (
                <Tr key={m.key} className={cn(!m.parentKey && m.amountCents === 0 && 'font-medium')}>
                  <Td><span style={{ paddingLeft: m.parentKey ? '1rem' : 0 }}>{m.code && <span className="num mr-1.5 text-muted-foreground">{m.code}</span>}{m.name}</span></Td>
                  <Td num>{fmtEuro(m.amountCents)}</Td>
                  <Td num className={cn(!isAddendum && m.phaseAmountCents !== m.amountCents && 'text-amber-700 dark:text-amber-400')}>{m.phaseAmountCents === null ? (isAddendum ? '—' : 'neu') : fmtEuro(m.phaseAmountCents)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          <p className="text-xs text-muted-foreground">
            {dirty && 'Stand nach dem Speichern. '}
            {isAddendum
              ? 'Mit der Beauftragung entstehen diese Phasen mit der Nachtragsnummer im Kürzel; der Nachtrag zählt zum Annahmedatum als Auftragseingang, wird getrennt budgetiert und hat eine eigene Rechnungsfolge. Abgelehnte oder zurückgezogene Nachträge behalten ihre Nummer.'
              : 'Je Leistungsbild eine Gruppe, darunter je Leistungsphase eine Phase (Kürzel aus dem Leistungsbild). Mit der Zuordnung ist die Honorarberechnung die einzige Quelle des vereinbarten Honorars; an den Phasen ist es nicht mehr änderbar. Nach der Beauftragung ändert sich das Honorar nur über Nachträge.'}
          </p>
        </div>
      )}

      {statusTo && (
        <FormDialog
          open
          onOpenChange={(o) => !o && setStatusTo(null)}
          title={`Nachtrag ${c.number}: ${statusTo.label}`}
          description={statusTo.status === 'commissioned' ? `Auftragseingang ${fmtEuro(c.result.agreedNetCents)} netto zum Annahmedatum; die Phasen des Nachtrags werden angelegt.` : 'Das Datum wird am Nachtrag festgehalten.'}
          submitLabel={statusTo.label}
          onSubmit={() => void changeStatus({ status: statusTo.status, date: statusTo.date })}
        >
          <Field label={statusTo.status === 'commissioned' ? 'Annahme am' : 'Angebot versendet am'}>
            {(id) => <Input id={id} type="date" required value={statusTo.date} onChange={(e) => setStatusTo({ ...statusTo, date: e.target.value })} />}
          </Field>
        </FormDialog>
      )}
    </section>
  );
}

/** 4.2.3 Angebotsbelege des Ansatzes (Versionen); „Angebot erstellen“ legt einen Entwurf an */
function OffersSection({ c, fees, offers, run, dirty }: { c: Calc; fees: Fees; offers: OfferDoc[]; run: Run; dirty: boolean }) {
  const navigate = useNavigate();
  const open = offers.find((o) => o.status === 'draft' || o.status === 'sent');
  const canCreate = fees.canEdit && !open && !(c.kind === 'addendum' && c.status === 'commissioned');
  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-medium">Angebote (4.2.3)</h4>
        {canCreate && (
          <Button
            size="sm"
            variant="outline"
            disabled={dirty}
            title={dirty ? 'Erst speichern lassen' : undefined}
            onClick={() =>
              void run(async () => {
                const r = await api<{ id: string }>(`/fee-calculations/${c.id}/offer-documents`, { method: 'POST', body: {} });
                await navigate({ to: '/projekte/$projectId/angebote/$offerId', params: { projectId: fees.project.id, offerId: r.id } });
              })
            }
          >
            <PlusIcon /> Angebot erstellen
          </Button>
        )}
      </div>
      {offers.length === 0 ? (
        <p className="text-sm text-muted-foreground">Noch kein Angebotsbeleg. Die Vorschau „Angebot“ oben zeigt den aktuellen Stand ohne Nummer.</p>
      ) : (
        <ul className="divide-y rounded-md border text-sm">
          {offers.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
              <Link to="/projekte/$projectId/angebote/$offerId" params={{ projectId: fees.project.id, offerId: o.id }} className="num font-medium text-primary hover:underline">
                {o.number ?? 'Entwurf'}
              </Link>
              <span className="text-xs text-muted-foreground">V{o.version} · {fmtDate(o.offerDate)} · gültig bis {fmtDate(o.validUntil)}</span>
              <Badge variant="outline" className={cn('ml-auto', OFFER_BADGE[o.status], o.expired && 'border-amber-500 text-amber-700 dark:text-amber-400')}>{offerStatusText(o)}</Badge>
              <span className="num w-28 text-right">{o.status === 'draft' ? '—' : fmtEuro(o.netCents)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SaveIndicator({ edit, dirty, busy }: { edit: boolean; dirty: boolean; busy: boolean }) {
  if (!edit) return <span className="text-xs text-muted-foreground">nur lesen</span>;
  return (
    <span role="status" className={cn('text-xs', dirty ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>
      {busy ? 'speichert …' : dirty ? 'ungespeichert' : 'gespeichert'}
    </span>
  );
}

const HINT_STYLES: Record<Hint['level'], string> = {
  fehler: 'border-destructive/50 bg-destructive/10 text-destructive',
  warnung: 'border-amber-500/50 bg-amber-500/10',
  info: 'border-border bg-card text-muted-foreground',
};

function Hints({ hints, services, profileOf }: { hints: Hint[]; services: ServiceDraft[]; profileOf: (k: string) => Profile }) {
  if (!hints.length) return null;
  const order = { fehler: 0, warnung: 1, info: 2 } as const;
  return (
    <ul className="space-y-1" aria-label="Hinweise">
      {[...hints].sort((a, b) => order[a.level] - order[b.level]).map((h, i) => {
        const s = h.serviceId ? services.find((x) => x.id === h.serviceId) : null;
        return (
          <li key={`${h.code}-${i}`} className={cn('rounded-md border px-2 py-1 text-xs', HINT_STYLES[h.level])}>
            {s && <span className="font-medium">{profileOf(s.profileKey).name}: </span>}
            {h.text}
          </li>
        );
      })}
    </ul>
  );
}

/* Kostenquellen DIN 276:2018 (4.2.2) ----------------------------------------------------------------------- */

const STAGES: readonly (readonly [Stage, string])[] = [
  ['estimate', 'Kostenschätzung'],
  ['calculation', 'Kostenberechnung'],
  ['tender', 'Kostenanschlag'],
  ['final', 'Kostenfeststellung'],
];

type LineDraft = { amountCents: number | null; mvbCents: number | null; label: string | null; qty: string | null; unit: string | null; unitPriceCents: number | null };
const EMPTY: LineDraft = { amountCents: null, mvbCents: null, label: null, qty: null, unit: null, unitPriceCents: null };

function draftOf(src: Fees['sources'][number] | undefined): Record<string, LineDraft> {
  const out: Record<string, LineDraft> = {};
  for (const l of src?.lines ?? []) out[l.code] = { amountCents: l.amountCents || null, mvbCents: l.mvbCents || null, label: l.label, qty: l.qty, unit: l.unit, unitPriceCents: l.unitPriceCents };
  return out;
}

const stem = (code: string) => code.replace(/0+$/, '') || code;

function CostSources({ fees, run }: { fees: Fees; run: Run }) {
  const [stage, setStage] = useState<Stage>(fees.sources.find((s) => s.id === fees.relevantSourceId)?.stage ?? fees.sources.at(-1)?.stage ?? 'estimate');
  const current = fees.sources.find((s) => s.stage === stage);
  const [lines, setLines] = useState<Record<string, LineDraft>>(() => draftOf(current));
  const [date, setDate] = useState(current?.date ?? today());
  const [note, setNote] = useState(current?.note ?? '');
  const [gross, setGross] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set(['300', '400', ...Object.keys(draftOf(current)).map((c) => `${c[0]}00`)]));
  const vat = 1 + Number(fees.project.vatRatePct) / 100;
  const shown = (cents: number | null) => (cents === null ? null : gross ? Math.round(cents * vat) : cents);
  const stored = (cents: number | null) => (cents === null ? null : gross ? Math.round(cents / vat) : cents);
  const switchStage = (s: Stage) => {
    const e = fees.sources.find((x) => x.stage === s);
    setStage(s);
    setLines(draftOf(e));
    setDate(e?.date ?? today());
    setNote(e?.note ?? '');
  };
  const set = (code: string, patch: Partial<LineDraft>) => setLines((prev) => ({ ...prev, [code]: { ...(prev[code] ?? EMPTY), ...patch } }));
  const subgroups = (code: string) => Object.keys(lines).filter((k) => k.startsWith(`${code}.`)).sort();
  const addSub = (code: string) => {
    const used = subgroups(code).map((k) => Number(k.split('.')[1]));
    const no = String(Math.max(0, ...used) + 1).padStart(2, '0');
    set(`${code}.${no}`, { label: 'Untergruppe', qty: '1', unit: 'psch', unitPriceCents: 0, amountCents: 0 });
  };
  const total = Object.values(lines).reduce((s, l) => s + (l.amountCents ?? 0), 0);
  const mvbTotal = Object.values(lines).reduce((s, l) => s + (l.mvbCents ?? 0), 0);
  const groupSum = (prefix: string) => Object.entries(lines).reduce((s, [k, l]) => s + (k.startsWith(prefix) ? (l.amountCents ?? 0) : 0), 0);
  const doubles = Object.keys(lines).filter((k) => (lines[k]!.amountCents ?? 0) > 0 && Object.keys(lines).some((p) => p !== k && (lines[p]!.amountCents ?? 0) > 0 && k.startsWith(stem(p)) && stem(p).length < stem(k).length));
  const save = () =>
    run(() =>
      api(`/projects/${fees.project.id}/cost-estimates/${stage}`, {
        method: 'PUT',
        body: {
          date,
          note: note || null,
          lines: Object.entries(lines)
            .filter(([, l]) => (l.amountCents ?? 0) > 0 || (l.mvbCents ?? 0) > 0)
            .map(([code, l]) => ({ code, label: code.includes('.') ? l.label : null, amountCents: l.amountCents ?? 0, qty: code.includes('.') ? l.qty : null, unit: code.includes('.') ? l.unit : null, unitPriceCents: code.includes('.') ? l.unitPriceCents : null, mvbCents: l.mvbCents ?? 0 })),
        },
      }),
    );
  const level1 = DIN276_2018.filter((x) => x[2] === 1);
  const edit = fees.canEdit;

  const amountCell = (code: string) => (
    <MoneyInput aria-label={`KG ${code}`} className="h-7" disabled={!edit} cents={shown(lines[code]?.amountCents ?? null)} onChange={(c) => set(code, { amountCents: stored(c) })} />
  );
  const mvbCell = (code: string) => <MoneyInput aria-label={`mvB KG ${code}`} className="h-7" disabled={!edit} cents={lines[code]?.mvbCents ?? null} onChange={(c) => set(code, { mvbCents: c })} />;

  return (
    <Section
      title="Kostenermittlung nach DIN 276:2018 (4.2.2)"
      actions={
        <div className="inline-flex flex-wrap rounded-md border p-0.5" role="group" aria-label="Stand">
          {STAGES.map(([k, l]) => (
            <Button key={k} size="sm" variant={stage === k ? 'secondary' : 'ghost'} className="h-7" aria-pressed={stage === k} onClick={() => switchStage(k)}>
              {l}
              {fees.sources.some((e) => e.stage === k) && ' ✓'}
            </Button>
          ))}
        </div>
      }
    >
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Checkbox label={`Beträge brutto eingeben (USt ${Number(fees.project.vatRatePct).toLocaleString('de-DE')} %; gespeichert wird netto)`} checked={gross} onChange={(e) => setGross(e.target.checked)} />
        {fees.relevantSourceId && <span className="text-xs text-muted-foreground">maßgeblich (§ 6): {fees.sources.find((s) => s.id === fees.relevantSourceId)?.stageLabel}</span>}
      </div>
      <Table>
        <thead>
          <tr>
            <Th>Kostengruppe</Th>
            <Th num className="w-40">Betrag €{gross ? ' brutto' : ''}</Th>
            <Th num className="w-36">mvB €</Th>
            <Th num className="w-32">Summe</Th>
          </tr>
        </thead>
        <tbody>
          {level1.map(([code1, name1]) => {
            const isOpen = open.has(code1);
            const children = DIN276_2018.filter((x) => x[2] > 1 && x[0][0] === code1[0]);
            return (
              <Fragment key={code1}>
                <Tr className="bg-muted/30">
                  <Td>
                    <button
                      type="button"
                      className="text-left font-medium hover:underline"
                      aria-expanded={isOpen}
                      onClick={() => setOpen((prev) => {
                        const n = new Set(prev);
                        if (n.has(code1)) n.delete(code1);
                        else n.add(code1);
                        return n;
                      })}
                    >
                      <span className="num mr-2 text-muted-foreground">{code1}</span>
                      {name1} {isOpen ? '▴' : '▾'}
                    </button>
                  </Td>
                  <Td num>{amountCell(code1)}</Td>
                  <Td num>{mvbCell(code1)}</Td>
                  <Td num className="font-medium">{fmtEuro(shown(groupSum(code1.slice(0, 1))))}</Td>
                </Tr>
                {isOpen &&
                  children.map(([code, name, level]) => (
                    <Fragment key={code}>
                      <Tr>
                        <Td>
                          <span style={{ paddingLeft: level === 2 ? '1rem' : '2rem' }} className={cn(level === 2 && 'font-medium')}>
                            <span className="num mr-2 text-muted-foreground">{code}</span>
                            {name}
                          </span>
                          {level === 3 && edit && (
                            <button type="button" className="ml-2 text-xs text-primary hover:underline" onClick={() => addSub(code)}>+ Untergruppe</button>
                          )}
                        </Td>
                        <Td num>{amountCell(code)}</Td>
                        <Td num>{mvbCell(code)}</Td>
                        <Td num className="text-muted-foreground">{level === 2 && groupSum(stem(code)) ? fmtEuro(shown(groupSum(stem(code)))) : ''}</Td>
                      </Tr>
                      {level === 3 &&
                        subgroups(code).map((sub) => {
                          const l = lines[sub]!;
                          const recalc = (patch: Partial<LineDraft>) => {
                            const x = { ...l, ...patch };
                            set(sub, { ...patch, amountCents: Math.round(Number(x.qty ?? 0) * (x.unitPriceCents ?? 0)) });
                          };
                          return (
                            <Tr key={sub} className="bg-muted/10">
                              <Td>
                                <div className="flex flex-wrap items-center gap-1.5 pl-12">
                                  <span className="num text-xs text-muted-foreground">{sub}</span>
                                  <Input aria-label={`Bezeichnung ${sub}`} className="h-7 w-48" disabled={!edit} value={l.label ?? ''} onChange={(e) => set(sub, { label: e.target.value || null })} />
                                  <NumInput aria-label={`Menge ${sub}`} className="h-7 w-20" disabled={!edit} value={l.qty} onChange={(v) => recalc({ qty: v })} />
                                  <Input aria-label={`Einheit ${sub}`} className="h-7 w-16" disabled={!edit} value={l.unit ?? ''} onChange={(e) => set(sub, { unit: e.target.value || null })} />
                                  <span className="text-xs">×</span>
                                  <MoneyInput aria-label={`Einheitspreis ${sub}`} className="h-7 w-28" disabled={!edit} cents={l.unitPriceCents} onChange={(c) => recalc({ unitPriceCents: c })} />
                                  {edit && (
                                    <Button size="icon-sm" variant="ghost" aria-label="Untergruppe entfernen" onClick={() => setLines((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== sub)))}>
                                      <Trash2Icon />
                                    </Button>
                                  )}
                                </div>
                              </Td>
                              <Td num>{fmtEuro(shown(l.amountCents ?? 0))}</Td>
                              <Td num>{mvbCell(sub)}</Td>
                              <Td />
                            </Tr>
                          );
                        })}
                    </Fragment>
                  ))}
              </Fragment>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="bg-muted/40 font-semibold">
            <Td>Summe{gross ? ' brutto' : ' netto'}</Td>
            <Td num>{fmtEuro(shown(total))}</Td>
            <Td num>{fmtEuro(mvbTotal)}</Td>
            <Td />
          </tr>
        </tfoot>
      </Table>
      {doubles.length > 0 && <p role="alert" className="text-sm text-destructive">Doppelzählung: KG {doubles.join(', ')} und eine übergeordnete Gruppe haben beide einen Betrag. Nur eine Ebene erfassen.</p>}
      {edit && (
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Stand vom">{(id) => <Input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
          <Field label="Notiz" className="min-w-56 flex-1">{(id) => <Input id={id} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <Button size="sm" disabled={doubles.length > 0} onClick={() => void save()}>{STAGES.find(([k]) => k === stage)![1]} speichern</Button>
          {current && (
            <Button size="sm" variant="ghost" onClick={() => void run(() => api(`/projects/${fees.project.id}/cost-estimates/${stage}`, { method: 'DELETE' })).then((ok) => { if (ok) { setLines({}); setNote(''); } })}>
              <Trash2Icon /> löschen
            </Button>
          )}
          {current && <span className="pb-2 text-xs text-muted-foreground">gespeichert, Stand {fmtDate(current.date)}</span>}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Eine Kostenermittlung ist eine Quelle je Projekt; jedes Leistungsbild verknüpft eine Quelle und legt dort seine Anrechenbarkeit je Kostengruppe, mitzuverarbeitende Bausubstanz (mvB) und „Technik selbst geplant“ fest.
        Ohne Verknüpfung gilt die maßgebliche Quelle (Kostenberechnung vor -schätzung, § 6). Eigene Untergruppen (4. Ebene) mit Menge × Einheitspreis. Hinweis: HOAI 2021 § 4 verweist auf DIN 276 in der Fassung 12/2008; die App verwendet die Gliederung 12/2018.
      </p>
    </Section>
  );
}
