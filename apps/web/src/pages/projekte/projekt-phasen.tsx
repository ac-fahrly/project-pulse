/**
 * 5.1 Projektphasen: beliebig tief, übergeordnete Phasen gesperrt (Summe der Unterphasen), Spalte „Aktiv“,
 * Schalter PL, Marker (auch für viele Phasen auf einmal), Vorlagen.
 */
import { useQuery } from '@tanstack/react-query';
import { ArrowDownIcon, ArrowUpIcon, CornerDownRightIcon, LockIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { centsToInput, fmtEuro, fmtHours, parseEuro } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { useModule } from '@/lib/modules';
import { ACTIVE_MODE_LABELS, type PhaseRow, type ProjectDetail } from '@/lib/types';
import { cn } from '@/lib/utils';
import { invalidateProject } from './projekt-detail';

type Draft = { id?: string; parentId: string | null; code: string; name: string; activeMode: PhaseRow['activeMode']; inPlanning: boolean; fee: string; weight: string };

export function PhasesTab({ p }: { p: ProjectDetail }) {
  const lookups = useQuery(q.projectLookups);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [markerId, setMarkerId] = useState('');
  const [templateOpen, setTemplateOpen] = useState(false);
  const keys = invalidateProject(p.id);
  const move = useApiMutation((v: { id: string; direction: 'up' | 'down' }) => ({ path: `/projects/${p.id}/phases/${v.id}/move`, method: 'POST', body: { direction: v.direction } }), keys);
  const del = useApiMutation((id: string) => ({ path: `/projects/${p.id}/phases/${id}`, method: 'DELETE' }), keys);
  const togglePl = useApiMutation((v: { id: string; on: boolean }) => ({ path: `/projects/${p.id}/phases/${v.id}`, method: 'PATCH', body: { inPlanning: v.on } }), keys);
  const markers = useApiMutation((assign: boolean) => ({ path: `/projects/${p.id}/phase-markers`, method: 'POST', body: { phaseIds: selected, markerId, assign } }), keys);
  const edit = p.access.canEdit;
  const fees = p.access.canSeeFees;
  const markerOf = (id: string) => lookups.data?.markers.find((m) => m.id === id);
  const newDraft = (parentId: string | null): Draft => ({ parentId, code: '', name: '', activeMode: 'all', inPlanning: true, fee: '', weight: '' });

  return (
    <div className="space-y-4">
      {edit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setDraft(newDraft(null))}><PlusIcon /> Phase</Button>
          {p.phases.length === 0 && <Button size="sm" variant="outline" onClick={() => setTemplateOpen(true)}>Aus Vorlage</Button>}
          <span className="mx-2 h-5 w-px bg-border" />
          <Select className="h-8 w-auto text-xs" value={markerId} onChange={(e) => setMarkerId(e.target.value)} aria-label="Marker">
            <option value="">Marker wählen …</option>
            {lookups.data?.markers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
          <Button size="sm" variant="outline" disabled={!markerId || selected.length === 0} onClick={() => markers.mutate(true)}>
            für <span className="num">{selected.length}</span> Phasen vergeben
          </Button>
          <Button size="sm" variant="ghost" disabled={!markerId || selected.length === 0} onClick={() => markers.mutate(false)}>entfernen</Button>
        </div>
      )}
      <FormError error={move.error ?? del.error ?? togglePl.error ?? markers.error} />
      {p.phases.length === 0 ? (
        <EmptyState>Noch keine Phasen. Phasen von Hand anlegen oder aus einer Vorlage übernehmen (5.1.1).</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              {edit && (
                <Th className="w-8">
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--primary)]"
                    aria-label="alle Phasen auswählen"
                    checked={selected.length === p.phases.length}
                    onChange={(e) => setSelected(e.target.checked ? p.phases.map((x) => x.id) : [])}
                  />
                </Th>
              )}
              <Th>Phase</Th>
              <Th className="hidden md:table-cell">Aktiv</Th>
              <Th title="Phase erscheint in Budgetierung und Ressourcenplanung">PL</Th>
              {fees && <Th num>Honorar</Th>}
              <Th num>Planstunden</Th>
              <Th num>Fortschritt</Th>
              <Th className="hidden lg:table-cell">Marker</Th>
              {edit && <Th className="w-40" />}
            </tr>
          </thead>
          <tbody>
            {p.phases.map((ph) => {
              const siblings = p.phases.filter((x) => x.parentId === ph.parentId);
              const idx = siblings.findIndex((x) => x.id === ph.id);
              return (
                <Tr key={ph.id} className={cn(!ph.isLeaf && 'bg-muted/30 font-medium')}>
                  {edit && (
                    <Td>
                      <input
                        type="checkbox"
                        className="size-4 accent-[var(--primary)]"
                        aria-label={`${ph.name} auswählen`}
                        checked={selected.includes(ph.id)}
                        onChange={(e) => setSelected(e.target.checked ? [...selected, ph.id] : selected.filter((x) => x !== ph.id))}
                      />
                    </Td>
                  )}
                  <Td>
                    <span className="inline-flex items-center gap-1.5" style={{ paddingLeft: `${ph.depth * 1.25}rem` }}>
                      {ph.depth > 0 && <CornerDownRightIcon className="size-3.5 text-muted-foreground" />}
                      {ph.code && <span className="num text-xs text-muted-foreground">{ph.code}</span>}
                      {ph.name}
                      {!ph.isLeaf && <LockIcon className="size-3 text-muted-foreground" aria-label="übergeordnet: Summe der Unterphasen" />}
                      {ph.feeSource === 'fee_calc' && <Badge variant="outline">HR</Badge>}
                    </span>
                  </Td>
                  <Td className="hidden text-xs text-muted-foreground md:table-cell">{ACTIVE_MODE_LABELS[ph.activeMode]}</Td>
                  <Td>
                    <input
                      type="checkbox"
                      className="size-4 accent-[var(--primary)]"
                      aria-label={`${ph.name} in Budgetierung und Ressourcenplanung`}
                      disabled={!edit}
                      checked={ph.inPlanning}
                      onChange={(e) => togglePl.mutate({ id: ph.id, on: e.target.checked })}
                    />
                  </Td>
                  {fees && <Td num>{ph.agreedFeeCents === null ? '—' : fmtEuro(ph.agreedFeeCents)}</Td>}
                  <Td num>{ph.planMinutes ? fmtHours(ph.planMinutes) : '—'}</Td>
                  <Td num>{ph.progressPct === null ? '—' : `${Number(ph.progressPct).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`}</Td>
                  <Td className="hidden lg:table-cell">
                    <span className="flex flex-wrap gap-1">
                      {ph.markerIds.map((id) => {
                        const m = markerOf(id);
                        return m ? (
                          <span key={id} className="inline-flex items-center gap-1 rounded-full border px-1.5 text-[11px]">
                            <span className="size-2 rounded-full" style={{ background: m.color }} />
                            {m.name}
                          </span>
                        ) : null;
                      })}
                    </span>
                  </Td>
                  {edit && (
                    <Td className="whitespace-nowrap text-right">
                      <Button variant="ghost" size="icon-sm" aria-label="nach oben" disabled={idx === 0} onClick={() => move.mutate({ id: ph.id, direction: 'up' })}><ArrowUpIcon /></Button>
                      <Button variant="ghost" size="icon-sm" aria-label="nach unten" disabled={idx === siblings.length - 1} onClick={() => move.mutate({ id: ph.id, direction: 'down' })}><ArrowDownIcon /></Button>
                      <Button variant="ghost" size="icon-sm" aria-label={`Unterphase zu ${ph.name}`} onClick={() => setDraft(newDraft(ph.id))}><PlusIcon /></Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${ph.name} bearbeiten`}
                        onClick={() =>
                          setDraft({
                            id: ph.id,
                            parentId: ph.parentId,
                            code: ph.code ?? '',
                            name: ph.name,
                            activeMode: ph.activeMode,
                            inPlanning: ph.inPlanning,
                            fee: centsToInput(ph.agreedFeeCents),
                            weight: ph.progressWeight?.replace('.', ',') ?? '',
                          })
                        }
                      >
                        <PencilIcon />
                      </Button>
                      <Button variant="ghost" size="icon-sm" aria-label={`${ph.name} löschen`} onClick={() => del.mutate(ph.id)}><Trash2Icon /></Button>
                    </Td>
                  )}
                </Tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              {edit && <Td />}
              <Td>Summe</Td>
              <Td className="hidden md:table-cell" />
              <Td />
              {fees && <Td num>{p.totals.agreedFeeCents === null ? '—' : fmtEuro(p.totals.agreedFeeCents)}</Td>}
              <Td num>{fmtHours(p.totals.planMinutes)}</Td>
              <Td num>{p.totals.progressPct === null ? '—' : `${Number(p.totals.progressPct).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`}</Td>
              <Td className="hidden lg:table-cell" />
              {edit && <Td />}
            </tr>
          </tfoot>
        </Table>
      )}
      {p.commissioned && fees && <p className="text-xs text-muted-foreground">Das Projekt ist beauftragt: Honorar ändert sich nur über Nachträge (Reiter „Honorar und Budget“).</p>}
      {draft && <PhaseDialog p={p} draft={draft} onClose={() => setDraft(null)} />}
      {templateOpen && <TemplateDialog p={p} onClose={() => setTemplateOpen(false)} />}
    </div>
  );
}

function PhaseDialog({ p, draft, onClose }: { p: ProjectDetail; draft: Draft; onClose: () => void }) {
  const [d, setD] = useState(draft);
  const row = p.phases.find((x) => x.id === d.id);
  const isLeaf = !row || row.isLeaf;
  const feeEditable = p.access.canSeeFees && isLeaf && !p.commissioned && row?.feeSource !== 'fee_calc';
  const feesOn = useModule('fees');
  const save = useApiMutation(() => {
    const fee = d.fee.trim() === '' ? 0 : parseEuro(d.fee);
    if (feeEditable && fee === null) throw new Error('Honorar in Euro eingeben.');
    const base: Record<string, unknown> = { code: d.code || null, name: d.name, activeMode: d.activeMode, inPlanning: d.inPlanning };
    if (feeEditable) base.agreedFeeCents = fee;
    if (p.progressMode === 'phase_custom_weighted' && isLeaf) base.progressWeight = d.weight.trim() === '' ? null : d.weight;
    if (d.id) {
      if (d.parentId !== row?.parentId) base.parentId = d.parentId;
      return { path: `/projects/${p.id}/phases/${d.id}`, method: 'PATCH', body: base };
    }
    delete base.progressWeight;
    return { path: `/projects/${p.id}/phases`, method: 'POST', body: { ...base, parentId: d.parentId } };
  }, invalidateProject(p.id));
  // mögliche übergeordnete Phasen: nicht sich selbst und keine eigenen Unterphasen
  const descendants = new Set<string>();
  if (d.id) {
    const walk = (id: string) => { descendants.add(id); p.phases.filter((x) => x.parentId === id).forEach((x) => walk(x.id)); };
    walk(d.id);
  }
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={d.id ? 'Phase bearbeiten' : 'Phase anlegen'} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })} pending={save.isPending} error={save.error}>
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="Kürzel">{(id) => <Input id={id} value={d.code} onChange={(e) => setD({ ...d, code: e.target.value })} />}</Field>
        <Field label="Name" className="sm:col-span-3">{(id) => <Input id={id} required value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />}</Field>
        <Field label="übergeordnete Phase" className="sm:col-span-4">
          {(id) => (
            <Select id={id} value={d.parentId ?? ''} onChange={(e) => setD({ ...d, parentId: e.target.value || null })}>
              <option value="">— (oberste Ebene)</option>
              {p.phases.filter((x) => !descendants.has(x.id)).map((x) => <option key={x.id} value={x.id}>{'  '.repeat(x.depth)}{x.code ? `${x.code} ` : ''}{x.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Aktiv" className="sm:col-span-2" hint="Was darf auf die Phase gebucht werden (5.1.1)?">
          {(id) => (
            <Select id={id} value={d.activeMode} onChange={(e) => setD({ ...d, activeMode: e.target.value as Draft['activeMode'] })}>
              {Object.entries(ACTIVE_MODE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          )}
        </Field>
        {isLeaf && p.access.canSeeFees && (
          <Field label="vereinbartes Honorar (€)" className="sm:col-span-2" hint={!feeEditable ? (p.commissioned ? (feesOn ? 'nach Beauftragung nur per Nachtrag' : 'nach Beauftragung fest') : undefined) : undefined}>
            {(id) => <Input id={id} className="num" inputMode="decimal" disabled={!feeEditable} value={d.fee} onChange={(e) => setD({ ...d, fee: e.target.value })} />}
          </Field>
        )}
        {isLeaf && p.progressMode === 'phase_custom_weighted' && d.id && (
          <Field label="Gewichtung Fortschritt" className="sm:col-span-2">{(id) => <Input id={id} className="num" inputMode="decimal" value={d.weight} onChange={(e) => setD({ ...d, weight: e.target.value })} />}</Field>
        )}
        <Checkbox
          className="sm:col-span-4"
          label="PL: erscheint in Budgetierung und Ressourcenplanung (Abschalten löscht die Planung der Phase)"
          checked={d.inPlanning}
          onChange={(e) => setD({ ...d, inPlanning: e.target.checked })}
        />
      </div>
    </FormDialog>
  );
}

function TemplateDialog({ p, onClose }: { p: ProjectDetail; onClose: () => void }) {
  const lookups = useQuery(q.projectLookups);
  const [templateId, setTemplateId] = useState('');
  const [fee, setFee] = useState('');
  const save = useApiMutation(() => {
    const cents = fee.trim() === '' ? 0 : parseEuro(fee);
    if (cents === null) throw new Error('Honorar in Euro eingeben.');
    return { path: `/projects/${p.id}/phases/from-template`, method: 'POST', body: { templateId, totalFeeCents: cents } };
  }, invalidateProject(p.id));
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Phasen aus Vorlage" onSubmit={() => save.mutate(undefined, { onSuccess: onClose })} pending={save.isPending} error={save.error}>
      <Field label="Vorlage">
        {(id) => (
          <Select id={id} required value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">bitte wählen</option>
            {lookups.data?.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        )}
      </Field>
      {!p.commissioned && p.access.canSeeFees && (
        <Field label="Honorar gesamt (€)" hint="wird nach den Anteilen der Vorlage auf die Phasen verteilt">
          {(id) => <Input id={id} className="num" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} />}
        </Field>
      )}
    </FormDialog>
  );
}
