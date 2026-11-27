/**
 * 2.4 Vorlagen und Kataloge: Feiertage und Messgrößen (zentral, für alle Mandanten), Tätigkeitslisten mit
 * Vererbung global → OE → Projekt, Marker; dazu Kategorien und Qualifikationsgruppen (2.1.1); Honorartafeln,
 * Teilleistungsbewertung, weitere Regelwerke und Leistungstexte des Honorarmoduls (Stufe 2b, honorar-kataloge.tsx).
 */
import { useQuery } from '@tanstack/react-query';
import { EyeOffIcon, PencilIcon, PlusIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { HolidayRegionSelect } from '@/components/holiday-region-select';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Section, Select, Table, Tabs, TabsContent, TabsList, TabsTrigger, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { fmtDate } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { useMe } from '@/lib/session';
import { COUNTS_AS_LABELS } from '@/lib/types';
import { VAT_MODE_LABELS, VAT_RATE_KINDS } from '@pulse/domain';
import { PageBody } from '@/pages/page-body';
import { FeeTablesTab, RuleSetsTab, TeilleistungenTab, TextTemplatesTab } from './honorar-kataloge';
import { TravelRatesTab, VehiclesTab } from './reisekosten-stamm';

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

export function TemplatesPage() {
  return (
    <PageBody>
      <Tabs defaultValue="feiertage">
        <TabsList>
          <TabsTrigger value="feiertage">Feiertage</TabsTrigger>
          <TabsTrigger value="taetigkeiten">Tätigkeiten</TabsTrigger>
          <TabsTrigger value="marker">Marker</TabsTrigger>
          <TabsTrigger value="kategorien">Kategorien</TabsTrigger>
          <TabsTrigger value="qualifikationen">Qualifikationen</TabsTrigger>
          <TabsTrigger value="messgroessen">Messgrößen</TabsTrigger>
          <TabsTrigger value="honorartafeln">Honorartafeln</TabsTrigger>
          <TabsTrigger value="teilleistungen">Teilleistungen</TabsTrigger>
          <TabsTrigger value="regelwerke">Regelwerke</TabsTrigger>
          <TabsTrigger value="leistungstexte">Leistungstexte</TabsTrigger>
          <TabsTrigger value="ust">Umsatzsteuer</TabsTrigger>
          <TabsTrigger value="fahrzeuge">Fahrzeuge</TabsTrigger>
          <TabsTrigger value="laender">Länderliste</TabsTrigger>
        </TabsList>
        <TabsContent value="feiertage"><HolidaysTab /></TabsContent>
        <TabsContent value="taetigkeiten"><ActivitiesTab /></TabsContent>
        <TabsContent value="marker"><MarkersTab /></TabsContent>
        <TabsContent value="kategorien"><CategoriesTab /></TabsContent>
        <TabsContent value="qualifikationen"><QualificationsTab /></TabsContent>
        <TabsContent value="messgroessen"><MeasureTypesTab /></TabsContent>
        <TabsContent value="honorartafeln"><FeeTablesTab /></TabsContent>
        <TabsContent value="teilleistungen"><TeilleistungenTab /></TabsContent>
        <TabsContent value="regelwerke"><RuleSetsTab /></TabsContent>
        <TabsContent value="leistungstexte"><TextTemplatesTab /></TabsContent>
        <TabsContent value="ust"><VatRatesTab /></TabsContent>
        <TabsContent value="fahrzeuge"><VehiclesTab /></TabsContent>
        <TabsContent value="laender"><TravelRatesTab /></TabsContent>
      </Tabs>
    </PageBody>
  );
}

function HolidaysTab() {
  const org = useQuery(q.org);
  const [country, setCountry] = useState<string | null>(null);
  const [region, setRegion] = useState<string | null>(null);
  const [year, setYear] = useState(new Date().getFullYear());
  const c = country ?? org.data?.tenant.country ?? 'DE';
  const r = country ? region : (org.data?.tenant.region ?? null);
  const holidays = useQuery({ ...q.holidays(c, r, year), enabled: !!org.data });
  return (
    <Section title="Feiertage (zentrale Vorlage, 2.4)">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-full sm:w-80">
          <HolidayRegionSelect country={c} region={r} onChange={(cc, rr) => { setCountry(cc); setRegion(rr); }} />
        </div>
        <Select className="w-28" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Jahr">
          {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - 1 + i).map((y) => <option key={y} value={y}>{y}</option>)}
        </Select>
      </div>
      <Table>
        <thead>
          <tr><Th>Datum</Th><Th>Tag</Th><Th>Feiertag</Th><Th>Umfang</Th></tr>
        </thead>
        <tbody>
          {holidays.data?.map((h) => (
            <Tr key={h.date}>
              <Td className="num">{fmtDate(h.date)}</Td>
              <Td className="text-muted-foreground">{WEEKDAYS[new Date(`${h.date}T00:00:00Z`).getUTCDay()]}</Td>
              <Td>{h.name}</Td>
              <Td>{h.fraction === 0.5 ? <Badge variant="outline">halber Tag</Badge> : 'ganzer Tag'}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      <p className="text-xs text-muted-foreground">
        Regionen sind Bundesländer; teilweise geltende Feiertage zählen dort, wo sie überwiegend gelten (z. B. Mariä Himmelfahrt in Bayern).
        Abweichungen über die Feiertagsregel je Mitarbeiter. Das Programm bucht Feiertage ab Phase 4 automatisch als Gemeinzeit.
        Halbe Tage am 24./31.12. stellt die Einrichtung ein.
      </p>
    </Section>
  );
}

function ActivitiesTab() {
  const lookups = useQuery(q.lookups);
  const [orgUnitId, setOrgUnitId] = useState<string>('');
  const data = useQuery(q.activities(orgUnitId || null));
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const keys = [['activities']];
  const add = useApiMutation(() => ({ path: '/activities', method: 'POST', body: { orgUnitId: orgUnitId || null, name } }), keys);
  const hide = useApiMutation((hidesActivityId: string) => ({ path: '/activities', method: 'POST', body: { orgUnitId, hidesActivityId } }), keys);
  const del = useApiMutation((id: string) => ({ path: `/activities/${id}`, method: 'DELETE' }), keys);
  const toggle = useApiMutation((v: { id: string; active: boolean }) => ({ path: `/activities/${v.id}`, method: 'PATCH', body: { active: v.active } }), keys);
  const rename = useApiMutation(() => ({ path: `/activities/${editing!.id}`, method: 'PATCH', body: { name: editing!.name } }), keys);
  const d = data.data;
  const level = orgUnitId ? (d?.level ?? []) : (d?.global ?? []);
  const hidden = level.filter((a) => a.hidesActivityId);
  const own = level.filter((a) => !a.hidesActivityId);
  const canEdit = d?.canEdit ?? false;
  const nameOf = (id: string | null) => [...(d?.global ?? []), ...(d?.level ?? [])].find((a) => a.id === id)?.name ?? 'geerbte Tätigkeit';

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Section title="Ebene">
        <Select value={orgUnitId} onChange={(e) => setOrgUnitId(e.target.value)} aria-label="Ebene">
          <option value="">global (alle Einheiten)</option>
          {lookups.data?.orgUnits.map((u) => <option key={u.id} value={u.id}>Organisationseinheit: {u.name}</option>)}
        </Select>
        <p className="text-xs text-muted-foreground">
          Tätigkeitslisten werden vererbt: global → Organisationseinheit → Projekt (Projekte ab Phase 3). Jede Ebene kann Tätigkeiten der oberen ausblenden und eigene ergänzen.
        </p>
        {orgUnitId && d && (
          <div className="space-y-2">
            <h4 className="text-sm font-medium">Geerbt</h4>
            <ul className="divide-y rounded-md border text-sm">
              {d.inherited.map((a) => (
                <li key={a.id} className="flex items-center px-3 py-1.5">
                  <span className="flex-1">{a.name}</span>
                  {canEdit && (
                    <Button variant="ghost" size="sm" onClick={() => hide.mutate(a.id)}>
                      <EyeOffIcon /> ausblenden
                    </Button>
                  )}
                </li>
              ))}
              {d.inherited.length === 0 && <li className="px-3 py-2 text-muted-foreground">—</li>}
            </ul>
            {hidden.length > 0 && (
              <>
                <h4 className="text-sm font-medium">Ausgeblendet</h4>
                <ul className="divide-y rounded-md border text-sm">
                  {hidden.map((a) => (
                    <li key={a.id} className="flex items-center px-3 py-1.5">
                      <span className="flex-1 text-muted-foreground line-through">{nameOf(a.hidesActivityId)}</span>
                      {canEdit && (
                        <Button variant="ghost" size="sm" onClick={() => del.mutate(a.id)}>
                          <RotateCcwIcon /> wieder einblenden
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </Section>
      <Section title={orgUnitId ? 'Eigene Tätigkeiten dieser Einheit' : 'Globale Tätigkeiten'}>
        {canEdit && (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate(undefined, { onSuccess: () => setName('') });
            }}
          >
            <Input placeholder="Neue Tätigkeit" value={name} onChange={(e) => setName(e.target.value)} aria-label="Neue Tätigkeit" />
            <Button type="submit" disabled={!name.trim()}><PlusIcon /> Hinzufügen</Button>
          </form>
        )}
        <FormError error={add.error ?? del.error ?? hide.error ?? toggle.error} />
        {own.length === 0 ? (
          <EmptyState>Keine eigenen Tätigkeiten.</EmptyState>
        ) : (
          <ul className="divide-y rounded-md border text-sm">
            {own.map((a) => (
              <li key={a.id} className="flex items-center gap-2 px-3 py-1.5">
                <span className={a.active ? 'flex-1' : 'flex-1 text-muted-foreground line-through'}>{a.name}</span>
                {canEdit && (
                  <>
                    <Checkbox label="aktiv" checked={a.active} onChange={(e) => toggle.mutate({ id: a.id, active: e.target.checked })} />
                    <Button variant="ghost" size="icon-sm" aria-label={`${a.name} umbenennen`} onClick={() => setEditing({ id: a.id, name: a.name })}><PencilIcon /></Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`${a.name} löschen`} onClick={() => del.mutate(a.id)}><Trash2Icon /></Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {d && (
          <p className="text-xs text-muted-foreground">
            Wirksam in der Zeiterfassung: {d.effective.map((a) => a.name).join(', ') || '—'}
          </p>
        )}
      </Section>
      {editing && (
        <FormDialog
          open
          onOpenChange={(o) => !o && setEditing(null)}
          title="Tätigkeit umbenennen"
          onSubmit={() => rename.mutate(undefined, { onSuccess: () => setEditing(null) })}
          pending={rename.isPending}
          error={rename.error}
        >
          <Field label="Name">{(id) => <Input id={id} required value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />}</Field>
        </FormDialog>
      )}
    </div>
  );
}

function MarkersTab() {
  const me = useMe();
  const markers = useQuery(q.markers);
  const [draft, setDraft] = useState<{ id?: string; name: string; color: string } | null>(null);
  const save = useApiMutation(
    () => (draft!.id ? { path: `/markers/${draft!.id}`, method: 'PATCH', body: { name: draft!.name, color: draft!.color } } : { path: '/markers', method: 'POST', body: { name: draft!.name, color: draft!.color } }),
    [['markers']],
  );
  const del = useApiMutation((id: string) => ({ path: `/markers/${id}`, method: 'DELETE' }), [['markers']]);
  const canEdit = me.permissions.includes('master.edit');
  return (
    <Section
      title="Marker (frei definierbare Kennzeichen für Projekte und Phasen)"
      actions={canEdit && <Button size="sm" variant="outline" onClick={() => setDraft({ name: '', color: '#0f766e' })}><PlusIcon /> Marker</Button>}
    >
      <div className="flex flex-wrap gap-2">
        {markers.data?.map((m) => (
          <span key={m.id} className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm">
            <span className="size-2.5 rounded-full" style={{ background: m.color }} />
            {m.name}
            {canEdit && (
              <>
                <button type="button" className="text-muted-foreground hover:text-foreground" aria-label={`${m.name} bearbeiten`} onClick={() => setDraft(m)}><PencilIcon className="size-3.5" /></button>
                <button type="button" className="text-muted-foreground hover:text-foreground" aria-label={`${m.name} löschen`} onClick={() => del.mutate(m.id)}><Trash2Icon className="size-3.5" /></button>
              </>
            )}
          </span>
        ))}
        {markers.data?.length === 0 && <EmptyState>Keine Marker.</EmptyState>}
      </div>
      <p className="text-xs text-muted-foreground">Zuordnung zu Projekten und Phasen (einzeln oder für viele Phasen auf einmal) folgt mit Phase 3.</p>
      <FormError error={del.error} />
      {draft && (
        <FormDialog open onOpenChange={(o) => !o && setDraft(null)} title={draft.id ? 'Marker bearbeiten' : 'Marker anlegen'} onSubmit={() => save.mutate(undefined, { onSuccess: () => setDraft(null) })} pending={save.isPending} error={save.error}>
          <Field label="Name">{(id) => <Input id={id} required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}</Field>
          <Field label="Farbe">{(id) => <Input id={id} type="color" className="h-10 w-20 p-1" value={draft.color} onChange={(e) => setDraft({ ...draft, color: e.target.value })} />}</Field>
        </FormDialog>
      )}
    </Section>
  );
}

function CategoriesTab() {
  const me = useMe();
  const cats = useQuery(q.categories);
  const [draft, setDraft] = useState<{ id?: string; name: string; countsAs: 'operative' | 'overhead' | 'none'; active: boolean; systemKey?: string | null } | null>(null);
  const save = useApiMutation(
    () => {
      const body = { name: draft!.name, countsAs: draft!.countsAs, active: draft!.active };
      return draft!.id ? { path: `/master/categories/${draft!.id}`, method: 'PATCH', body } : { path: '/master/categories', method: 'POST', body };
    },
    [['categories'], ['lookups']],
  );
  const canEdit = me.permissions.includes('master.edit');
  return (
    <Section
      title="Kategorien (2.1.1)"
      actions={canEdit && <Button size="sm" variant="outline" onClick={() => setDraft({ name: '', countsAs: 'none', active: true })}><PlusIcon /> Kategorie</Button>}
    >
      <Table>
        <thead><tr><Th>Kategorie</Th><Th>zählt</Th><Th /><Th className="w-10" /></tr></thead>
        <tbody>
          {cats.data?.map((c) => (
            <Tr key={c.id}>
              <Td className="font-medium">{c.name}</Td>
              <Td>{COUNTS_AS_LABELS[c.countsAs]}</Td>
              <Td className="space-x-1">{c.systemKey && <Badge variant="muted">vorbelegt</Badge>}{c.isFreelancer && <Badge variant="outline">freier Mitarbeiter</Badge>}{!c.active && <Badge variant="outline">inaktiv</Badge>}</Td>
              <Td>{canEdit && <Button variant="ghost" size="icon-sm" aria-label={`${c.name} bearbeiten`} onClick={() => setDraft(c)}><PencilIcon /></Button>}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      <p className="text-xs text-muted-foreground">
        Die Kategorie steuert die Zielberechnung: Operative bilden die FTE ihres Teams, Overhead wird anteilig auf die Teams verteilt (3.1.2).
        Freie Mitarbeiter zählen standardmäßig nicht; über die Kategorie umstellbar.
      </p>
      {draft && (
        <FormDialog open onOpenChange={(o) => !o && setDraft(null)} title={draft.id ? 'Kategorie bearbeiten' : 'Kategorie anlegen'} onSubmit={() => save.mutate(undefined, { onSuccess: () => setDraft(null) })} pending={save.isPending} error={save.error}>
          <Field label="Name">{(id) => <Input id={id} required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}</Field>
          <Field label="zählt wie">
            {(id) => (
              <Select id={id} value={draft.countsAs} disabled={!!draft.systemKey && draft.systemKey !== 'freelancer'} onChange={(e) => setDraft({ ...draft, countsAs: e.target.value as typeof draft.countsAs })}>
                {Object.entries(COUNTS_AS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            )}
          </Field>
          <Checkbox label="aktiv" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
        </FormDialog>
      )}
    </Section>
  );
}

function QualificationsTab() {
  const me = useMe();
  const groups = useQuery(q.qualificationGroups);
  const [name, setName] = useState('');
  const keys = [['qualification-groups'], ['lookups']];
  const add = useApiMutation(() => ({ path: '/master/qualification-groups', method: 'POST', body: { name } }), keys);
  const toggle = useApiMutation((v: { id: string; active: boolean }) => ({ path: `/master/qualification-groups/${v.id}`, method: 'PATCH', body: { active: v.active } }), keys);
  const canEdit = me.permissions.includes('master.edit');
  return (
    <Section title="Qualifikationsgruppen (für externe Stundensätze je Gruppe, 2.1.1)">
      {canEdit && (
        <form className="flex max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined, { onSuccess: () => setName('') }); }}>
          <Input placeholder="z. B. Bauleiter/in" value={name} onChange={(e) => setName(e.target.value)} aria-label="Neue Qualifikationsgruppe" />
          <Button type="submit" disabled={!name.trim()}><PlusIcon /> Hinzufügen</Button>
        </form>
      )}
      <FormError error={add.error ?? toggle.error} />
      <ul className="max-w-md divide-y rounded-md border text-sm">
        {groups.data?.map((g) => (
          <li key={g.id} className="flex items-center px-3 py-1.5">
            <span className={g.active ? 'flex-1' : 'flex-1 text-muted-foreground line-through'}>{g.name}</span>
            {canEdit && <Checkbox label="aktiv" checked={g.active} onChange={(e) => toggle.mutate({ id: g.id, active: e.target.checked })} />}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function MeasureTypesTab() {
  const types = useQuery(q.measureTypes);
  return (
    <Section title="Projekt-Messgrößen (zentrale Vorlage, für Aufwandsvergleiche)">
      <Table className="max-w-lg">
        <thead><tr><Th>Messgröße</Th><Th>Einheit</Th></tr></thead>
        <tbody>
          {types.data?.map((t) => (
            <Tr key={t.key}><Td>{t.name}</Td><Td className="num">{t.unit}</Td></Tr>
          ))}
        </tbody>
      </Table>
    </Section>
  );
}

/** 2.4 Umsatzsteuersätze je Land mit Gültigkeit (zentral für alle Mandanten); mitgelieferte, ungeprüfte Sätze „bitte prüfen“ */
function VatRatesTab() {
  const vat = useQuery(q.vatRates);
  const rows = [...(vat.data?.rates ?? [])].sort((a, b) => a.country.localeCompare(b.country) || VAT_RATE_KINDS.indexOf(a.kind) - VAT_RATE_KINDS.indexOf(b.kind) || (a.validFrom < b.validFrom ? 1 : -1));
  return (
    <Section title="Umsatzsteuersätze je Land">
      <p className="text-sm text-muted-foreground">
        Zentrale Tabelle für alle Firmen. Maßgeblich ist das Sitzland der Firma ({vat.data?.tenantCountry ?? '…'}), je Projekt umstellbar; der Satz richtet sich nach dem Ende des
        Leistungszeitraums. Reverse Charge und steuerfreie Leistungen über „0 %“ am Projekt.
      </p>
      <FormError error={vat.error} />
      <Table>
        <thead>
          <tr>
            <Th>Land</Th>
            <Th>Art</Th>
            <Th>gültig ab</Th>
            <Th num>Satz</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Tr key={`${r.country}-${r.kind}-${r.validFrom}`}>
              <Td>{r.country}</Td>
              <Td>{VAT_MODE_LABELS[r.kind]}</Td>
              <Td>{fmtDate(r.validFrom)}</Td>
              <Td num>{Number(r.ratePct).toLocaleString('de-DE')} %</Td>
              <Td>{r.checked === false && <Badge variant="outline">bitte prüfen</Badge>}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </Section>
  );
}
