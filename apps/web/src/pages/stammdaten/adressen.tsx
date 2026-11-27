/** 2.3 Adressdatenbank: einzige Ablage aller Adressen und Ansprechpartner; Rollen je Adresse. */
import { useQuery } from '@tanstack/react-query';
import { CopyIcon, DownloadIcon, MailIcon, PencilIcon, PhoneIcon, PlusIcon, StarIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input } from '@/components/ui/basics';
import { SearchInput } from '@/components/ui/filters';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Select, Textarea } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { useMe } from '@/lib/session';
import { CLIENT_TYPE_LABELS, E_INVOICE_LABELS, ROLE_LABELS, type Address, type Contact } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';
import { DuplicatesDialog, EMPTY_FILTER, exportAddresses, GROUP_LABELS, ImportDialog, SavedFilters, type AddressFilter, type GroupBy } from './adressen-tools';

const EMPTY: Omit<Address, 'id'> = {
  kind: 'company',
  name: '',
  name2: null,
  street: null,
  postalCode: null,
  city: null,
  country: 'DE',
  email: null,
  phone: null,
  website: null,
  vatId: null,
  roles: ['client'],
  paymentTermDays: 30,
  clientType: 'commercial',
  eInvoiceFormat: null,
  salutation: 'Sehr geehrte Damen und Herren,',
  notes: null,
  active: true,
};

const COUNTRY_NAMES: Record<string, string> = { DE: 'Deutschland', PL: 'Polen', AT: 'Österreich', CH: 'Schweiz', LU: 'Luxemburg' };

/** Gruppenschlüssel einer Adresse; bei Rollen kann eine Adresse in mehreren Gruppen stehen. */
function groupsOf(a: Address, by: GroupBy): string[] {
  if (by === 'role') return a.roles.length ? a.roles.map((r) => ROLE_LABELS[r]) : ['ohne Rolle'];
  if (by === 'city') return [a.city?.trim() || 'ohne Ort'];
  if (by === 'country') return [COUNTRY_NAMES[a.country] ?? a.country];
  if (by === 'clientType') return [a.clientType ? CLIENT_TYPE_LABELS[a.clientType] : 'ohne Angabe'];
  if (by === 'letter') return [/^[a-zäöü]/i.test(a.name) ? a.name[0]!.toUpperCase().replace('Ä', 'A').replace('Ö', 'O').replace('Ü', 'U') : '#'];
  return [''];
}

export function AddressesPage() {
  const me = useMe();
  const list = useQuery(q.addresses);
  const [filter, setFilter] = useState<AddressFilter>(EMPTY_FILTER);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<(Omit<Address, 'id'> & { id?: string }) | null>(null);
  const [dialog, setDialog] = useState<'import' | 'duplicates' | null>(null);
  const canEdit = me.permissions.includes('master.edit');
  const set = <K extends keyof AddressFilter>(k: K, v: AddressFilter[K]) => setFilter({ ...filter, [k]: v });

  const rows = useMemo(() => {
    const s = filter.search.trim().toLowerCase();
    return (list.data ?? []).filter(
      (a) =>
        (!s || `${a.name} ${a.name2 ?? ''} ${a.city ?? ''} ${a.postalCode ?? ''} ${a.email ?? ''}`.toLowerCase().includes(s)) &&
        (!filter.role || a.roles.includes(filter.role as Address['roles'][number])) &&
        (!filter.status || a.active === (filter.status === 'active')),
    );
  }, [list.data, filter]);
  const grouped = useMemo(() => {
    const m = new Map<string, Address[]>();
    for (const a of rows) for (const g of groupsOf(a, filter.groupBy)) m.set(g, [...(m.get(g) ?? []), a]);
    return [...m.entries()].sort(([x], [y]) => (x.startsWith('ohne') ? 1 : y.startsWith('ohne') ? -1 : x.localeCompare(y, 'de')));
  }, [rows, filter.groupBy]);
  const current = selected ?? rows[0]?.id ?? null;

  return (
    <PageBody className="max-w-7xl">
      <HeaderActions>
        <Button size="sm" variant="outline" onClick={() => exportAddresses(rows)} disabled={rows.length === 0} title="Gefilterte Adressen als CSV">
          <DownloadIcon /> Export
        </Button>
        {canEdit && (
          <>
            <Button size="sm" variant="outline" onClick={() => setDialog('import')}>
              <UploadIcon /> Import
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDialog('duplicates')}>
              <CopyIcon /> Dubletten
            </Button>
            <Button size="sm" onClick={() => setEditing({ ...EMPTY })}>
              <PlusIcon /> Adresse anlegen
            </Button>
          </>
        )}
      </HeaderActions>
      <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
        <div className="min-w-0 space-y-3">
          <SearchInput value={filter.search} onChange={(v) => set('search', v)} placeholder="Name, Ort, PLZ oder E-Mail" />

          <div className="grid grid-cols-2 gap-2">
            <Select value={filter.role} onChange={(e) => set('role', e.target.value)} aria-label="Rolle">
              <option value="">alle Rollen</option>
              {Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
            <Select value={filter.status} onChange={(e) => set('status', e.target.value as AddressFilter['status'])} aria-label="Status">
              <option value="active">nur aktive</option>
              <option value="inactive">nur inaktive</option>
              <option value="">aktive und inaktive</option>
            </Select>
            <Select className="col-span-2" value={filter.groupBy} onChange={(e) => set('groupBy', e.target.value as GroupBy)} aria-label="Gruppieren">
              {Object.entries(GROUP_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </div>
          <SavedFilters filter={filter} onApply={setFilter} />
          <p className="text-xs text-muted-foreground"><span className="num">{rows.length}</span> von <span className="num">{list.data?.length ?? 0}</span> Adressen</p>
          <div className="space-y-3">
            {grouped.map(([g, items]) => (
              <section key={g} className="space-y-1">
                {filter.groupBy && (
                  <h4 className="flex items-baseline justify-between px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {g} <span className="num font-normal">{items.length}</span>
                  </h4>
                )}
                <ul className="divide-y overflow-hidden rounded-md border bg-card">
                  {items.map((a) => (
                    <li key={a.id}>
                      <button
                        type="button"
                        onClick={() => setSelected(a.id)}
                        className={cn('w-full px-3 py-2 text-left text-sm hover:bg-accent', current === a.id && 'bg-accent')}
                      >
                        <span className={cn('block font-medium', !a.active && 'text-muted-foreground line-through')}>{a.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          {[a.city, a.roles.map((r) => ROLE_LABELS[r]).join(', ')].filter(Boolean).join(' · ')}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {rows.length === 0 && <p className="rounded-md border bg-card px-3 py-6 text-center text-sm text-muted-foreground">Keine Adressen.</p>}
          </div>
        </div>
        {current ? <AddressDetail id={current} onEdit={(a) => setEditing(a)} onDeleted={() => setSelected(null)} /> : <EmptyState>Adresse wählen.</EmptyState>}
      </div>
      {editing && <AddressDialog draft={editing} onClose={() => setEditing(null)} onSaved={(id) => setSelected(id)} />}
      {dialog === 'import' && <ImportDialog onClose={() => setDialog(null)} />}
      {dialog === 'duplicates' && <DuplicatesDialog onClose={() => setDialog(null)} onMerged={(id) => setSelected(id)} />}
    </PageBody>
  );
}

function AddressDetail({ id, onEdit, onDeleted }: { id: string; onEdit: (a: Address) => void; onDeleted: () => void }) {
  const a = useQuery(q.address(id));
  const [contact, setContact] = useState<Partial<Contact> | null>(null);
  const del = useApiMutation(() => ({ path: `/addresses/${id}`, method: 'DELETE' }), [['addresses']]);
  const delContact = useApiMutation((cid: string) => ({ path: `/addresses/${id}/contacts/${cid}`, method: 'DELETE' }), [['addresses', id], ['addresses']]);
  if (!a.data) return null;
  const d = a.data;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start gap-2">
          <div className="min-w-0 flex-1">
            <CardTitle>{d.name}</CardTitle>
            {d.name2 && <p className="text-sm text-muted-foreground">{d.name2}</p>}
          </div>
          {d.canEdit && (
            <>
              <Button variant="outline" size="sm" onClick={() => onEdit(d)}>
                <PencilIcon /> Bearbeiten
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label="Adresse löschen" onClick={() => del.mutate(undefined, { onSuccess: onDeleted })}>
                <Trash2Icon />
              </Button>
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5 pt-1">
          {d.roles.map((r) => <Badge key={r}>{ROLE_LABELS[r]}</Badge>)}
          {d.kind === 'person' && <Badge variant="muted">Privatperson</Badge>}
          {!d.active && <Badge variant="outline">inaktiv</Badge>}
        </div>
        <FormError error={del.error} />
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          <Item label="Anschrift">{[d.street, [d.postalCode, d.city].filter(Boolean).join(' '), d.country !== 'DE' ? d.country : null].filter(Boolean).join(', ') || '—'}</Item>
          <Item label="Kontakt">{[d.email, d.phone, d.website].filter(Boolean).join(' · ') || '—'}</Item>
          <Item label="USt-IdNr.">{d.vatId ?? '—'}</Item>
          {d.roles.includes('client') && (
            <>
              <Item label="Zahlungsziel">{d.paymentTermDays !== null ? <span className="num">{d.paymentTermDays} Tage</span> : '—'}</Item>
              <Item label="Auftraggeber-Art">{d.clientType ? CLIENT_TYPE_LABELS[d.clientType] : '—'}</Item>
              <Item label="Rechnungsformat">{d.eInvoiceFormat ? E_INVOICE_LABELS[d.eInvoiceFormat] : '—'}</Item>
              <Item label="Anredeformel" wide>{d.salutation ?? '—'}</Item>
            </>
          )}
          {d.notes && <Item label="Notizen" wide>{d.notes}</Item>}
        </dl>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="font-semibold">Ansprechpartner</h4>
            {d.canEdit && (
              <Button variant="outline" size="sm" onClick={() => setContact({ isPrimary: d.contacts.length === 0 })}>
                <PlusIcon /> Ansprechpartner
              </Button>
            )}
          </div>
          {d.contacts.length === 0 ? (
            <EmptyState>Keine Ansprechpartner.</EmptyState>
          ) : (
            <ul className="divide-y rounded-md border">
              {d.contacts.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  {c.isPrimary && <StarIcon className="size-4 fill-current text-amber-500" aria-label="Hauptansprechpartner" />}
                  <span className="font-medium">{[c.salutation, c.firstName, c.lastName].filter(Boolean).join(' ')}</span>
                  {c.function && <span className="text-muted-foreground">{c.function}</span>}
                  <span className="ml-auto flex items-center gap-3 text-muted-foreground">
                    {c.email && <a className="flex items-center gap-1 hover:text-foreground" href={`mailto:${c.email}`}><MailIcon className="size-3.5" />{c.email}</a>}
                    {(c.phone || c.mobile) && <span className="flex items-center gap-1"><PhoneIcon className="size-3.5" />{c.phone ?? c.mobile}</span>}
                    {d.canEdit && (
                      <>
                        <Button variant="ghost" size="icon-sm" aria-label="Ansprechpartner bearbeiten" onClick={() => setContact(c)}><PencilIcon /></Button>
                        <Button variant="ghost" size="icon-sm" aria-label="Ansprechpartner löschen" onClick={() => delContact.mutate(c.id)}><Trash2Icon /></Button>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
      {contact && <ContactDialog addressId={id} draft={contact} onClose={() => setContact(null)} />}
    </Card>
  );
}

function Item({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function AddressDialog({ draft, onClose, onSaved }: { draft: Omit<Address, 'id'> & { id?: string }; onClose: () => void; onSaved: (id: string) => void }) {
  const [d, setD] = useState(draft);
  const save = useApiMutation(
    () => {
      // nur die Felder der Adresse senden (die API lehnt Unbekanntes ab)
      const clean = Object.fromEntries(Object.keys(EMPTY).map((k) => [k, d[k as keyof typeof EMPTY]]));
      const id = d.id;
      return id ? { path: `/addresses/${id}`, method: 'PATCH' as const, body: clean } : { path: '/addresses', method: 'POST' as const, body: clean };
    },
    [['addresses']],
  );
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD({ ...d, [k]: v });
  const isClient = d.roles.includes('client');
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={d.id ? 'Adresse bearbeiten' : 'Adresse anlegen'}
      onSubmit={() => save.mutate(undefined, { onSuccess: (r) => { onSaved((r as { id?: string })?.id ?? d.id!); onClose(); } })}
      pending={save.isPending}
      error={save.error}
      wide
    >
      <div className="grid gap-4 sm:grid-cols-6">
        <fieldset className="flex flex-wrap gap-4 sm:col-span-6">
          <legend className="mb-1.5 text-sm font-medium">Rollen</legend>
          {Object.entries(ROLE_LABELS).map(([k, v]) => (
            <Checkbox
              key={k}
              label={v}
              checked={d.roles.includes(k as Address['roles'][number])}
              onChange={(e) => set('roles', e.target.checked ? [...d.roles, k as Address['roles'][number]] : d.roles.filter((r) => r !== k))}
            />
          ))}
        </fieldset>
        <Field label="Art" className="sm:col-span-2">
          {(id) => (
            <Select id={id} value={d.kind} onChange={(e) => set('kind', e.target.value as Address['kind'])}>
              <option value="company">Firma / Behörde</option>
              <option value="person">Privatperson</option>
            </Select>
          )}
        </Field>
        <Field label="Name" className="sm:col-span-4">{(id) => <Input id={id} required value={d.name} onChange={(e) => set('name', e.target.value)} />}</Field>
        <Field label="Zusatz" className="sm:col-span-6">{(id) => <Input id={id} value={d.name2 ?? ''} onChange={(e) => set('name2', e.target.value)} />}</Field>
        <Field label="Straße" className="sm:col-span-6">{(id) => <Input id={id} value={d.street ?? ''} onChange={(e) => set('street', e.target.value)} />}</Field>
        <Field label="PLZ" className="sm:col-span-2">{(id) => <Input id={id} value={d.postalCode ?? ''} onChange={(e) => set('postalCode', e.target.value)} />}</Field>
        <Field label="Ort" className="sm:col-span-3">{(id) => <Input id={id} value={d.city ?? ''} onChange={(e) => set('city', e.target.value)} />}</Field>
        <Field label="Land">{(id) => <Input id={id} maxLength={2} value={d.country} onChange={(e) => set('country', e.target.value.toUpperCase())} />}</Field>
        <Field label="E-Mail" className="sm:col-span-2">{(id) => <Input id={id} type="email" value={d.email ?? ''} onChange={(e) => set('email', e.target.value)} />}</Field>
        <Field label="Telefon" className="sm:col-span-2">{(id) => <Input id={id} value={d.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />}</Field>
        <Field label="USt-IdNr." className="sm:col-span-2">{(id) => <Input id={id} value={d.vatId ?? ''} onChange={(e) => set('vatId', e.target.value)} />}</Field>
        {isClient && (
          <>
            <Field label="Zahlungsziel (Tage)" className="sm:col-span-2" hint="Basis der geplanten Zahlungseingänge (9.4)">
              {(id) => (
                <Input id={id} type="number" min={0} max={365} value={d.paymentTermDays ?? ''} onChange={(e) => set('paymentTermDays', e.target.value === '' ? null : Number(e.target.value))} />
              )}
            </Field>
            <Field label="Auftraggeber" className="sm:col-span-2">
              {(id) => (
                <Select id={id} value={d.clientType ?? ''} onChange={(e) => set('clientType', (e.target.value || null) as Address['clientType'])}>
                  <option value="">—</option>
                  {Object.entries(CLIENT_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Rechnungsformat" className="sm:col-span-2" hint="leer = Vorschlag: E-Rechnung außer für Privatleute (7.1)">
              {(id) => (
                <Select id={id} value={d.eInvoiceFormat ?? ''} onChange={(e) => set('eInvoiceFormat', (e.target.value || null) as Address['eInvoiceFormat'])}>
                  <option value="">Vorschlag</option>
                  {Object.entries(E_INVOICE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Anredeformel für Angebote und Rechnungen" className="sm:col-span-6">
              {(id) => <Input id={id} value={d.salutation ?? ''} onChange={(e) => set('salutation', e.target.value)} />}
            </Field>
          </>
        )}
        <Field label="Notizen" className="sm:col-span-6">{(id) => <Textarea id={id} value={d.notes ?? ''} onChange={(e) => set('notes', e.target.value)} />}</Field>
        <Checkbox className="sm:col-span-6" label="aktiv" checked={d.active} onChange={(e) => set('active', e.target.checked)} />
      </div>
    </FormDialog>
  );
}

function ContactDialog({ addressId, draft, onClose }: { addressId: string; draft: Partial<Contact>; onClose: () => void }) {
  const [d, setD] = useState(draft);
  const save = useApiMutation(
    () => {
      const body = {
        salutation: d.salutation ?? null,
        firstName: d.firstName ?? null,
        lastName: d.lastName ?? '',
        function: d.function ?? null,
        email: d.email ?? null,
        phone: d.phone ?? null,
        mobile: d.mobile ?? null,
        isPrimary: d.isPrimary ?? false,
      };
      return d.id
        ? { path: `/addresses/${addressId}/contacts/${d.id}`, method: 'PATCH', body }
        : { path: `/addresses/${addressId}/contacts`, method: 'POST', body };
    },
    [['addresses', addressId], ['addresses']],
  );
  const set = <K extends keyof Contact>(k: K, v: Contact[K]) => setD({ ...d, [k]: v });
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={d.id ? 'Ansprechpartner bearbeiten' : 'Ansprechpartner anlegen'}
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      pending={save.isPending}
      error={save.error}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Anrede">{(id) => <Input id={id} value={d.salutation ?? ''} onChange={(e) => set('salutation', e.target.value)} />}</Field>
        <Field label="Vorname">{(id) => <Input id={id} value={d.firstName ?? ''} onChange={(e) => set('firstName', e.target.value)} />}</Field>
        <Field label="Nachname">{(id) => <Input id={id} required value={d.lastName ?? ''} onChange={(e) => set('lastName', e.target.value)} />}</Field>
        <Field label="Funktion" className="sm:col-span-3">{(id) => <Input id={id} value={d.function ?? ''} onChange={(e) => set('function', e.target.value)} />}</Field>
        <Field label="E-Mail" className="sm:col-span-3">{(id) => <Input id={id} type="email" value={d.email ?? ''} onChange={(e) => set('email', e.target.value)} />}</Field>
        <Field label="Telefon">{(id) => <Input id={id} value={d.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />}</Field>
        <Field label="Mobil">{(id) => <Input id={id} value={d.mobile ?? ''} onChange={(e) => set('mobile', e.target.value)} />}</Field>
        <Checkbox className="self-end pb-2" label="Hauptansprechpartner" checked={d.isPrimary ?? false} onChange={(e) => set('isPrimary', e.target.checked)} />
      </div>
    </FormDialog>
  );
}
