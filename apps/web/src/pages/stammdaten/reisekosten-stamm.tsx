/**
 * 2.4 Fahrzeugstamm und Länderliste für Reisekosten (6.4, Punkt 5a): Fahrzeuge mit Kilometersatz (Vorgabe 0,30 €),
 * Verpflegungs- und Übernachtungspauschalen je Land und Gültigkeit (Inland mitgeliefert „bitte prüfen“, Ausland pflegt
 * die Verwaltung, CSV-Import der BMF-Tabelle), Kostenart je Reisekostenart.
 */
import { TRAVEL_COST_KEY_LABELS, TRAVEL_COST_KEYS, type TravelCostKey } from '@pulse/domain';
import { useQuery } from '@tanstack/react-query';
import { PencilIcon, PlusIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import { useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { fmtDate, fmtEuro } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { useMe } from '@/lib/session';

interface Vehicle {
  id: string;
  name: string;
  plate: string | null;
  kind: 'private' | 'company';
  kmRateCents: number;
  active: boolean;
}
interface Rate {
  id: string;
  country: string;
  validFrom: string;
  fullDayCents: number;
  partialDayCents: number;
  overnightCents: number;
  checked: boolean;
}

const euro = (c: number) => (c / 100).toFixed(2).replace('.', ',');
const cents = (v: string) => {
  const t = v.trim().replace(/\./g, '').replace(',', '.');
  return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : NaN;
};
const NAMES = new Intl.DisplayNames(['de'], { type: 'region' });
const countryName = (c: string) => {
  try {
    return NAMES.of(c) ?? c;
  } catch {
    return c;
  }
};

export function VehiclesTab() {
  const me = useMe();
  const canEdit = me.permissions.includes('master.edit');
  const list = useQuery({ queryKey: ['travel-vehicles'], queryFn: () => api<Vehicle[]>('/travel/vehicles') });
  const [draft, setDraft] = useState<Partial<Vehicle> | null>(null);
  const del = useApiMutation((id: string) => ({ path: `/travel/vehicles/${id}`, method: 'DELETE' }), [['travel-vehicles']]);
  return (
    <Section
      title="Fahrzeugstamm (6.4)"
      actions={
        canEdit && (
          <Button size="sm" onClick={() => setDraft({ kind: 'private', kmRateCents: 30, active: true })}>
            <PlusIcon /> Fahrzeug
          </Button>
        )
      }
    >
      <p className="text-sm text-muted-foreground">Privatwagen werden mit dem Kilometersatz erstattet; Firmenwagen belasten das Projekt als Fahrzeugkosten (2300) und entlasten die Organisationseinheit, ohne Erstattung.</p>
      <FormError error={list.error ?? del.error} />
      {list.data?.length === 0 ? (
        <EmptyState>Noch keine Fahrzeuge.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Fahrzeug</Th>
              <Th>Kennzeichen</Th>
              <Th>Art</Th>
              <Th num>Satz je km</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {list.data?.map((v) => (
              <Tr key={v.id} className={v.active ? undefined : 'text-muted-foreground'}>
                <Td>{v.name}</Td>
                <Td>{v.plate ?? '—'}</Td>
                <Td>
                  {v.kind === 'company' ? 'Firmenwagen' : 'Privatwagen'}
                  {!v.active && ' (inaktiv)'}
                </Td>
                <Td num>
                  <span className="num">{fmtEuro(v.kmRateCents)}</span>
                </Td>
                <Td className="whitespace-nowrap text-right">
                  {canEdit && (
                    <>
                      <Button size="icon-sm" variant="ghost" aria-label={`${v.name} bearbeiten`} onClick={() => setDraft(v)}>
                        <PencilIcon />
                      </Button>
                      <Button size="icon-sm" variant="ghost" aria-label={`${v.name} löschen`} onClick={() => del.mutate(v.id)}>
                        <Trash2Icon />
                      </Button>
                    </>
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {draft && <VehicleDialog draft={draft} onClose={() => setDraft(null)} />}
    </Section>
  );
}

function VehicleDialog({ draft, onClose }: { draft: Partial<Vehicle>; onClose: () => void }) {
  const [d, setD] = useState(draft);
  const [rate, setRate] = useState(euro(draft.kmRateCents ?? 30));
  const save = useApiMutation(
    () => {
      const body = { name: d.name ?? '', plate: d.plate ?? '', kind: d.kind ?? 'private', kmRateCents: cents(rate), active: d.active ?? true };
      return d.id ? { path: `/travel/vehicles/${d.id}`, method: 'PATCH' as const, body } : { path: '/travel/vehicles', method: 'POST' as const, body };
    },
    [['travel-vehicles']],
  );
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={d.id ? 'Fahrzeug bearbeiten' : 'Fahrzeug anlegen'} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })} pending={save.isPending} error={save.error}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Bezeichnung">{(id) => <Input id={id} required maxLength={100} value={d.name ?? ''} onChange={(e) => setD({ ...d, name: e.target.value })} />}</Field>
        <Field label="Kennzeichen">{(id) => <Input id={id} maxLength={20} value={d.plate ?? ''} onChange={(e) => setD({ ...d, plate: e.target.value })} />}</Field>
        <Field label="Art">
          {(id) => (
            <Select id={id} value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as Vehicle['kind'] })}>
              <option value="private">Privatwagen (Erstattung)</option>
              <option value="company">Firmenwagen (keine Erstattung)</option>
            </Select>
          )}
        </Field>
        <Field label="Satz je km €">{(id) => <Input id={id} className="num" inputMode="decimal" required value={rate} onChange={(e) => setRate(e.target.value)} />}</Field>
        <Checkbox label="aktiv" checked={d.active ?? true} onChange={(e) => setD({ ...d, active: e.target.checked })} />
      </div>
    </FormDialog>
  );
}

export function TravelRatesTab() {
  const me = useMe();
  const canEdit = me.permissions.includes('master.edit');
  const list = useQuery({ queryKey: ['travel-rates'], queryFn: () => api<Rate[]>('/travel/rates') });
  const [draft, setDraft] = useState<Partial<Rate> | null>(null);
  const [importing, setImporting] = useState(false);
  const del = useApiMutation((id: string) => ({ path: `/travel/rates/${id}`, method: 'DELETE' }), [['travel-rates']]);
  const confirm = useApiMutation((id: string) => ({ path: `/travel/rates/${id}`, method: 'PATCH', body: { checked: true } }), [['travel-rates']]);
  return (
    <>
      <Section
        title="Länderliste: Verpflegungs- und Übernachtungspauschalen (6.4)"
        actions={
          canEdit && (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setImporting(true)}>
                <UploadIcon /> CSV-Import
              </Button>
              <Button size="sm" onClick={() => setDraft({ country: '', validFrom: `${new Date().getFullYear()}-01-01` })}>
                <PlusIcon /> Sätze
              </Button>
            </div>
          )
        }
      >
        <p className="text-sm text-muted-foreground">
          Je Land und Gültigkeit: Pauschale für 24 Stunden Abwesenheit, für An-/Abreisetag bzw. eintägig über 8 Stunden und Übernachtungspauschale. Das Inland ist mitgeliefert und als „bitte
          prüfen“ markiert; Auslandssätze (BMF-Schreiben, jährlich) bitte hier pflegen oder importieren.
        </p>
        <FormError error={list.error ?? del.error ?? confirm.error} />
        <Table>
          <thead>
            <tr>
              <Th>Land</Th>
              <Th>gültig ab</Th>
              <Th num>24 Stunden</Th>
              <Th num>An-/Abreisetag</Th>
              <Th num>Übernachtung</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {list.data?.map((r) => (
              <Tr key={r.id}>
                <Td>
                  {countryName(r.country)} <span className="text-muted-foreground">({r.country})</span>
                </Td>
                <Td>{fmtDate(r.validFrom)}</Td>
                <Td num><span className="num">{fmtEuro(r.fullDayCents)}</span></Td>
                <Td num><span className="num">{fmtEuro(r.partialDayCents)}</span></Td>
                <Td num><span className="num">{fmtEuro(r.overnightCents)}</span></Td>
                <Td className="whitespace-nowrap text-right">
                  {!r.checked && (
                    <Badge variant="outline" className="mr-1">
                      bitte prüfen
                    </Badge>
                  )}
                  {canEdit && (
                    <>
                      {!r.checked && (
                        <Button size="sm" variant="ghost" onClick={() => confirm.mutate(r.id)}>
                          geprüft
                        </Button>
                      )}
                      <Button size="icon-sm" variant="ghost" aria-label={`Sätze ${r.country} bearbeiten`} onClick={() => setDraft(r)}>
                        <PencilIcon />
                      </Button>
                      <Button size="icon-sm" variant="ghost" aria-label={`Sätze ${r.country} löschen`} onClick={() => del.mutate(r.id)}>
                        <Trash2Icon />
                      </Button>
                    </>
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
        {draft && <RateDialog draft={draft} onClose={() => setDraft(null)} />}
        {importing && <RateImportDialog onClose={() => setImporting(false)} />}
      </Section>
      {canEdit && <CostTypeMapping />}
    </>
  );
}

function RateDialog({ draft, onClose }: { draft: Partial<Rate>; onClose: () => void }) {
  const [d, setD] = useState({ country: draft.country ?? '', validFrom: draft.validFrom ?? '', full: euro(draft.fullDayCents ?? 0), partial: euro(draft.partialDayCents ?? 0), overnight: euro(draft.overnightCents ?? 0) });
  const save = useApiMutation(
    () => {
      const body = { country: d.country.toUpperCase(), validFrom: d.validFrom, fullDayCents: cents(d.full), partialDayCents: cents(d.partial), overnightCents: cents(d.overnight) };
      return draft.id ? { path: `/travel/rates/${draft.id}`, method: 'PATCH' as const, body } : { path: '/travel/rates', method: 'POST' as const, body };
    },
    [['travel-rates']],
  );
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={draft.id ? 'Sätze bearbeiten' : 'Sätze anlegen'} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })} pending={save.isPending} error={save.error}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Land (ISO-Kürzel)" hint="z. B. PL, AT, FR">{(id) => <Input id={id} required maxLength={2} value={d.country} onChange={(e) => setD({ ...d, country: e.target.value.toUpperCase() })} />}</Field>
        <Field label="gültig ab">{(id) => <Input id={id} type="date" required value={d.validFrom} onChange={(e) => setD({ ...d, validFrom: e.target.value })} />}</Field>
        <Field label="24 Stunden €">{(id) => <Input id={id} className="num" inputMode="decimal" required value={d.full} onChange={(e) => setD({ ...d, full: e.target.value })} />}</Field>
        <Field label="An-/Abreisetag €">{(id) => <Input id={id} className="num" inputMode="decimal" required value={d.partial} onChange={(e) => setD({ ...d, partial: e.target.value })} />}</Field>
        <Field label="Übernachtung €">{(id) => <Input id={id} className="num" inputMode="decimal" value={d.overnight} onChange={(e) => setD({ ...d, overnight: e.target.value })} />}</Field>
      </div>
    </FormDialog>
  );
}

function RateImportDialog({ onClose }: { onClose: () => void }) {
  const [csv, setCsv] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ rates: Omit<Rate, 'id' | 'checked'>[]; errors: { line: number; message: string }[] } | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const check = useApiMutation((text: string) => ({ path: '/travel/rates/import', method: 'POST', body: { csv: text } }), []);
  const commit = useApiMutation(() => ({ path: '/travel/rates/import', method: 'POST', body: { csv, commit: true } }), [['travel-rates']]);
  if (done !== null)
    return (
      <FormDialog open onOpenChange={(o) => !o && onClose()} title="Länderliste importiert" onSubmit={onClose} submitLabel="Schließen">
        <p className="text-sm">{done} Zeile(n) übernommen bzw. aktualisiert.</p>
      </FormDialog>
    );
  return (
    <FormDialog
      open
      wide
      onOpenChange={(o) => !o && onClose()}
      title="Länderliste importieren (CSV)"
      description="Spalten: Land (ISO-Kürzel); gültig ab; 24 Stunden; An-/Abreisetag; Übernachtung – Beträge in Euro, Kopfzeile erlaubt. Gleiches Land und Datum wird ersetzt."
      onSubmit={() => preview && preview.rates.length > 0 && commit.mutate(undefined, { onSuccess: (r) => setDone((r as { imported: number }).imported) })}
      submitLabel={preview ? `${preview.rates.length} Zeile(n) übernehmen` : 'Übernehmen'}
      pending={commit.isPending}
      error={commit.error ?? check.error}
    >
      <input
        type="file"
        accept=".csv,text/csv,text/plain"
        className="text-sm"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const text = await f.text();
          setCsv(text);
          check.mutate(text, { onSuccess: (r) => setPreview(r as typeof preview) });
        }}
      />
      {preview && (
        <div className="space-y-2 text-sm">
          {preview.errors.length > 0 && (
            <ul className="list-inside list-disc rounded-md border border-destructive/40 bg-destructive/5 p-3">
              {preview.errors.map((e) => (
                <li key={e.line}>
                  Zeile {e.line}: {e.message}
                </li>
              ))}
            </ul>
          )}
          <Table>
            <thead>
              <tr>
                <Th>Land</Th>
                <Th>gültig ab</Th>
                <Th num>24 h</Th>
                <Th num>An/Ab</Th>
                <Th num>Übernachtung</Th>
              </tr>
            </thead>
            <tbody>
              {preview.rates.map((r) => (
                <Tr key={`${r.country}-${r.validFrom}`}>
                  <Td>{countryName(r.country)}</Td>
                  <Td>{fmtDate(r.validFrom)}</Td>
                  <Td num>{fmtEuro(r.fullDayCents)}</Td>
                  <Td num>{fmtEuro(r.partialDayCents)}</Td>
                  <Td num>{fmtEuro(r.overnightCents)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </FormDialog>
  );
}

function CostTypeMapping() {
  const types = useQuery(q.costTypes);
  const map = useQuery({ queryKey: ['travel-cost-types'], queryFn: () => api<{ mapping: Record<TravelCostKey, string | null> }>('/travel/cost-types') });
  const save = useApiMutation((m: Record<string, string>) => ({ path: '/travel/cost-types', method: 'PUT', body: m }), [['travel-cost-types']]);
  const m = map.data?.mapping;
  const options = (types.data ?? []).filter((t) => t.active && t.number >= 2000 && t.number < 3000);
  return (
    <Section title="Kostenart je Reisekostenart">
      <p className="text-sm text-muted-foreground">Bei der Freigabe werden die Kosten mit dieser Kostenart gebucht. Vorgabe: Reisekosten (2400), Firmenwagen-Kilometer Fahrzeug (2300).</p>
      <FormError error={map.error ?? save.error} />
      {m && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {TRAVEL_COST_KEYS.map((k) => (
            <Field key={k} label={TRAVEL_COST_KEY_LABELS[k]}>
              {(id) => (
                <Select
                  id={id}
                  value={m[k] ?? ''}
                  onChange={(e) => {
                    const next = Object.fromEntries(Object.entries({ ...m, [k]: e.target.value }).filter(([, v]) => !!v)) as Record<string, string>;
                    save.mutate(next);
                  }}
                >
                  {!m[k] && <option value="">—</option>}
                  {options.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.number} {t.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ))}
        </div>
      )}
    </Section>
  );
}
