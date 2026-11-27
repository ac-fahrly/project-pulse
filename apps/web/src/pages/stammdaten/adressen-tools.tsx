/**
 * 2.3 Adressdatenbank, Ausbau Stufe 4a: gespeicherte Filter (persönlich), CSV-Export/-Import mit Vorschau und
 * Dublettenbereinigung (Zusammenführen, „keine Dublette“).
 */
import { addressesToCsv } from '@pulse/domain';
import { useQuery } from '@tanstack/react-query';
import { BookmarkIcon, MergeIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, FormError, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/overlays';
import { api } from '@/lib/api';
import { today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { ROLE_LABELS, type Address } from '@/lib/types';
import { cn } from '@/lib/utils';

/* Filter ---------------------------------------------------------------------------------------- */

export type GroupBy = '' | 'role' | 'city' | 'country' | 'clientType' | 'letter';
export interface AddressFilter {
  search: string;
  role: string;
  status: '' | 'active' | 'inactive';
  groupBy: GroupBy;
}
export const EMPTY_FILTER: AddressFilter = { search: '', role: '', status: 'active', groupBy: '' };
export const GROUP_LABELS: Record<GroupBy, string> = { '': 'nicht gruppieren', role: 'nach Rolle', city: 'nach Ort', country: 'nach Land', clientType: 'nach Auftraggeberart', letter: 'nach Anfangsbuchstabe' };

interface SavedFilter {
  id: string;
  name: string;
  definition: Partial<AddressFilter>;
}

export function SavedFilters({ filter, onApply }: { filter: AddressFilter; onApply: (f: AddressFilter) => void }) {
  const list = useQuery({ queryKey: ['saved-filters', 'address'], queryFn: () => api<SavedFilter[]>('/saved-filters?scope=address') });
  const [current, setCurrent] = useState('');
  const [naming, setNaming] = useState<string | null>(null);
  const save = useApiMutation((name: string) => ({ path: '/saved-filters', method: 'POST', body: { scope: 'address', name, definition: filter } }), [['saved-filters', 'address']]);
  const del = useApiMutation((id: string) => ({ path: `/saved-filters/${id}`, method: 'DELETE' }), [['saved-filters', 'address']]);
  return (
    <div className="flex gap-1.5">
      <Select
        aria-label="Gespeicherter Filter"
        value={current}
        onChange={(e) => {
          setCurrent(e.target.value);
          const f = list.data?.find((x) => x.id === e.target.value);
          if (f) onApply({ ...EMPTY_FILTER, ...f.definition });
        }}
      >
        <option value="">gespeicherte Filter …</option>
        {list.data?.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </Select>
      <Button variant="outline" size="icon" aria-label="Filter speichern" title="Aktuellen Filter speichern" onClick={() => setNaming(list.data?.find((x) => x.id === current)?.name ?? '')}>
        <BookmarkIcon />
      </Button>
      {current && (
        <Button variant="ghost" size="icon" aria-label="Filter löschen" title="Gespeicherten Filter löschen" onClick={() => del.mutate(current, { onSuccess: () => setCurrent('') })}>
          <Trash2Icon />
        </Button>
      )}
      {naming !== null && (
        <FormDialog
          open
          onOpenChange={(o) => !o && setNaming(null)}
          title="Filter speichern"
          description="Suchtext, Rolle, Status und Gruppierung werden für dich gespeichert. Gleicher Name überschreibt."
          onSubmit={() => save.mutate(naming.trim(), { onSuccess: (r) => { setCurrent((r as { id: string }).id); setNaming(null); } })}
          pending={save.isPending}
          error={save.error}
        >
          <Input aria-label="Name des Filters" required maxLength={80} value={naming} onChange={(e) => setNaming(e.target.value)} placeholder="z. B. Auftraggeber Leipzig" />
        </FormDialog>
      )}
    </div>
  );
}

/* Export ---------------------------------------------------------------------------------------- */

export function exportAddresses(rows: readonly Address[]) {
  const blob = new Blob(['\ufeff' + addressesToCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `adressen-${today()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* Import ---------------------------------------------------------------------------------------- */

interface ImportPreview {
  rows: { line: number; address: Address; duplicates: { id: string; name: string; city: string | null; reasonLabels: string[] }[]; duplicateOfLine: number | null }[];
  errors: { line: number; message: string }[];
  mapped: { header: string; key: string }[];
  unmapped: string[];
  imported: number;
}

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [roles, setRoles] = useState<Address['roles']>(['client']);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [skip, setSkip] = useState<Set<number>>(new Set());
  const [done, setDone] = useState<number | null>(null);
  const check = useApiMutation((body: { csv: string; defaultRoles: Address['roles'] }) => ({ path: '/addresses/import', method: 'POST', body }), []);
  const commit = useApiMutation(() => ({ path: '/addresses/import', method: 'POST', body: { csv, defaultRoles: roles, commit: true, skipLines: [...skip] } }), [['addresses']]);
  const run = (text: string, r: Address['roles']) =>
    check.mutate(
      { csv: text, defaultRoles: r },
      {
        onSuccess: (res) => {
          const p = res as ImportPreview;
          setPreview(p);
          setSkip(new Set(p.rows.filter((x) => x.duplicates.length || x.duplicateOfLine).map((x) => x.line)));
        },
      },
    );
  const count = preview ? preview.rows.filter((r) => !skip.has(r.line)).length : 0;
  if (done !== null)
    return (
      <FormDialog open onOpenChange={(o) => !o && onClose()} title="Adressen importiert" onSubmit={onClose} submitLabel="Schließen">
        <p className="text-sm">{done} Adresse(n) angelegt.</p>
      </FormDialog>
    );
  return (
    <FormDialog
      open
      wide
      onOpenChange={(o) => !o && onClose()}
      title="Adressen importieren (CSV)"
      description="Kopfzeile mit Spaltennamen wie im Export (Name, Straße, PLZ, Ort, Land, E-Mail, Telefon, Rollen …); Semikolon, Komma oder Tab, UTF-8. Erst Vorschau, dann Import."
      onSubmit={() => preview && count > 0 && commit.mutate(undefined, { onSuccess: (r) => setDone((r as ImportPreview).imported) })}
      submitLabel={preview ? `${count} Adresse(n) importieren` : 'Importieren'}
      pending={commit.isPending}
      error={commit.error ?? check.error}
    >
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-sm">
          <span className="mb-1.5 block font-medium">Datei</span>
          <input
            type="file"
            accept=".csv,text/csv,text/plain"
            className="text-sm"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const text = await f.text();
              setFileName(f.name);
              setCsv(text);
              run(text, roles);
            }}
          />
        </label>
        <fieldset className="flex flex-wrap gap-3">
          <legend className="mb-1.5 text-sm font-medium">Rollen, wenn die Spalte fehlt oder leer ist</legend>
          {Object.entries(ROLE_LABELS).map(([k, v]) => (
            <Checkbox
              key={k}
              label={v}
              checked={roles.includes(k as Address['roles'][number])}
              onChange={(e) => {
                const next = e.target.checked ? [...roles, k as Address['roles'][number]] : roles.filter((r) => r !== k);
                setRoles(next);
                if (csv) run(csv, next);
              }}
            />
          ))}
        </fieldset>
      </div>
      {check.isPending && <p className="text-sm text-muted-foreground">Prüfe {fileName} …</p>}
      {preview && (
        <div className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            Erkannte Spalten: {preview.mapped.map((m) => m.header).join(', ') || '—'}
            {preview.unmapped.length > 0 && <> · nicht verwendet: {preview.unmapped.join(', ')}</>}
          </p>
          {preview.errors.length > 0 && (
            <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3">
              <p className="font-medium text-destructive">{preview.errors.length} fehlerhafte Zeile(n) – bitte in der Datei korrigieren:</p>
              <ul className="mt-1 list-inside list-disc">
                {preview.errors.slice(0, 20).map((e) => (
                  <li key={e.line}>
                    Zeile <span className="num">{e.line}</span>: {e.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Table>
            <thead>
              <tr>
                <Th className="w-10">Import</Th>
                <Th num>Zeile</Th>
                <Th>Name</Th>
                <Th>Ort</Th>
                <Th>Rollen</Th>
                <Th>mögliche Dublette</Th>
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((r) => (
                <Tr key={r.line} className={cn(skip.has(r.line) && 'text-muted-foreground')}>
                  <Td>
                    <input
                      type="checkbox"
                      aria-label={`Zeile ${r.line} importieren`}
                      checked={!skip.has(r.line)}
                      onChange={(e) => {
                        const s = new Set(skip);
                        if (e.target.checked) s.delete(r.line);
                        else s.add(r.line);
                        setSkip(s);
                      }}
                    />
                  </Td>
                  <Td num>{r.line}</Td>
                  <Td>{r.address.name}</Td>
                  <Td>{[r.address.postalCode, r.address.city].filter(Boolean).join(' ')}</Td>
                  <Td>{r.address.roles.map((x) => ROLE_LABELS[x]).join(', ')}</Td>
                  <Td>
                    {r.duplicates.map((d) => (
                      <span key={d.id} className="block">
                        {d.name}
                        {d.city && `, ${d.city}`} <span className="text-xs text-muted-foreground">({d.reasonLabels.join(', ')})</span>
                      </span>
                    ))}
                    {r.duplicateOfLine && <span className="block text-xs text-muted-foreground">wie Zeile {r.duplicateOfLine} der Datei</span>}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </FormDialog>
  );
}

/* Dubletten --------------------------------------------------------------------------------------- */

interface DupAddress {
  id: string;
  name: string;
  name2: string | null;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  email: string | null;
  phone: string | null;
  vatId: string | null;
  roles: Address['roles'];
  active: boolean;
  usage: { projects: number; invoices: number; subcontracts: number; contacts: number };
}
interface DupGroup {
  addresses: DupAddress[];
  pairs: { a: string; b: string; reasonLabels: string[] }[];
}

export function DuplicatesDialog({ onClose, onMerged }: { onClose: () => void; onMerged: (id: string) => void }) {
  const groups = useQuery({ queryKey: ['addresses', 'duplicates'], queryFn: () => api<DupGroup[]>('/addresses/duplicates') });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[5%] max-w-4xl">
        <div className="flex max-h-[88dvh] flex-col">
          <div className="space-y-1 border-b p-5">
            <DialogTitle className="text-base font-semibold">Dubletten bereinigen</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              Vorschläge nach Name (ohne Rechtsform), ähnlichem Namen am gleichen Ort, USt-IdNr., E-Mail und Telefon. Beim Zusammenführen übernimmt die Hauptadresse Ansprechpartner, Projekte,
              Rollen, Rechnungen, Zahlungen und Nachunternehmer-Aufträge; leere Felder werden ergänzt, die übrigen Adressen gelöscht. Freigegebene Belege behalten ihren Empfänger.
            </DialogDescription>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            <FormError error={groups.error} />
            {groups.data?.length === 0 && <EmptyState>Keine möglichen Dubletten gefunden.</EmptyState>}
            {groups.data?.map((g) => <GroupCard key={g.addresses.map((a) => a.id).join()} group={g} onMerged={onMerged} />)}
          </div>
          <div className="flex justify-end border-t p-4">
            <Button variant="outline" onClick={onClose}>
              Schließen
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const usageText = (u: DupAddress['usage']) =>
  [u.projects && `${u.projects} Projekt(e)`, u.invoices && `${u.invoices} Rechnung(en)`, u.subcontracts && `${u.subcontracts} NU-Auftrag/-Aufträge`, u.contacts && `${u.contacts} Ansprechpartner`]
    .filter(Boolean)
    .join(', ') || 'nicht verwendet';

function GroupCard({ group, onMerged }: { group: DupGroup; onMerged: (id: string) => void }) {
  const weight = (a: DupAddress) => a.usage.projects * 10 + a.usage.invoices * 5 + a.usage.subcontracts * 5 + a.usage.contacts + (a.active ? 1 : 0);
  const [master, setMaster] = useState(() => [...group.addresses].sort((a, b) => weight(b) - weight(a))[0]!.id);
  const [include, setInclude] = useState(() => new Set(group.addresses.map((a) => a.id)));
  const [confirm, setConfirm] = useState(false);
  const others = group.addresses.filter((a) => a.id !== master && include.has(a.id));
  const merge = useApiMutation(() => ({ path: `/addresses/${master}/merge`, method: 'POST', body: { duplicateIds: others.map((a) => a.id) } }), [['addresses']]);
  const ignore = useApiMutation(() => ({ path: '/addresses/duplicates/ignore', method: 'POST', body: { ids: [...include] } }), [['addresses', 'duplicates']]);
  const reasons = (id: string) => [...new Set(group.pairs.filter((p) => p.a === id || p.b === id).flatMap((p) => p.reasonLabels))];
  return (
    <div className="space-y-2 rounded-md border p-3">
      <Table>
        <thead>
          <tr>
            <Th className="w-16">Haupt</Th>
            <Th className="w-16">dabei</Th>
            <Th>Adresse</Th>
            <Th>Kontakt</Th>
            <Th>verwendet in</Th>
            <Th>Grund</Th>
          </tr>
        </thead>
        <tbody>
          {group.addresses.map((a) => (
            <Tr key={a.id}>
              <Td>
                <input type="radio" name={`master-${group.addresses[0]!.id}`} aria-label={`${a.name} als Hauptadresse`} checked={master === a.id} onChange={() => { setMaster(a.id); setInclude(new Set([...include, a.id])); setConfirm(false); }} />
              </Td>
              <Td>
                <input
                  type="checkbox"
                  aria-label={`${a.name} einbeziehen`}
                  disabled={a.id === master}
                  checked={include.has(a.id)}
                  onChange={(e) => {
                    const s = new Set(include);
                    if (e.target.checked) s.add(a.id);
                    else s.delete(a.id);
                    setInclude(s);
                    setConfirm(false);
                  }}
                />
              </Td>
              <Td>
                <span className={cn('block font-medium', !a.active && 'line-through text-muted-foreground')}>{a.name}</span>
                <span className="block text-xs text-muted-foreground">{[a.name2, a.street, [a.postalCode, a.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}</span>
                <span className="flex flex-wrap gap-1 pt-0.5">{a.roles.map((r) => <Badge key={r} variant="muted">{ROLE_LABELS[r]}</Badge>)}</span>
              </Td>
              <Td className="text-xs">{[a.email, a.phone, a.vatId].filter(Boolean).join(' · ') || '—'}</Td>
              <Td className="text-xs">{usageText(a.usage)}</Td>
              <Td className="text-xs">{reasons(a.id).join(', ')}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="mr-auto">
          <FormError error={merge.error ?? ignore.error} />
        </div>
        <Button variant="ghost" size="sm" disabled={include.size < 2 || ignore.isPending} onClick={() => ignore.mutate()}>
          Keine Dubletten
        </Button>
        {confirm ? (
          <>
            <span className="text-sm text-muted-foreground">{others.length} Adresse(n) werden in die Hauptadresse übernommen und gelöscht.</span>
            <Button size="sm" variant="destructive" disabled={merge.isPending} onClick={() => merge.mutate(undefined, { onSuccess: () => onMerged(master) })}>
              Endgültig zusammenführen
            </Button>
          </>
        ) : (
          <Button size="sm" disabled={others.length === 0} onClick={() => setConfirm(true)}>
            <MergeIcon /> Zusammenführen
          </Button>
        )}
      </div>
    </div>
  );
}
