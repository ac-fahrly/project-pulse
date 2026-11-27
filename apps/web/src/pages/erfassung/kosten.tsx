/**
 * 6.3 Kostenbuchung: eine Buchungsmaske für alle Kosten mit Bezugszeitraum, Aufteilung auf Kostenstellen und
 * Phasen, Wiederholung und Kennzeichen „geplant“; Tabellenmaske für viele Belege; CSV-Import mit festem
 * Feldsatz; Hauptbuch je Monat und Kostenart (2.2). Kosten negativ.
 */
import { useQuery } from '@tanstack/react-query';
import { ChevronLeftIcon, ChevronRightIcon, PencilIcon, PlusIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import { useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/filters';
import { Checkbox, EmptyState, Field, FormError, Section, Select, Table, Tabs, TabsContent, TabsList, TabsTrigger, Td, Textarea, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { centsToInput, fmtDate, fmtEuro, parseEuro, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import type { CostBookingRow, CostLookups } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';

const INTERVALS = { daily: 'täglich', weekly: 'wöchentlich', monthly: 'monatlich', quarterly: 'vierteljährlich', yearly: 'jährlich' } as const;
const keys = [['costs'], ['posting-summary']];

export function CostsPage() {
  const [year, setYear] = useState(Number(today().slice(0, 4)));
  const [dialog, setDialog] = useState<null | 'new' | 'table' | 'import' | CostBookingRow>(null);
  return (
    <PageBody className="max-w-7xl">
      <HeaderActions>
        <div className="flex items-center">
          <Button variant="ghost" size="icon-sm" aria-label="Vorjahr" onClick={() => setYear(year - 1)}><ChevronLeftIcon /></Button>
          <span className="num w-14 text-center text-sm font-medium">{year}</span>
          <Button variant="ghost" size="icon-sm" aria-label="Folgejahr" onClick={() => setYear(year + 1)}><ChevronRightIcon /></Button>
        </div>
        <Button size="sm" variant="outline" onClick={() => setDialog('import')}><UploadIcon /> CSV-Import</Button>
        <Button size="sm" variant="outline" onClick={() => setDialog('table')}>Tabellenmaske</Button>
        <Button size="sm" onClick={() => setDialog('new')}><PlusIcon /> Kosten buchen</Button>
      </HeaderActions>
      <Tabs defaultValue="buchungen">
        <TabsList>
          <TabsTrigger value="buchungen">Buchungen</TabsTrigger>
          <TabsTrigger value="hauptbuch">Hauptbuch je Monat</TabsTrigger>
        </TabsList>
        <TabsContent value="buchungen"><BookingList year={year} onEdit={(b) => setDialog(b)} /></TabsContent>
        <TabsContent value="hauptbuch"><Ledger year={year} /></TabsContent>
      </Tabs>
      {(dialog === 'new' || (dialog && typeof dialog === 'object')) && <BookingDialog existing={typeof dialog === 'object' ? dialog : null} onClose={() => setDialog(null)} />}
      {dialog === 'table' && <TableMaskDialog onClose={() => setDialog(null)} />}
      {dialog === 'import' && <ImportDialog onClose={() => setDialog(null)} />}
    </PageBody>
  );
}

function modeLabel(b: CostBookingRow) {
  if (b.mode === 'spread') return `${fmtDate(b.periodFrom)}–${fmtDate(b.periodTo)}, ${INTERVALS[b.interval as keyof typeof INTERVALS] ?? b.interval}`;
  if (b.mode === 'recurring') return `${INTERVALS[b.interval as keyof typeof INTERVALS] ?? b.interval} bis ${fmtDate(b.recurrenceUntil)}`;
  return 'einmalig';
}

function BookingList({ year, onEdit }: { year: number; onEdit: (b: CostBookingRow) => void }) {
  const costs = useQuery(q.costs(year));
  const [filter, setFilter] = useState('');
  const del = useApiMutation((id: string) => ({ path: `/costs/${id}`, method: 'DELETE' }), keys);
  const rows = (costs.data ?? []).filter((b) => !filter || `${b.text} ${b.costType} ${b.documentNo ?? ''} ${b.splits.map((s) => s.label).join(' ')}`.toLowerCase().includes(filter.toLowerCase()));
  return (
    <div className="space-y-3">
      <SearchInput value={filter} onChange={setFilter} placeholder="Text, Kostenart, Kostenstelle, Beleg" className="max-w-sm" />
      <FormError error={del.error ?? costs.error} />
      {rows.length === 0 ? (
        <EmptyState>Keine Buchungen.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr><Th>Datum</Th><Th>Buchungstext</Th><Th className="hidden md:table-cell">Kostenart</Th><Th className="hidden lg:table-cell">Kostenstelle</Th><Th className="hidden md:table-cell">Verteilung</Th><Th num>Betrag</Th><Th className="w-20" /></tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <Tr key={b.id}>
                <Td className="num whitespace-nowrap">{fmtDate(b.documentDate)}</Td>
                <Td>
                  {b.text}
                  {b.documentNo && <span className="num ml-1.5 text-xs text-muted-foreground">{b.documentNo}</span>}
                  <span className="ml-1.5 space-x-1">
                    {b.isPlanned && <Badge variant="outline">geplant</Badge>}
                    {b.isImputed && <Badge variant="outline">kalkulatorisch</Badge>}
                    {b.source === 'import' && <Badge variant="muted">Import</Badge>}
                  </span>
                </Td>
                <Td className="hidden md:table-cell">{b.costType}</Td>
                <Td className="hidden text-xs lg:table-cell">{b.splits.map((s) => `${s.label}${b.splits.length > 1 ? ` (${Number(s.sharePct).toLocaleString('de-DE')} %)` : ''}`).join(' · ')}</Td>
                <Td className="hidden text-xs text-muted-foreground md:table-cell">{modeLabel(b)}</Td>
                <Td num className={cn(b.amountCents < 0 ? '' : 'text-primary')}>{fmtEuro(b.amountCents)}</Td>
                <Td className="whitespace-nowrap text-right">
                  <Button variant="ghost" size="icon-sm" aria-label="Buchung bearbeiten" onClick={() => onEdit(b)}><PencilIcon /></Button>
                  <Button variant="ghost" size="icon-sm" aria-label="Buchung löschen" onClick={() => del.mutate(b.id)}><Trash2Icon /></Button>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}

function Ledger({ year }: { year: number }) {
  const summary = useQuery(q.postingSummary(year));
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}-01`);
  const types = [...new Map((summary.data ?? []).map((r) => [r.number, r.name])).entries()].sort((a, b) => a[0] - b[0]);
  const cell = (n: number, m: string) => (summary.data ?? []).filter((r) => r.number === n && r.month === m).reduce((s, r) => s + r.amountCents, 0);
  if (types.length === 0) return <EmptyState>Keine Buchungen in {year}.</EmptyState>;
  return (
    <div className="space-y-2">
      <Table className="text-xs">
        <thead>
          <tr>
            <Th>Kostenart</Th>
            {months.map((m) => <Th key={m} num>{new Date(`${m}T00:00:00Z`).toLocaleDateString('de-DE', { month: 'short', timeZone: 'UTC' })}</Th>)}
            <Th num>Jahr</Th>
          </tr>
        </thead>
        <tbody>
          {types.map(([n, name]) => (
            <Tr key={n}>
              <Td className="whitespace-nowrap"><span className="num mr-1">{n}</span>{name}</Td>
              {months.map((m) => <Td key={m} num>{cell(n, m) ? (cell(n, m) / 100).toLocaleString('de-DE', { maximumFractionDigits: 0 }) : ''}</Td>)}
              <Td num className="font-semibold">{(months.reduce((s, m) => s + cell(n, m), 0) / 100).toLocaleString('de-DE', { maximumFractionDigits: 0 })}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      <p className="text-xs text-muted-foreground">Beträge in €, Kosten negativ. Enthält Lohnkosten aus dem Mitarbeiterstamm (2.1.3), geplante und kalkulatorische Buchungen. Erlöse folgen mit den Rechnungen (Phase 7).</p>
    </div>
  );
}

/* Buchungsmaske ----------------------------------------------------------------------------------- */

type SplitDraft = { kind: 'ou' | 'project'; orgUnitId: string; projectId: string; phaseId: string; share: string };
type Draft = {
  text: string;
  documentNo: string;
  documentDate: string;
  costTypeId: string;
  amount: string;
  isCredit: boolean;
  isPlanned: boolean;
  isImputed: boolean;
  mode: 'once' | 'spread' | 'recurring';
  interval: keyof typeof INTERVALS;
  periodFrom: string;
  periodTo: string;
  recurrenceUntil: string;
  vatRatePct: string;
  dueDate: string;
  splits: SplitDraft[];
};

const emptyDraft = (lk?: CostLookups): Draft => ({
  text: '',
  documentNo: '',
  documentDate: today(),
  costTypeId: '',
  amount: '',
  isCredit: false,
  isPlanned: false,
  isImputed: false,
  mode: 'once',
  interval: 'monthly',
  periodFrom: '',
  periodTo: '',
  recurrenceUntil: '',
  vatRatePct: '19',
  dueDate: '',
  splits: [{ kind: 'ou', orgUnitId: lk?.orgUnits[0]?.id ?? '', projectId: '', phaseId: '', share: '100' }],
});

function toBody(d: Draft) {
  const cents = parseEuro(d.amount);
  if (!cents) throw new Error('Betrag in Euro eingeben, z. B. 1.250,00');
  return {
    text: d.text,
    documentNo: d.documentNo || null,
    documentDate: d.documentDate,
    costTypeId: d.costTypeId,
    amountCents: cents,
    isCredit: d.isCredit,
    isPlanned: d.isPlanned,
    isImputed: d.isImputed,
    mode: d.mode,
    interval: d.mode === 'once' ? 'once' : d.interval,
    periodFrom: d.mode === 'spread' ? d.periodFrom : null,
    periodTo: d.mode === 'spread' ? d.periodTo : null,
    recurrenceUntil: d.mode === 'recurring' ? d.recurrenceUntil : null,
    vatRatePct: d.vatRatePct || null,
    dueDate: d.dueDate || null,
    splits: d.splits.map((s) => ({
      orgUnitId: s.kind === 'ou' ? s.orgUnitId : null,
      projectId: s.kind === 'project' ? s.projectId : null,
      phaseId: s.kind === 'project' ? s.phaseId || null : null,
      sharePct: s.share.replace(',', '.'),
    })),
  };
}

function fromRow(b: CostBookingRow): Draft {
  return {
    text: b.text,
    documentNo: b.documentNo ?? '',
    documentDate: b.documentDate,
    costTypeId: b.costTypeId,
    amount: centsToInput(Math.abs(b.amountCents)),
    isCredit: b.amountCents > 0,
    isPlanned: b.isPlanned,
    isImputed: b.isImputed,
    mode: b.mode,
    interval: (b.interval === 'once' ? 'monthly' : b.interval) as Draft['interval'],
    periodFrom: b.periodFrom ?? '',
    periodTo: b.periodTo ?? '',
    recurrenceUntil: b.recurrenceUntil ?? '',
    vatRatePct: b.vatRatePct ?? '',
    dueDate: b.dueDate ?? '',
    splits: b.splits.map((s) => ({ kind: s.orgUnitId ? 'ou' : 'project', orgUnitId: s.orgUnitId ?? '', projectId: s.projectId ?? '', phaseId: s.phaseId ?? '', share: Number(s.sharePct).toLocaleString('de-DE') })),
  };
}

function CostTypeSelect({ lk, value, onChange, id }: { lk?: CostLookups; value: string; onChange: (v: string) => void; id?: string }) {
  return (
    <Select id={id} required value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Kostenart wählen …</option>
      {lk?.costTypes.map((t) => <option key={t.id} value={t.id}>{t.number} {t.name}{t.isPassThrough ? ' (durchlaufend)' : ''}</option>)}
    </Select>
  );
}

function BookingDialog({ existing, onClose }: { existing: CostBookingRow | null; onClose: () => void }) {
  const lookups = useQuery(q.costLookups);
  const lk = lookups.data;
  const [d, setD] = useState<Draft>(() => (existing ? fromRow(existing) : emptyDraft(lk)));
  const save = useApiMutation(() => (existing ? { path: `/costs/${existing.id}`, method: 'PUT', body: toBody(d) } : { path: '/costs', method: 'POST', body: toBody(d) }), keys);
  const set = (patch: Partial<Draft>) => setD({ ...d, ...patch });
  const setSplit = (i: number, patch: Partial<SplitDraft>) => set({ splits: d.splits.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const sum = d.splits.reduce((s, x) => s + Number(x.share.replace(',', '.') || 0), 0);
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={existing ? 'Buchung bearbeiten' : 'Kosten buchen'}
      description="Kosten werden negativ gebucht (2.2). Personalkosten kommen aus dem Mitarbeiterstamm, Erlöse aus den Rechnungen."
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      pending={save.isPending}
      error={save.error}
      wide
    >
      <div className="grid gap-4 sm:grid-cols-6">
        <Field label="Buchungstext" className="sm:col-span-4">{(id) => <Input id={id} required value={d.text} onChange={(e) => set({ text: e.target.value })} />}</Field>
        <Field label="Belegnummer" className="sm:col-span-2">{(id) => <Input id={id} value={d.documentNo} onChange={(e) => set({ documentNo: e.target.value })} />}</Field>
        <Field label="Belegdatum" className="sm:col-span-2">{(id) => <Input id={id} type="date" required value={d.documentDate} onChange={(e) => set({ documentDate: e.target.value })} />}</Field>
        <Field label="Kostenart" className="sm:col-span-4">{(id) => <CostTypeSelect id={id} lk={lk} value={d.costTypeId} onChange={(v) => set({ costTypeId: v })} />}</Field>
        <Field label="Betrag netto (€)" className="sm:col-span-2">{(id) => <Input id={id} className="num" required inputMode="decimal" value={d.amount} onChange={(e) => set({ amount: e.target.value })} />}</Field>
        <Field label="USt %" hint="für die Liquidität (9.4)">{(id) => <Input id={id} className="num" inputMode="decimal" value={d.vatRatePct} onChange={(e) => set({ vatRatePct: e.target.value })} />}</Field>
        <Field label="fällig am" className="sm:col-span-2">{(id) => <Input id={id} type="date" value={d.dueDate} onChange={(e) => set({ dueDate: e.target.value })} />}</Field>
        <div className="flex flex-wrap items-end gap-4 sm:col-span-6">
          <Checkbox label="geplant (Forecast/Liquidität)" checked={d.isPlanned} onChange={(e) => set({ isPlanned: e.target.checked })} />
          <Checkbox label="kalkulatorisch (ohne Ausgabe)" checked={d.isImputed} onChange={(e) => set({ isImputed: e.target.checked })} />
          <Checkbox label="Gutschrift" checked={d.isCredit} onChange={(e) => set({ isCredit: e.target.checked })} />
        </div>
        <Field label="Verteilung" className="sm:col-span-2">
          {(id) => (
            <Select id={id} value={d.mode} onChange={(e) => set({ mode: e.target.value as Draft['mode'] })}>
              <option value="once">einmalig zum Belegdatum</option>
              <option value="spread">über Bezugszeitraum verteilen</option>
              <option value="recurring">regelmäßig wiederholen</option>
            </Select>
          )}
        </Field>
        {d.mode !== 'once' && (
          <Field label="Intervall" className="sm:col-span-2">
            {(id) => (
              <Select id={id} value={d.interval} onChange={(e) => set({ interval: e.target.value as Draft['interval'] })}>
                {Object.entries(INTERVALS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            )}
          </Field>
        )}
        {d.mode === 'spread' && (
          <>
            <Field label="Bezugszeitraum von">{(id) => <Input id={id} type="date" required value={d.periodFrom} onChange={(e) => set({ periodFrom: e.target.value })} />}</Field>
            <Field label="bis">{(id) => <Input id={id} type="date" required value={d.periodTo} onChange={(e) => set({ periodTo: e.target.value })} />}</Field>
          </>
        )}
        {d.mode === 'recurring' && <Field label="wiederholen bis" className="sm:col-span-2">{(id) => <Input id={id} type="date" required value={d.recurrenceUntil} onChange={(e) => set({ recurrenceUntil: e.target.value })} />}</Field>}
      </div>
      <Section
        title={`Kostenstellen (Summe ${sum.toLocaleString('de-DE')} %)`}
        actions={<Button type="button" size="sm" variant="outline" onClick={() => set({ splits: [...d.splits, { kind: 'ou', orgUnitId: lk?.orgUnits[0]?.id ?? '', projectId: '', phaseId: '', share: String(Math.max(0, 100 - sum)) }] })}><PlusIcon /> Aufteilen</Button>}
      >
        {d.splits.map((s, i) => (
          <div key={i} className="grid items-end gap-2 sm:grid-cols-[9rem_1fr_1fr_6rem_auto]">
            <Field label="Kostenstelle">
              {(id) => (
                <Select id={id} value={s.kind} onChange={(e) => setSplit(i, { kind: e.target.value as SplitDraft['kind'] })}>
                  <option value="ou">Organisationseinheit</option>
                  <option value="project">Projekt</option>
                </Select>
              )}
            </Field>
            {s.kind === 'ou' ? (
              <Field label="Einheit" className="sm:col-span-2">
                {(id) => (
                  <Select id={id} value={s.orgUnitId} onChange={(e) => setSplit(i, { orgUnitId: e.target.value })}>
                    {lk?.orgUnits.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </Select>
                )}
              </Field>
            ) : (
              <>
                <Field label="Projekt">
                  {(id) => (
                    <Select id={id} required value={s.projectId} onChange={(e) => setSplit(i, { projectId: e.target.value, phaseId: '' })}>
                      <option value="">wählen …</option>
                      {lk?.projects.map((p) => <option key={p.id} value={p.id}>{p.number} {p.name}</option>)}
                    </Select>
                  )}
                </Field>
                <Field label="Phase">
                  {(id) => (
                    <Select id={id} value={s.phaseId} onChange={(e) => setSplit(i, { phaseId: e.target.value })}>
                      <option value="">—</option>
                      {lk?.phases.filter((p) => p.projectId === s.projectId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </Select>
                  )}
                </Field>
              </>
            )}
            <Field label="Anteil %">{(id) => <Input id={id} className="num" inputMode="decimal" value={s.share} onChange={(e) => setSplit(i, { share: e.target.value })} />}</Field>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Zeile entfernen" disabled={d.splits.length === 1} onClick={() => set({ splits: d.splits.filter((_, j) => j !== i) })}><Trash2Icon /></Button>
          </div>
        ))}
      </Section>
    </FormDialog>
  );
}

/* Tabellenmaske ----------------------------------------------------------------------------------- */

type Row = { text: string; documentNo: string; documentDate: string; costTypeId: string; amount: string; center: string; isPlanned: boolean };

function TableMaskDialog({ onClose }: { onClose: () => void }) {
  const lookups = useQuery(q.costLookups);
  const lk = lookups.data;
  const blank = (): Row => ({ text: '', documentNo: '', documentDate: today(), costTypeId: '', amount: '', center: lk?.orgUnits[0] ? `ou:${lk.orgUnits[0].id}` : '', isPlanned: false });
  const [rows, setRows] = useState<Row[]>(() => [blank(), blank(), blank()]);
  const save = useApiMutation(() => {
    const filled = rows.filter((r) => r.text || r.amount);
    if (filled.length === 0) throw new Error('Mindestens eine Zeile ausfüllen.');
    const bookings = filled.map((r, i) => {
      const cents = parseEuro(r.amount);
      if (!cents) throw new Error(`Zeile ${i + 1}: Betrag fehlt.`);
      const [kind, id] = r.center.split(':');
      return {
        text: r.text,
        documentNo: r.documentNo || null,
        documentDate: r.documentDate,
        costTypeId: r.costTypeId,
        amountCents: cents,
        isPlanned: r.isPlanned,
        splits: [{ orgUnitId: kind === 'ou' ? id : null, projectId: kind === 'project' ? id : null, sharePct: '100' }],
      };
    });
    return { path: '/costs/batch', method: 'POST', body: { bookings } };
  }, keys);
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Tabellenmaske: viele Belege" description="Dieselbe Buchungsmaske als Tabelle (6.3). Gespeichert wird alles oder nichts." onSubmit={() => save.mutate(undefined, { onSuccess: onClose })} pending={save.isPending} error={save.error} wide>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[46rem] text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="pb-1">Datum</th><th className="pb-1">Text</th><th className="pb-1">Beleg</th><th className="pb-1">Kostenart</th><th className="pb-1">Kostenstelle</th><th className="pb-1 text-right">Betrag €</th><th className="pb-1">gepl.</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="pr-1 pb-1"><Input type="date" className="h-8 w-36" value={r.documentDate} onChange={(e) => set(i, { documentDate: e.target.value })} aria-label={`Zeile ${i + 1} Datum`} /></td>
                <td className="pr-1 pb-1"><Input className="h-8" value={r.text} onChange={(e) => set(i, { text: e.target.value })} aria-label={`Zeile ${i + 1} Text`} /></td>
                <td className="pr-1 pb-1"><Input className="h-8 w-24" value={r.documentNo} onChange={(e) => set(i, { documentNo: e.target.value })} aria-label={`Zeile ${i + 1} Beleg`} /></td>
                <td className="pr-1 pb-1"><CostTypeSelect lk={lk} value={r.costTypeId} onChange={(v) => set(i, { costTypeId: v })} /></td>
                <td className="pr-1 pb-1">
                  <Select className="h-8" value={r.center} onChange={(e) => set(i, { center: e.target.value })} aria-label={`Zeile ${i + 1} Kostenstelle`}>
                    <optgroup label="Organisationseinheiten">{lk?.orgUnits.map((u) => <option key={u.id} value={`ou:${u.id}`}>{u.name}</option>)}</optgroup>
                    <optgroup label="Projekte">{lk?.projects.map((p) => <option key={p.id} value={`project:${p.id}`}>{p.number} {p.name}</option>)}</optgroup>
                  </Select>
                </td>
                <td className="pr-1 pb-1"><Input className="num h-8 w-28 text-right" inputMode="decimal" value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} aria-label={`Zeile ${i + 1} Betrag`} /></td>
                <td className="pb-1 text-center"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={r.isPlanned} onChange={(e) => set(i, { isPlanned: e.target.checked })} aria-label={`Zeile ${i + 1} geplant`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button type="button" size="sm" variant="outline" onClick={() => setRows([...rows, blank()])}><PlusIcon /> Zeile</Button>
    </FormDialog>
  );
}

/* CSV-Import -------------------------------------------------------------------------------------- */

const SAMPLE = 'Buchungstext;Datum;Intervall;Betrag;Kostenart;Bis;Kostenstelle;Phase;Belegnummer;Geplant\nVersicherung;01.01.2027;jährlich;1.800,00;2500;;;;V-1;\nPlotkosten;15.01.2027;einmalig;120,50;2700;;2026-001;LP5;D-9;';

function ImportDialog({ onClose }: { onClose: () => void }) {
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<{ rows: { line: number; text: string; date: string; amountCents: number; costType: string; center: string; error: string | null }[]; errors: number; committed: boolean } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const keysToRefresh = useApiMutation(() => ({ path: '/costs/import', method: 'POST', body: { csv, commit: true } }), keys);
  const check = async () => {
    setError(null);
    try {
      setPreview(await api('/costs/import', { method: 'POST', body: { csv, commit: false } }));
    } catch (e) {
      setError(e);
    }
  };
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="CSV-Import Kosten"
      description="Fester Feldsatz, Semikolon getrennt. Pflicht: Buchungstext, Datum, Intervall, Betrag, Kostenart. Kostenstelle = Projektnummer oder Name der Einheit (leer = Firma). Personalkosten nicht über diesen Weg (6.3)."
      onSubmit={() => (preview && preview.errors === 0 ? keysToRefresh.mutate(undefined, { onSuccess: onClose }) : void check())}
      submitLabel={preview && preview.errors === 0 ? `${preview.rows.length} Buchungen übernehmen` : 'Prüfen'}
      pending={keysToRefresh.isPending}
      error={error ?? keysToRefresh.error}
      wide
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="file"
          accept=".csv,text/csv"
          className="text-sm"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) {
              setCsv(await f.text());
              setPreview(null);
            }
          }}
          aria-label="CSV-Datei"
        />
        <Button type="button" size="sm" variant="ghost" onClick={() => { setCsv(SAMPLE); setPreview(null); }}>Beispiel einfügen</Button>
      </div>
      <Textarea className="num min-h-32 text-xs" value={csv} onChange={(e) => { setCsv(e.target.value); setPreview(null); }} aria-label="CSV-Inhalt" />
      {preview && (
        <Table className="text-xs">
          <thead><tr><Th>Zeile</Th><Th>Text</Th><Th>Datum</Th><Th>Kostenart</Th><Th>Kostenstelle</Th><Th num>Betrag</Th><Th>Prüfung</Th></tr></thead>
          <tbody>
            {preview.rows.map((r) => (
              <Tr key={r.line} className={r.error ? 'bg-destructive/5' : undefined}>
                <Td className="num">{r.line}</Td>
                <Td>{r.text}</Td>
                <Td className="num">{r.date}</Td>
                <Td>{r.costType}</Td>
                <Td>{r.center}</Td>
                <Td num>{r.error ? '' : fmtEuro(r.amountCents)}</Td>
                <Td className={r.error ? 'text-destructive' : 'text-primary'}>{r.error ?? 'ok'}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </FormDialog>
  );
}
