/**
 * 2.4 Vorlagen und Kataloge des Honorarmoduls (Spec-Update 25.11.2026, Stufe 2b): Tafeleditor je Mandant mit Zurücksetzen
 * (HOAI-Tafeln und erweiterte Tafeln RifT), Teilleistungsbewertung je Büro, weitere Regelwerke (AHO, BDVI, VSB, AKBW,
 * eigene) und Leistungstext-Vorlagen. Ansätze im Entwurf rechnen sofort mit den neuen Werten, beauftragte behalten ihre.
 */
import { HOAI2021_PROFILES, HOAI2021_TABLES, RIFT_TABLES, tableRowErrors, TEILLEISTUNGEN, ZONE_LABELS, type TableRows } from '@pulse/domain';
import { useQuery } from '@tanstack/react-query';
import { CopyIcon, PencilIcon, PlusIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Section, Select, Table, Td, Textarea, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { useApiMutation } from '@/lib/mutation';
import { cn } from '@/lib/utils';
import { ITEM_KIND_LABELS, MoneyInput, NumInput, type ItemKind } from '@/pages/projekte/fee-editor';
import { templateMatches, templateValue, useTextTemplates, type OwnTemplate, type TextTemplate } from '@/pages/projekte/fee-templates';

interface RuleProfile {
  id: string;
  key: string;
  section: string;
  name: string;
  unit: 'eur' | 'ha' | 've';
  unitLabel: string | null;
  zones: number;
  costKgs: string[] | null;
  phases: { lp: number; name: string; pct: number }[];
  rows: number[][];
  unchecked: boolean;
  usedIn: number;
}
interface Catalog {
  canEdit: boolean;
  overrides: { kind: 'table' | 'rift' | 'teilleistungen'; key: string; data: unknown; updatedAt: string }[];
  ruleSets: { id: string; builtinKey: string | null; name: string; note: string | null; hoaiProfile: string | null; profiles: RuleProfile[] }[];
}

const CATALOG_KEYS = [['fee-catalog'], ['hoai-profiles'], ['fees']];
const useCatalog = () => useQuery({ queryKey: ['fee-catalog'], queryFn: () => api<Catalog>('/fee-catalog') });
const UNIT_LABELS = { eur: 'Euro (anrechenbare Kosten)', ha: 'Fläche (ha)', ve: 'Verrechnungseinheiten' } as const;

/* Tafel-Editor ------------------------------------------------------------------------------------------- */

type Cells = (string | null)[][];
const toCells = (rows: TableRows): Cells => rows.map((r) => r.map((v) => String(v)));
const toRows = (cells: Cells): number[][] => cells.map((r) => r.map((v) => Number(v ?? 0)));

function RowsEditor({ zones, cells, original, edit, onChange }: { zones: number; cells: Cells; original?: TableRows | null; edit: boolean; onChange: (c: Cells) => void }) {
  const cols = 1 + zones * 2;
  const set = (i: number, j: number, v: string | null) => onChange(cells.map((r, a) => (a === i ? r.map((x, b) => (b === j ? v : x)) : r)));
  const changed = (i: number, j: number) => original && original[i]?.[j] !== undefined && Number(cells[i]![j]) !== original[i]![j];
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <Table>
          <thead>
            <tr>
              <Th num>Bezugswert</Th>
              {Array.from({ length: zones }, (_, z) => (
                <Th key={z} num colSpan={2} className="text-center">Zone {ZONE_LABELS[z]} von / bis €</Th>
              ))}
              <Th />
            </tr>
          </thead>
          <tbody>
            {cells.map((r, i) => (
              <Tr key={i}>
                {Array.from({ length: cols }, (_, j) => (
                  <Td key={j} className="p-1">
                    <NumInput aria-label={j === 0 ? `Bezugswert Zeile ${i + 1}` : `Zone ${ZONE_LABELS[Math.floor((j - 1) / 2)]} ${j % 2 ? 'von' : 'bis'} Zeile ${i + 1}`} className={cn('h-7 min-w-24 text-xs', changed(i, j) && 'border-primary bg-primary/5', j === 0 && 'font-medium')} digits={2} disabled={!edit} value={r[j] ?? null} onChange={(v) => set(i, j, v)} />
                  </Td>
                ))}
                <Td className="p-1">{edit && <Button size="icon-sm" variant="ghost" aria-label={`Zeile ${i + 1} löschen`} onClick={() => onChange(cells.filter((_, a) => a !== i))}><Trash2Icon /></Button>}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </div>
      {cells.length === 0 && <p className="text-sm text-muted-foreground">Noch keine Tafelwerte.</p>}
      {edit && (
        <Button size="sm" variant="ghost" onClick={() => onChange([...cells, Array.from({ length: cols }, () => null)])}>
          <PlusIcon /> Tafelstufe
        </Button>
      )}
    </div>
  );
}

const sortCells = (c: Cells) => [...c].sort((a, b) => Number(a[0] ?? 0) - Number(b[0] ?? 0));

export function FeeTablesTab() {
  const catalog = useCatalog();
  const entries = useMemo(
    () => [
      ...HOAI2021_TABLES.map((t) => ({ id: `table:${t.key}`, kind: 'table' as const, key: t.key, label: `${t.section} ${t.name}`, zones: t.zones, original: t.rows })),
      ...Object.entries(RIFT_TABLES).map(([key, rows]) => {
        const t = HOAI2021_TABLES.find((x) => x.key === key)!;
        return { id: `rift:${key}`, kind: 'rift' as const, key, label: `${t.section} ${t.name} – erweitert (RifT)`, zones: t.zones, original: rows };
      }),
    ],
    [],
  );
  const [sel, setSel] = useState(entries[0]!.id);
  const entry = entries.find((e) => e.id === sel)!;
  const d = catalog.data;
  const override = d?.overrides.find((o) => o.kind === entry.kind && o.key === entry.key) ?? null;
  return (
    <Section title="Honorartafeln (je Büro anpassbar, jederzeit zurücksetzbar)">
      <FormError error={catalog.error} />
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Tafel" className="max-w-xl" value={sel} onChange={(e) => setSel(e.target.value)}>
          {entries.map((e) => {
            const own = d?.overrides.some((o) => o.kind === e.kind && o.key === e.key);
            return <option key={e.id} value={e.id}>{e.label}{own ? ' – Bürotafel' : ''}</option>;
          })}
        </Select>
        {override ? <Badge>Bürotafel, geändert {new Date(override.updatedAt).toLocaleDateString('de-DE')}</Badge> : <Badge variant="muted">{entry.kind === 'rift' ? 'RifT-Tafel (Lieferung 25.11.2026)' : 'HOAI 2021'}</Badge>}
      </div>
      {d && <TableEditor key={`${sel}-${override?.updatedAt ?? ''}`} kind={entry.kind} tableKey={entry.key} zones={entry.zones} original={entry.original} current={(override?.data as TableRows | undefined) ?? entry.original} isOverride={!!override} edit={d.canEdit} />}
      <p className="text-xs text-muted-foreground">
        Werte in Euro wie in der Verordnung (Bezugswert in € bzw. ha/VE, je Zone „von“ = Basishonorarsatz, „bis“ = oberer Honorarsatz). Geänderte Zellen sind markiert. Ansätze im Entwurf rechnen sofort mit
        der Bürotafel und zeigen den Hinweis „Bürotafel“; beauftragte Ansätze behalten die Werte vom Beauftragen. Gebäude und Innenräume teilen sich die Tafel § 35.
      </p>
    </Section>
  );
}

function TableEditor({ kind, tableKey, zones, original, current, isOverride, edit }: { kind: 'table' | 'rift'; tableKey: string; zones: number; original: TableRows; current: TableRows; isOverride: boolean; edit: boolean }) {
  const [cells, setCells] = useState<Cells>(() => toCells(current));
  const dirty = JSON.stringify(toRows(cells)) !== JSON.stringify(current);
  const errors = tableRowErrors(toRows(cells), zones);
  const path = `/fee-catalog/${kind === 'table' ? 'tables' : 'rift'}/${tableKey}`;
  const save = useApiMutation(() => ({ path, method: 'PUT', body: { rows: toRows(cells) } }), CATALOG_KEYS);
  const reset = useApiMutation(() => ({ path, method: 'DELETE' }), CATALOG_KEYS);
  return (
    <div className="space-y-2">
      <RowsEditor zones={zones} cells={cells} original={original} edit={edit} onChange={setCells} />
      {errors.length > 0 && dirty && <p role="alert" className="text-sm text-destructive">{errors.slice(0, 3).join(' ')}</p>}
      <FormError error={save.error ?? reset.error} />
      {edit && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={!dirty || errors.length > 0 || save.isPending} onClick={() => save.mutate()}>Als Bürotafel speichern</Button>
          {dirty && <Button size="sm" variant="ghost" onClick={() => setCells(sortCells(cells))}>nach Bezugswert sortieren</Button>}
          {dirty && <Button size="sm" variant="ghost" onClick={() => setCells(toCells(current))}>Änderungen verwerfen</Button>}
          {isOverride && (
            <Button size="sm" variant="outline" disabled={reset.isPending} onClick={() => reset.mutate()}>
              <RotateCcwIcon /> Auf {kind === 'rift' ? 'RifT' : 'HOAI'} zurücksetzen
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/* Teilleistungsbewertung ---------------------------------------------------------------------------------- */

type TlEdit = Record<string, { k: string; text: string; pct: string | null }[]>;

export function TeilleistungenTab() {
  const catalog = useCatalog();
  const d = catalog.data;
  const options = useMemo(
    () => [
      ...HOAI2021_PROFILES.filter((p) => TEILLEISTUNGEN[p.key]).map((p) => ({ key: p.key, label: `${p.section} ${p.name}`, phases: [...p.phases], original: TEILLEISTUNGEN[p.key]! })),
      ...(d?.ruleSets ?? []).flatMap((rs) => rs.profiles.map((p) => ({ key: p.key, label: `${rs.name}: ${p.name}`, phases: p.phases, original: null }))),
    ],
    [d],
  );
  const [key, setKey] = useState('gebaeude');
  const opt = options.find((o) => o.key === key) ?? options[0]!;
  const override = d?.overrides.find((o) => o.kind === 'teilleistungen' && o.key === opt.key) ?? null;
  const current = (override?.data as Record<string, [string, string, number][]> | undefined) ?? opt.original ?? {};
  return (
    <Section title="Teilleistungsbewertung (§ 8 Abs. 2; je Büro, im Ansatz zusätzlich überschreibbar)">
      <FormError error={catalog.error} />
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Leistungsbild" className="max-w-xl" value={opt.key} onChange={(e) => setKey(e.target.value)}>
          {options.map((o) => <option key={o.key} value={o.key}>{o.label}{d?.overrides.some((x) => x.kind === 'teilleistungen' && x.key === o.key) ? ' – Bürobewertung' : ''}</option>)}
        </Select>
        {override ? <Badge>Bürobewertung</Badge> : opt.original ? <Badge variant="muted">Siemon (Anlagenband 2016)</Badge> : <Badge variant="outline">keine Bewertung</Badge>}
      </div>
      {d && <TlEditor key={`${opt.key}-${override?.updatedAt ?? ''}`} profileKey={opt.key} phases={opt.phases} current={current} hasOriginal={!!opt.original} isOverride={!!override} edit={d.canEdit} />}
    </Section>
  );
}

function TlEditor({ profileKey, phases, current, hasOriginal, isOverride, edit }: { profileKey: string; phases: { lp: number; name: string; pct: number }[]; current: Record<string, readonly (readonly [string, string, number])[]>; hasOriginal: boolean; isOverride: boolean; edit: boolean }) {
  const init = (): TlEdit => Object.fromEntries(phases.map((p) => [String(p.lp), (current[String(p.lp)] ?? []).map(([k, text, pct]) => ({ k, text, pct: String(pct) }))]));
  const [data, setData] = useState<TlEdit>(init);
  const body = Object.fromEntries(Object.entries(data).filter(([, rows]) => rows.length).map(([lp, rows]) => [lp, rows.map((r) => [r.k.trim(), r.text.trim(), Number(r.pct ?? 0)])]));
  const dirty = JSON.stringify(data) !== JSON.stringify(init());
  const save = useApiMutation(() => ({ path: `/fee-catalog/teilleistungen/${profileKey}`, method: 'PUT', body: { lps: body } }), CATALOG_KEYS);
  const reset = useApiMutation(() => ({ path: `/fee-catalog/teilleistungen/${profileKey}`, method: 'DELETE' }), CATALOG_KEYS);
  const setRow = (lp: string, i: number, patch: Partial<TlEdit[string][number]>) => setData({ ...data, [lp]: data[lp]!.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <div className="space-y-3">
      {phases.map((p) => {
        const rows = data[String(p.lp)] ?? [];
        const sum = rows.reduce((s, r) => s + Number(r.pct ?? 0), 0);
        return (
          <div key={p.lp} className="space-y-1 rounded-md border p-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">LPH {p.lp} {p.name}</span>
              <span className={cn('num text-xs', rows.length && Math.round(sum * 100) !== Math.round(p.pct * 100) ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>
                Summe {sum.toLocaleString('de-DE', { maximumFractionDigits: 2 })} % · Bewertung LPH {p.pct.toLocaleString('de-DE')} %
              </span>
            </div>
            {rows.map((r, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input aria-label="Kürzel" className="h-7 w-12 text-xs" maxLength={4} disabled={!edit} value={r.k} onChange={(e) => setRow(String(p.lp), i, { k: e.target.value })} />
                <Input aria-label="Grundleistung" className="h-7 flex-1 text-xs" disabled={!edit} value={r.text} onChange={(e) => setRow(String(p.lp), i, { text: e.target.value })} />
                <NumInput aria-label="Prozent" className="h-7 w-20 text-xs" disabled={!edit} value={r.pct} onChange={(v) => setRow(String(p.lp), i, { pct: v })} />
                <span className="text-xs">%</span>
                {edit && <Button size="icon-sm" variant="ghost" aria-label="Teilleistung entfernen" onClick={() => setData({ ...data, [String(p.lp)]: rows.filter((_, j) => j !== i) })}><Trash2Icon /></Button>}
              </div>
            ))}
            {edit && (
              <Button size="sm" variant="ghost" onClick={() => setData({ ...data, [String(p.lp)]: [...rows, { k: String.fromCharCode(97 + rows.length), text: '', pct: '0' }] })}>
                <PlusIcon /> Teilleistung
              </Button>
            )}
          </div>
        );
      })}
      <FormError error={save.error ?? reset.error} />
      {edit && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>Bewertung speichern</Button>
          {dirty && <Button size="sm" variant="ghost" onClick={() => setData(init())}>Änderungen verwerfen</Button>}
          {isOverride && (
            <Button size="sm" variant="outline" disabled={reset.isPending} onClick={() => reset.mutate()}>
              <RotateCcwIcon /> {hasOriginal ? 'Auf Siemon zurücksetzen' : 'Bewertung entfernen'}
            </Button>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Die Summe je Leistungsphase sollte der Bewertung der Phase entsprechen; abweichende Summen sind markiert. Im Ansatz lässt sich der Anteil jeder Teilleistung zusätzlich überschreiben.</p>
    </div>
  );
}

/* Weitere Regelwerke --------------------------------------------------------------------------------------- */

interface ProfileDraft {
  id?: string;
  ruleSetId: string;
  section: string;
  name: string;
  unit: 'eur' | 'ha' | 've';
  unitLabel: string;
  zones: number;
  costKgs: string[];
  phases: { lp: number; name: string; pct: string | null }[];
  cells: Cells;
  checked: boolean;
}

export function RuleSetsTab() {
  const catalog = useCatalog();
  const d = catalog.data;
  const [rsDraft, setRsDraft] = useState<{ id?: string; name: string; note: string } | null>(null);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const saveSet = useApiMutation(() => (rsDraft!.id ? { path: `/fee-catalog/rule-sets/${rsDraft!.id}`, method: 'PATCH', body: { name: rsDraft!.name, note: rsDraft!.note || null } } : { path: '/fee-catalog/rule-sets', method: 'POST', body: { name: rsDraft!.name, note: rsDraft!.note || null } }), CATALOG_KEYS);
  const delSet = useApiMutation((id: string) => ({ path: `/fee-catalog/rule-sets/${id}`, method: 'DELETE' }), CATALOG_KEYS);
  const delProfile = useApiMutation((id: string) => ({ path: `/fee-catalog/profiles/${id}`, method: 'DELETE' }), CATALOG_KEYS);
  const body = (x: ProfileDraft) => ({
    section: x.section,
    name: x.name,
    unit: x.unit,
    unitLabel: x.unitLabel || null,
    zones: x.zones,
    costKgs: x.unit === 'eur' && x.costKgs.length ? x.costKgs : null,
    phases: x.phases.map((p) => ({ lp: p.lp, name: p.name, pct: Number(p.pct ?? 0) })),
    rows: toRows(x.cells),
    unchecked: !x.checked,
  });
  const saveProfile = useApiMutation(() => (draft!.id ? { path: `/fee-catalog/profiles/${draft!.id}`, method: 'PUT', body: body(draft!) } : { path: `/fee-catalog/rule-sets/${draft!.ruleSetId}/profiles`, method: 'POST', body: body(draft!) }), CATALOG_KEYS);
  const edit = d?.canEdit ?? false;
  const draftErrors = draft ? tableRowErrors(toRows(draft.cells), draft.zones) : [];
  const phaseSum = draft ? draft.phases.reduce((s, p) => s + Number(p.pct ?? 0), 0) : 0;
  return (
    <Section title="Weitere Regelwerke (Leistungsbilder, Phasen und Tafeln pflegt das Büro)" actions={edit && <Button size="sm" variant="outline" onClick={() => setRsDraft({ name: '', note: '' })}><PlusIcon /> Regelwerk</Button>}>
      <FormError error={catalog.error ?? delSet.error ?? delProfile.error} />
      <p className="text-xs text-muted-foreground">
        Vorbelegt ist nur das Gerüst (Regelwerke, Leistungsbilder, Bezugsgröße, Phasenbezeichnungen) – ungeprüft und ohne Werte. Tafeln, Prozentsätze und anrechenbare Kostengruppen bitte aus den Heften bzw.
        Empfehlungen übernehmen und das Leistungsbild als geprüft markieren. Leistungsbilder ohne Tafel rechnen nur mit frei festgelegtem Grundhonorar.
      </p>
      {d?.ruleSets.map((rs) => (
        <div key={rs.id} className="space-y-2 rounded-md border p-3">
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-0 flex-1">
              <h4 className="text-sm font-medium">{rs.name} {rs.builtinKey ? <Badge variant="muted" className="ml-1">vorbelegt</Badge> : <Badge className="ml-1">eigen</Badge>}</h4>
              {rs.note && <p className="text-xs text-muted-foreground">{rs.note}</p>}
              {rs.hoaiProfile && <p className="text-xs">Leistungsbild der HOAI 2021 verwenden: {HOAI2021_PROFILES.find((p) => p.key === rs.hoaiProfile)?.name} ({HOAI2021_PROFILES.find((p) => p.key === rs.hoaiProfile)?.section}).</p>}
            </div>
            {edit && (
              <div className="flex gap-1">
                <Button size="icon-sm" variant="ghost" aria-label={`${rs.name} umbenennen`} onClick={() => setRsDraft({ id: rs.id, name: rs.name, note: rs.note ?? '' })}><PencilIcon /></Button>
                {!rs.builtinKey && <Button size="icon-sm" variant="ghost" aria-label={`${rs.name} löschen`} onClick={() => delSet.mutate(rs.id)}><Trash2Icon /></Button>}
              </div>
            )}
          </div>
          {rs.profiles.length > 0 && (
            <Table>
              <thead>
                <tr>
                  <Th>Leistungsbild</Th>
                  <Th>Bezugsgröße</Th>
                  <Th num>Zonen</Th>
                  <Th num>Phasen</Th>
                  <Th>Tafel</Th>
                  <Th num>verwendet</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {rs.profiles.map((p) => (
                  <Tr key={p.id}>
                    <Td>
                      {p.name} <span className="text-xs text-muted-foreground">{p.section}</span>
                      {p.unchecked && <Badge variant="outline" className="ml-1.5 text-amber-700 dark:text-amber-400">bitte prüfen</Badge>}
                    </Td>
                    <Td className="text-sm">{p.unitLabel ?? UNIT_LABELS[p.unit]}</Td>
                    <Td num>{p.zones}</Td>
                    <Td num>{p.phases.length} · {p.phases.reduce((s, x) => s + x.pct, 0).toLocaleString('de-DE')} %</Td>
                    <Td className="text-sm">{p.rows.length ? `${p.rows.length} Stufen` : <span className="text-muted-foreground">nicht gepflegt</span>}</Td>
                    <Td num>{p.usedIn || '—'}</Td>
                    <Td className="whitespace-nowrap text-right">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`${p.name} bearbeiten`}
                        onClick={() =>
                          setDraft({ id: p.id, ruleSetId: rs.id, section: p.section, name: p.name, unit: p.unit, unitLabel: p.unitLabel ?? '', zones: p.zones, costKgs: p.costKgs ?? [], phases: p.phases.map((x) => ({ ...x, pct: String(x.pct) })), cells: toCells(p.rows), checked: !p.unchecked })
                        }
                      >
                        <PencilIcon />
                      </Button>
                      {edit && p.usedIn === 0 && <Button size="icon-sm" variant="ghost" aria-label={`${p.name} löschen`} onClick={() => delProfile.mutate(p.id)}><Trash2Icon /></Button>}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
          {edit && !rs.hoaiProfile && (
            <Button size="sm" variant="ghost" onClick={() => setDraft({ ruleSetId: rs.id, section: rs.name.split(' – ')[0]!, name: '', unit: 'eur', unitLabel: '', zones: 3, costKgs: [], phases: [{ lp: 1, name: 'Leistungsphase 1', pct: '0' }], cells: [], checked: true })}>
              <PlusIcon /> Leistungsbild
            </Button>
          )}
        </div>
      ))}

      {rsDraft && (
        <FormDialog open onOpenChange={(o) => !o && setRsDraft(null)} title={rsDraft.id ? 'Regelwerk bearbeiten' : 'Regelwerk anlegen'} onSubmit={() => saveSet.mutate(undefined, { onSuccess: () => setRsDraft(null) })} pending={saveSet.isPending} error={saveSet.error}>
          <Field label="Bezeichnung">{(id) => <Input id={id} required value={rsDraft.name} onChange={(e) => setRsDraft({ ...rsDraft, name: e.target.value })} />}</Field>
          <Field label="Hinweis">{(id) => <Textarea id={id} value={rsDraft.note} onChange={(e) => setRsDraft({ ...rsDraft, note: e.target.value })} />}</Field>
        </FormDialog>
      )}

      {draft && (
        <FormDialog
          open
          wide
          onOpenChange={(o) => !o && setDraft(null)}
          title={draft.id ? `Leistungsbild ${draft.name}` : 'Leistungsbild anlegen'}
          submitLabel={edit ? 'Speichern' : 'Schließen'}
          onSubmit={() => (edit ? saveProfile.mutate(undefined, { onSuccess: () => setDraft(null) }) : setDraft(null))}
          pending={saveProfile.isPending}
          error={saveProfile.error}
        >
          <fieldset disabled={!edit} className="min-w-0 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Bezeichnung">{(id) => <Input id={id} required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}</Field>
              <Field label="Fundstelle (z. B. Heft, §)">{(id) => <Input id={id} required value={draft.section} onChange={(e) => setDraft({ ...draft, section: e.target.value })} />}</Field>
              <Field label="Bezugsgröße">
                {(id) => (
                  <Select id={id} value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value as ProfileDraft['unit'] })}>
                    {Object.entries(UNIT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Bezeichnung der Bezugsgröße (gedruckt)">{(id) => <Input id={id} placeholder="z. B. Verkehrswert (€)" value={draft.unitLabel} onChange={(e) => setDraft({ ...draft, unitLabel: e.target.value })} />}</Field>
              <Field label="Honorarzonen">
                {(id) => (
                  <Select id={id} value={draft.zones} onChange={(e) => {
                    const zones = Number(e.target.value);
                    setDraft({ ...draft, zones, cells: draft.cells.map((r) => Array.from({ length: 1 + zones * 2 }, (_, j) => r[j] ?? null)) });
                  }}>
                    {[1, 2, 3, 4, 5].map((z) => <option key={z} value={z}>{z} ({ZONE_LABELS.slice(0, z).join(', ')})</option>)}
                  </Select>
                )}
              </Field>
              <Checkbox className="mt-6" label="vom Büro geprüft" checked={draft.checked} onChange={(e) => setDraft({ ...draft, checked: e.target.checked })} />
            </div>
            {draft.unit === 'eur' && (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Anrechenbare Kostengruppen bei Übernahme aus der Kostenermittlung (keine Auswahl = KG 300 + 400):</p>
                <div className="flex flex-wrap gap-3">
                  {['100', '200', '300', '400', '500', '600', '700', '800'].map((kg) => (
                    <Checkbox key={kg} className="text-xs" label={`KG ${kg}`} checked={draft.costKgs.includes(kg)} onChange={(e) => setDraft({ ...draft, costKgs: e.target.checked ? [...draft.costKgs, kg].sort() : draft.costKgs.filter((x) => x !== kg) })} />
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-1">
              <p className="text-sm font-medium">Leistungsphasen <span className={cn('num text-xs font-normal', Math.round(phaseSum * 100) !== 10_000 ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>Summe {phaseSum.toLocaleString('de-DE')} %</span></p>
              {draft.phases.map((p, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="num w-10 text-xs text-muted-foreground">LP {p.lp}</span>
                  <Input aria-label={`Bezeichnung LP ${p.lp}`} className="h-8 flex-1" value={p.name} onChange={(e) => setDraft({ ...draft, phases: draft.phases.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                  <NumInput aria-label={`Anteil LP ${p.lp}`} className="h-8 w-20" value={p.pct} onChange={(v) => setDraft({ ...draft, phases: draft.phases.map((x, j) => (j === i ? { ...x, pct: v } : x)) })} />
                  <span className="text-xs">%</span>
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={`LP ${p.lp} entfernen`} onClick={() => setDraft({ ...draft, phases: draft.phases.filter((_, j) => j !== i) })}><Trash2Icon /></Button>
                </div>
              ))}
              {draft.phases.length < 9 && (
                <Button type="button" size="sm" variant="ghost" onClick={() => setDraft({ ...draft, phases: [...draft.phases, { lp: Math.max(0, ...draft.phases.map((x) => x.lp)) + 1, name: `Leistungsphase ${draft.phases.length + 1}`, pct: '0' }] })}>
                  <PlusIcon /> Phase
                </Button>
              )}
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium">Honorartafel</p>
              <RowsEditor zones={draft.zones} cells={draft.cells} edit={edit} onChange={(cells) => setDraft({ ...draft, cells })} />
              {draftErrors.length > 0 && <p role="alert" className="text-xs text-destructive">{draftErrors.slice(0, 3).join(' ')}</p>}
            </div>
          </fieldset>
        </FormDialog>
      )}
    </Section>
  );
}

/* Leistungstext-Vorlagen ----------------------------------------------------------------------------------- */

type TemplateDraft = Omit<OwnTemplate, 'id' | 'sort'> & { id?: string };
const KINDS = Object.keys(ITEM_KIND_LABELS) as ItemKind[];

export function TextTemplatesTab() {
  const { own, ownRaw, builtin, canEdit, error } = useTextTemplates();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [lp, setLp] = useState<number | null>(null);
  const [source, setSource] = useState<'own' | 'builtin'>('own');
  const [draft, setDraft] = useState<TemplateDraft | null>(null);
  const keys = [['fee-text-templates']];
  const bodyOf = (x: TemplateDraft) => ({
    parentId: x.parentId,
    category: x.category,
    kind: x.kind,
    label: x.label,
    detailText: x.detailText,
    calc: x.calc,
    pct: x.calc === 'pct' ? x.pct : null,
    pctBasis: x.calc === 'pct' ? x.pctBasis : null,
    qty: x.calc === 'qty' ? x.qty : null,
    unit: x.calc === 'qty' ? x.unit : null,
    unitPriceCents: x.calc === 'qty' ? x.unitPriceCents : null,
    amountCents: x.calc === 'flat' ? x.amountCents : null,
    profileKeys: x.profileKeys,
    lps: x.lps,
  });
  const save = useApiMutation(() => (draft!.id ? { path: `/fee-text-templates/${draft!.id}`, method: 'PUT', body: bodyOf(draft!) } : { path: '/fee-text-templates', method: 'POST', body: bodyOf(draft!) }), keys);
  const del = useApiMutation((id: string) => ({ path: `/fee-text-templates/${id}`, method: 'DELETE' }), keys);
  const list = source === 'own' ? own : builtin;
  const categories = [...new Set(list.map((t) => t.category))].sort();
  const shown = list.filter((t) => templateMatches(t, { query, category, lp, profileKey: null }));
  const empty = (over: Partial<TemplateDraft> = {}): TemplateDraft => ({ parentId: null, category: category || 'Allgemein', kind: 'special', label: '', detailText: null, calc: 'flat', pct: null, pctBasis: null, qty: null, unit: null, unitPriceCents: null, amountCents: 0, profileKeys: null, lps: null, ...over });
  const copy = (t: TextTemplate) => setDraft(empty({ category: t.category, kind: t.kind, label: t.label, detailText: t.detailText, calc: t.calc, pct: t.pct, pctBasis: t.pctBasis, amountCents: t.amountCents, profileKeys: t.profileKeys, lps: t.lps }));
  const row = (t: TextTemplate, child = false) => (
    <li key={t.id} className={cn('flex items-start gap-2 px-3 py-1.5 text-sm', child && 'pl-8 text-xs')}>
      <div className="min-w-0 flex-1">
        <p>{t.label}</p>
        <p className="text-xs text-muted-foreground">
          {ITEM_KIND_LABELS[t.kind]}
          {t.lps && ` · LPH ${t.lps.join(', ')}`}
          {t.profileKeys?.length ? ` · ${t.profileKeys.map((k) => HOAI2021_PROFILES.find((p) => p.key === k)?.name ?? k).join(', ')}` : ''}
          {templateValue(t) && ` · ${templateValue(t)}`}
        </p>
      </div>
      {canEdit && t.builtin && <Button size="icon-sm" variant="ghost" aria-label="als eigene Vorlage kopieren" title="als eigene Vorlage kopieren" onClick={() => copy(t)}><CopyIcon /></Button>}
      {canEdit && !t.builtin && (
        <>
          {!child && <Button size="icon-sm" variant="ghost" aria-label="Unterposition anlegen" title="Unterposition" onClick={() => setDraft(empty({ parentId: t.id, category: t.category, kind: t.kind, calc: 'qty', unit: 'h', qty: '0', unitPriceCents: 0, amountCents: null }))}><PlusIcon /></Button>}
          <Button size="icon-sm" variant="ghost" aria-label="bearbeiten" onClick={() => setDraft({ ...ownRaw.find((x) => x.id === t.id)! })}><PencilIcon /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="löschen" onClick={() => del.mutate(t.id)}><Trash2Icon /></Button>
        </>
      )}
    </li>
  );
  return (
    <Section title="Leistungstext-Vorlagen" actions={canEdit && <Button size="sm" variant="outline" onClick={() => setDraft(empty())}><PlusIcon /> Vorlage</Button>}>
      <FormError error={error ?? del.error} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Herkunft">
          <Button size="sm" variant={source === 'own' ? 'secondary' : 'ghost'} className="h-7" aria-pressed={source === 'own'} onClick={() => { setSource('own'); setCategory(''); }}>Eigene ({ownRaw.length})</Button>
          <Button size="sm" variant={source === 'builtin' ? 'secondary' : 'ghost'} className="h-7" aria-pressed={source === 'builtin'} onClick={() => { setSource('builtin'); setCategory(''); }}>Mitgeliefert ({builtin.length})</Button>
        </div>
        <Input aria-label="Stichwort" placeholder="Stichwort" className="h-8 max-w-60" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Select aria-label="Kategorie" className="h-8 max-w-72" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">alle Kategorien</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
        <Select aria-label="Leistungsphase" className="h-8 w-28" value={lp ?? ''} onChange={(e) => setLp(e.target.value ? Number(e.target.value) : null)}>
          <option value="">alle LPH</option>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((x) => <option key={x} value={x}>LPH {x}</option>)}
        </Select>
      </div>
      {shown.length === 0 ? (
        <EmptyState>{source === 'own' ? 'Noch keine eigenen Vorlagen. Mitgelieferte Texte lassen sich als eigene Vorlage kopieren und mit Betrag, Einheit und Unterpositionen ergänzen.' : 'Keine passenden Texte.'}</EmptyState>
      ) : (
        <ul className="max-h-[32rem] divide-y overflow-y-auto rounded-md border">
          {categories
            .filter((c) => shown.some((t) => t.category === c))
            .map((c) => (
              <li key={c}>
                <p className="bg-muted/40 px-3 py-1 text-xs font-medium">{c}</p>
                <ul className="divide-y">{shown.filter((t) => t.category === c).map((t) => [row(t), ...t.children.map((ch) => row(ch, true))])}</ul>
              </li>
            ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">Mitgeliefert: Besondere Leistungen der HOAI 2021 (Anlagen 9–15, Wortlaut teils verdichtet) und Nebenkosten nach § 14. AHO-Texte folgen, sobald die Hefte vorliegen.</p>

      {draft && (
        <FormDialog open wide onOpenChange={(o) => !o && setDraft(null)} title={draft.id ? 'Vorlage bearbeiten' : draft.parentId ? 'Unterposition anlegen' : 'Vorlage anlegen'} onSubmit={() => save.mutate(undefined, { onSuccess: () => setDraft(null) })} pending={save.isPending} error={save.error}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Kategorie">{(id) => <Input id={id} required list="fee-template-categories" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} />}</Field>
            <datalist id="fee-template-categories">{[...new Set(ownRaw.map((t) => t.category))].map((c) => <option key={c} value={c} />)}</datalist>
            <Field label="Art">
              {(id) => (
                <Select id={id} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as ItemKind })}>
                  {KINDS.map((k) => <option key={k} value={k}>{ITEM_KIND_LABELS[k]}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Bezeichnung" className="sm:col-span-2">{(id) => <Input id={id} required maxLength={200} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />}</Field>
            <Field label="Detailtext" className="sm:col-span-2">{(id) => <Textarea id={id} maxLength={2000} value={draft.detailText ?? ''} onChange={(e) => setDraft({ ...draft, detailText: e.target.value || null })} />}</Field>
            <Field label="Berechnung">
              {(id) => (
                <Select id={id} value={draft.calc} onChange={(e) => setDraft({ ...draft, calc: e.target.value as TemplateDraft['calc'] })}>
                  <option value="flat">pauschal</option>
                  <option value="qty">Menge × Einheitspreis</option>
                  <option value="pct">prozentual</option>
                </Select>
              )}
            </Field>
            {draft.calc === 'flat' && <Field label="Betrag €">{(id) => <MoneyInput id={id} cents={draft.amountCents} onChange={(c) => setDraft({ ...draft, amountCents: c })} />}</Field>}
            {draft.calc === 'pct' && <Field label="%">{(id) => <NumInput id={id} value={draft.pct} onChange={(v) => setDraft({ ...draft, pct: v })} />}</Field>}
            {draft.calc === 'qty' && (
              <div className="flex gap-2">
                <Field label="Menge">{(id) => <NumInput id={id} className="w-24" value={draft.qty} onChange={(v) => setDraft({ ...draft, qty: v })} />}</Field>
                <Field label="Einheit">{(id) => <Input id={id} className="w-20" value={draft.unit ?? ''} onChange={(e) => setDraft({ ...draft, unit: e.target.value || null })} />}</Field>
                <Field label="Einheitspreis €">{(id) => <MoneyInput id={id} className="w-28" cents={draft.unitPriceCents} onChange={(c) => setDraft({ ...draft, unitPriceCents: c })} />}</Field>
              </div>
            )}
            <div className="space-y-1 sm:col-span-2">
              <p className="text-xs text-muted-foreground">Leistungsphasen (keine Auswahl = alle)</p>
              <div className="flex flex-wrap gap-3">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((x) => (
                  <Checkbox key={x} className="text-xs" label={`LPH ${x}`} checked={draft.lps?.includes(x) ?? false} onChange={(e) => {
                    const next = e.target.checked ? [...(draft.lps ?? []), x].sort() : (draft.lps ?? []).filter((y) => y !== x);
                    setDraft({ ...draft, lps: next.length ? next : null });
                  }} />
                ))}
              </div>
            </div>
          </div>
        </FormDialog>
      )}
    </Section>
  );
}
