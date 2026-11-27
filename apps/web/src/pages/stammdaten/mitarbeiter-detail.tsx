/**
 * 2.1 Mitarbeiter-Stammblatt: Allgemein, Kontakt und Foto, Team und Arbeitszeit (2.1.1, 2.1.2),
 * Lohnkosten und Stundensätze (2.1.3, 2.1.4), Login (1.5.2). Versionierte Bereiche nur „gültig ab“.
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { AlertTriangleIcon, ArrowLeftIcon, ImageUpIcon, KeyRoundIcon, PlusIcon, Trash2Icon, UserIcon } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { HolidayRegionSelect, regionLabel } from '@/components/holiday-region-select';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Section, Select, Table, Tabs, TabsContent, TabsList, TabsTrigger, Td, Textarea, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { centsToInput, fmtDate, fmtEuro, fmtFte, fmtHours, parseEuro, parseHours, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { authConfigQuery } from '@/lib/session';
import type { EmployeeDetail, EmploymentPeriod, VersionRow } from '@/lib/types';
import { PageBody } from '@/pages/page-body';
import { minutesToInputs, WeekInputs } from './week-inputs';

const OVERTIME_LABELS = { none: 'kein Modell', fixed_inclusive: 'feste Inklusivstunden', percent_inclusive: 'prozentuale Inklusivstunden' } as const;

export function EmployeeDetailPage() {
  const { employeeId } = useParams({ strict: false }) as { employeeId: string };
  const emp = useQuery(q.employee(employeeId));
  if (emp.error) {
    return (
      <PageBody>
        <BackLink />
        <p className="text-sm text-destructive">{(emp.error as Error).message}</p>
      </PageBody>
    );
  }
  const e = emp.data;
  if (!e) return <PageBody><BackLink /></PageBody>;
  return (
    <PageBody>
      <BackLink />
      <div className="flex flex-wrap items-center gap-4">
        <Avatar photo={e.photo} />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold tracking-tight">
            {e.title ? `${e.title} ` : ''}
            {e.firstName} {e.lastName}
          </h2>
          <p className="text-sm text-muted-foreground">
            <span className="num">{e.shortcode}</span>
            {e.personnelNo && <> · Personalnr. <span className="num">{e.personnelNo}</span></>} · {e.teamAssignments.at(-1)?.teamName ?? '—'}
          </p>
        </div>
        <Badge variant={e.status === 'aktiv' ? 'default' : 'muted'}>{e.status}</Badge>
        {e.user && (
          <Badge variant="outline" className="gap-1">
            <KeyRoundIcon className="size-3" /> {e.user.loginShortcode}
          </Badge>
        )}
      </div>
      {e.warnings.length > 0 && (
        <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          {e.warnings.map((w) => (
            <p key={w} className="flex items-start gap-2">
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-600" />
              {w}
            </p>
          ))}
        </div>
      )}

      <Tabs defaultValue="allgemein">
        <TabsList>
          <TabsTrigger value="allgemein">Allgemein</TabsTrigger>
          <TabsTrigger value="arbeitszeit">Team und Arbeitszeit</TabsTrigger>
          {(e.access.canSeeSalary || e.access.canSeeExternalRates) && <TabsTrigger value="kosten">Lohnkosten und Sätze</TabsTrigger>}
          <TabsTrigger value="login">Login</TabsTrigger>
        </TabsList>
        <TabsContent value="allgemein">
          <GeneralTab e={e} />
        </TabsContent>
        <TabsContent value="arbeitszeit" className="space-y-8">
          <TeamSection e={e} />
          <EmploymentSection e={e} />
        </TabsContent>
        <TabsContent value="kosten" className="space-y-8">
          <CostsTab e={e} />
        </TabsContent>
        <TabsContent value="login">
          <LoginTab e={e} />
        </TabsContent>
      </Tabs>
    </PageBody>
  );
}

function BackLink() {
  return (
    <Link to="/stammdaten/mitarbeiter" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeftIcon className="size-4" /> Mitarbeiterliste
    </Link>
  );
}

function Avatar({ photo, size = 'size-14' }: { photo: string | null; size?: string }) {
  return photo ? (
    <img src={photo} alt="" className={`${size} rounded-full object-cover`} />
  ) : (
    <span className={`flex ${size} items-center justify-center rounded-full bg-muted text-muted-foreground`}>
      <UserIcon className="size-6" />
    </span>
  );
}

const invalidateEmp = (id: string) => [['employees', id], ['employees'], ['org-structure']];

/* Allgemein --------------------------------------------------------------------------------------- */

function GeneralTab({ e }: { e: EmployeeDetail }) {
  const lookups = useQuery(q.lookups);
  const [d, setD] = useState({ ...e });
  const [quals, setQuals] = useState(e.qualificationGroupIds);
  const editable = e.access.canEdit;
  const save = useApiMutation(
    () => ({
      path: `/employees/${e.id}`,
      method: 'PATCH',
      body: {
        shortcode: d.shortcode,
        personnelNo: d.personnelNo,
        firstName: d.firstName,
        lastName: d.lastName,
        title: d.title,
        businessEmail: d.businessEmail,
        businessPhone: d.businessPhone,
        businessMobile: d.businessMobile,
        privateStreet: d.privateStreet,
        privatePostalCode: d.privatePostalCode,
        privateCity: d.privateCity,
        privatePhone: d.privatePhone,
        privateEmail: d.privateEmail,
        notes: d.notes,
      },
    }),
    invalidateEmp(e.id),
  );
  const saveQuals = useApiMutation(() => ({ path: `/employees/${e.id}/qualifications`, method: 'PUT', body: { ids: quals } }), invalidateEmp(e.id));
  const text = (key: keyof typeof d, label: string, cls = '', type = 'text') => (
    <Field label={label} className={cls}>
      {(id) => (
        <Input
          id={id}
          type={type}
          disabled={!editable}
          value={(d[key] as string | null) ?? ''}
          onChange={(ev) => setD({ ...d, [key]: ev.target.value })}
        />
      )}
    </Field>
  );

  return (
    <form
      className="grid gap-6 lg:grid-cols-[1fr_16rem]"
      onSubmit={(ev) => {
        ev.preventDefault();
        save.mutate(undefined, { onSuccess: () => { if (quals.join() !== e.qualificationGroupIds.join()) saveQuals.mutate(); } });
      }}
    >
      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-4">
          {text('shortcode', 'Kürzel')}
          {text('personnelNo', 'Personalnr.')}
          {text('title', 'Titel')}
          <div className="hidden sm:block" />
          {text('firstName', 'Vorname', 'sm:col-span-2')}
          {text('lastName', 'Nachname', 'sm:col-span-2')}
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Qualifikationsgruppen (externe Sätze je Gruppe, 2.1.1)</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {lookups.data?.qualificationGroups.filter((g) => g.active || quals.includes(g.id)).map((g) => (
              <Checkbox
                key={g.id}
                label={g.name}
                disabled={!editable}
                checked={quals.includes(g.id)}
                onChange={(ev) => setQuals(ev.target.checked ? [...quals, g.id] : quals.filter((x) => x !== g.id))}
              />
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-3">
          <h4 className="text-sm font-semibold sm:col-span-3">Geschäftlich</h4>
          {text('businessEmail', 'E-Mail', '', 'email')}
          {text('businessPhone', 'Telefon')}
          {text('businessMobile', 'Mobil')}
          <h4 className="text-sm font-semibold sm:col-span-3">Privat</h4>
          {text('privateStreet', 'Straße', 'sm:col-span-3')}
          {text('privatePostalCode', 'PLZ')}
          {text('privateCity', 'Ort', 'sm:col-span-2')}
          {text('privatePhone', 'Telefon')}
          {text('privateEmail', 'E-Mail', 'sm:col-span-2', 'email')}
        </div>
        <Field label="Notizen">
          {(id) => <Textarea id={id} disabled={!editable} value={d.notes ?? ''} onChange={(ev) => setD({ ...d, notes: ev.target.value })} />}
        </Field>
        {editable && (
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={save.isPending}>Speichern</Button>
            {save.isSuccess && !save.isPending && <span className="text-sm text-muted-foreground">Gespeichert.</span>}
            <FormError error={save.error ?? saveQuals.error} />
          </div>
        )}
      </div>
      <PhotoCard e={e} />
    </form>
  );
}

/** Foto im Browser auf höchstens 320 px verkleinern (2.1 „verkleinert gespeichert“). */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

function PhotoCard({ e }: { e: EmployeeDetail }) {
  const input = useRef<HTMLInputElement>(null);
  const save = useApiMutation((photo: string | null) => ({ path: `/employees/${e.id}/photo`, method: 'PUT', body: { photo } }), invalidateEmp(e.id));
  return (
    <Card className="h-fit">
      <CardHeader>
        <CardTitle className="text-sm">Foto</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col items-center gap-3">
        <Avatar photo={e.photo} size="size-32" />
        {e.access.canEdit && (
          <div className="flex gap-2">
            <input
              ref={input}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={async (ev) => {
                const file = ev.target.files?.[0];
                if (file) save.mutate(await shrink(file));
                ev.target.value = '';
              }}
            />
            <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
              <ImageUpIcon /> Hochladen
            </Button>
            {e.photo && (
              <Button type="button" variant="ghost" size="sm" onClick={() => save.mutate(null)}>
                Entfernen
              </Button>
            )}
          </div>
        )}
        <FormError error={save.error} />
      </CardContent>
    </Card>
  );
}

/* Versionierte Bereiche ----------------------------------------------------------------------------- */

type PeriodLike = Pick<VersionRow, 'id' | 'validFrom' | 'validTo'>;

function DeleteFuture({ path, row, rows, invalidate }: { path: string; row: PeriodLike; rows: PeriodLike[]; invalidate: string[][] }) {
  const latest = [...rows].sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0];
  const del = useApiMutation(() => ({ path, method: 'DELETE' }), invalidate);
  if (latest?.id !== row.id || row.validFrom <= today()) return null;
  return (
    <Button variant="ghost" size="icon-sm" aria-label="Geplante Version löschen" title="Geplante Version löschen" onClick={() => del.mutate()}>
      <Trash2Icon />
    </Button>
  );
}

function current(rows: PeriodLike[]): string | null {
  const t = today();
  return rows.find((r) => r.validFrom <= t && (r.validTo === null || t <= r.validTo))?.id ?? null;
}

function ValidityCell({ row, currentId }: { row: PeriodLike; currentId: string | null }) {
  return (
    <Td className="num whitespace-nowrap">
      {fmtDate(row.validFrom)} – {row.validTo ? fmtDate(row.validTo) : 'offen'}
      {row.id === currentId && <Badge className="ml-2">aktuell</Badge>}
      {row.validFrom > today() && <Badge variant="outline" className="ml-2">geplant</Badge>}
    </Td>
  );
}

function TeamSection({ e }: { e: EmployeeDetail }) {
  const lookups = useQuery(q.lookups);
  const [open, setOpen] = useState(false);
  const currentTeam = e.teamAssignments.filter((a) => a.validFrom <= today()).at(-1) ?? e.teamAssignments[0];
  const currentOu = lookups.data?.teams.find((t) => t.id === currentTeam?.teamId)?.orgUnitId ?? '';
  const [orgUnitId, setOrgUnitId] = useState(currentOu);
  const [teamId, setTeamId] = useState('');
  const [validFrom, setValidFrom] = useState(today());
  const save = useApiMutation(() => ({ path: `/employees/${e.id}/team-assignments`, method: 'POST', body: { teamId, validFrom } }), invalidateEmp(e.id));
  const rows = e.teamAssignments.map((a, i) => ({ ...a, validTo: e.teamAssignments[i + 1] ? prevDay(e.teamAssignments[i + 1]!.validFrom) : null }));
  const cur = current(rows);
  return (
    <Section
      title="Team und Organisationseinheit (gültig ab)"
      actions={
        e.access.canEdit && (
          <Button size="sm" variant="outline" onClick={() => { setOrgUnitId(currentOu); setTeamId(''); setOpen(true); }}>
            <PlusIcon /> Teamwechsel
          </Button>
        )
      }
    >
      <Table>
        <thead>
          <tr><Th>Zeitraum</Th><Th>Team</Th><Th>Organisationseinheit</Th><Th className="w-10" /></tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <Tr key={a.id}>
              <ValidityCell row={a} currentId={cur} />
              <Td>{a.teamName}</Td>
              <Td className="text-muted-foreground">{a.orgUnitName}</Td>
              <Td>{e.access.canEdit && rows.length > 1 && <DeleteFuture path={`/employees/${e.id}/team-assignments/${a.id}`} row={a} rows={rows} invalidate={invalidateEmp(e.id)} />}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      <p className="text-xs text-muted-foreground">Bisherige Stunden und Kosten bleiben beim alten Team; FTE und Ziele beider Teams passen sich ab dem Wechseldatum an (2.1.1).</p>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title="Teamwechsel"
        description="Die Organisationseinheit ergibt sich aus dem Team."
        onSubmit={() => save.mutate(undefined, { onSuccess: () => setOpen(false) })}
        pending={save.isPending}
        error={save.error}
      >
        <Field label="Organisationseinheit">
          {(id) => (
            <Select id={id} value={orgUnitId} onChange={(ev) => { setOrgUnitId(ev.target.value); setTeamId(''); }}>
              {lookups.data?.orgUnits.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Neues Team">
          {(id) => (
            <Select id={id} required value={teamId} onChange={(ev) => setTeamId(ev.target.value)}>
              <option value="">bitte wählen</option>
              {lookups.data?.teams.filter((t) => t.orgUnitId === orgUnitId && t.active).map((t) => (
                <option key={t.id} value={t.id}>{t.name}{t.isOverhead ? ' (Overhead)' : ''}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="gültig ab">{(id) => <Input id={id} type="date" required value={validFrom} onChange={(ev) => setValidFrom(ev.target.value)} />}</Field>
      </FormDialog>
    </Section>
  );
}

function prevDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function EmploymentSection({ e }: { e: EmployeeDetail }) {
  const [draftFrom, setDraftFrom] = useState<EmploymentPeriod | null | 'new'>(null);
  const [ending, setEnding] = useState<EmploymentPeriod | null>(null);
  const rows = e.employmentPeriods;
  const cur = current(rows);
  return (
    <Section
      title="Beschäftigungszeiträume (2.1.2)"
      actions={
        e.access.canEdit && (
          <Button size="sm" variant="outline" onClick={() => setDraftFrom(rows.at(-1) ?? 'new')}>
            <PlusIcon /> Neuer Zeitraum
          </Button>
        )
      }
    >
      {rows.length === 0 ? (
        <EmptyState>Kein Beschäftigungszeitraum.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Zeitraum</Th>
              <Th>Kategorie</Th>
              <Th className="hidden md:table-cell">Soll Mo–So</Th>
              <Th num>FTE</Th>
              <Th className="hidden lg:table-cell">Urlaub</Th>
              <Th className="hidden lg:table-cell">Überstunden</Th>
              <Th className="hidden xl:table-cell">Feiertage</Th>
              <Th className="w-20" />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <Tr key={p.id}>
                <ValidityCell row={p} currentId={cur} />
                <Td>{p.categoryName}</Td>
                <Td className="num hidden text-xs md:table-cell">{p.weekMinutes.map(fmtHours).join(' · ')}</Td>
                <Td num>
                  {fmtFte(p.fte)} <span className="text-xs text-muted-foreground">{p.employmentKind}</span>
                </Td>
                <Td className="hidden lg:table-cell">{p.isFreelancer ? '—' : `${(p.vacationDaysPerYear ?? '—').replace('.', ',')} Tage`}</Td>
                <Td className="hidden lg:table-cell">
                  {OVERTIME_LABELS[p.overtimeModel]}
                  {p.overtimeInclusiveValue && ` (${p.overtimeInclusiveValue.replace('.', ',')}${p.overtimeModel === 'percent_inclusive' ? ' %' : ' h'})`}
                </Td>
                <Td className="hidden text-muted-foreground xl:table-cell">{p.holidayCountry ? regionLabel(p.holidayCountry, p.holidayRegion) : 'wie OE'}</Td>
                <Td className="whitespace-nowrap text-right">
                  {e.access.canEdit && (
                    <>
                      <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setEnding(p)}>
                        {p.validTo ? 'Ende ändern' : 'beenden'}
                      </Button>
                      <DeleteFuture path={`/employees/${e.id}/employment-periods/${p.id}`} row={p} rows={rows} invalidate={invalidateEmp(e.id)} />
                    </>
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <p className="text-xs text-muted-foreground">
        Ändert sich etwas, wird der laufende Zeitraum am Vortag beendet und ein neuer angelegt. Bereits begonnene Zeiträume bleiben erhalten.
      </p>
      {draftFrom && <EmploymentDialog e={e} base={draftFrom === 'new' ? null : draftFrom} onClose={() => setDraftFrom(null)} />}
      {ending && <EndDialog e={e} period={ending} onClose={() => setEnding(null)} />}
    </Section>
  );
}

function EndDialog({ e, period, onClose }: { e: EmployeeDetail; period: EmploymentPeriod; onClose: () => void }) {
  const [validTo, setValidTo] = useState(period.validTo ?? '');
  const save = useApiMutation(
    () => ({ path: `/employees/${e.id}/employment-periods/${period.id}/end`, method: 'PATCH', body: { validTo: validTo || null } }),
    invalidateEmp(e.id),
  );
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Ende des Zeitraums"
      description="Für einen Austritt das letzte Arbeitsdatum eintragen; leer lassen für „offen“."
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      pending={save.isPending}
      error={save.error}
    >
      <Field label="bis einschließlich">{(id) => <Input id={id} type="date" value={validTo} onChange={(ev) => setValidTo(ev.target.value)} />}</Field>
    </FormDialog>
  );
}

function EmploymentDialog({ e, base, onClose }: { e: EmployeeDetail; base: EmploymentPeriod | null; onClose: () => void }) {
  const lookups = useQuery(q.lookups);
  const [d, setD] = useState({
    validFrom: today(),
    validTo: '',
    categoryId: base?.categoryId ?? lookups.data?.categories[0]?.id ?? '',
    week: minutesToInputs(base?.weekMinutes ?? [480, 480, 480, 480, 480, 0, 0]),
    vacationDaysPerYear: base?.vacationDaysPerYear?.replace('.', ',') ?? '30',
    vacationDaysFirstYear: base?.vacationDaysFirstYear?.replace('.', ',') ?? '',
    vacationDaysLastYear: base?.vacationDaysLastYear?.replace('.', ',') ?? '',
    shortDayMode: base?.shortDayMode ?? 'full_day',
    overtimeModel: base?.overtimeModel ?? 'none',
    overtimeInclusiveValue: base?.overtimeInclusiveValue?.replace('.', ',') ?? '',
    overtimeCap: base?.overtimeCapMinutes != null ? fmtHours(base.overtimeCapMinutes) : '',
    statutory: base?.breakModel?.statutory ?? true,
    windows: (base?.breakModel?.windows ?? []).map((w) => ({ ...w })),
    holidayCountry: base?.holidayCountry ?? null,
    holidayRegion: base?.holidayRegion ?? null,
  });
  const isFreelancer = lookups.data?.categories.find((c) => c.id === d.categoryId)?.isFreelancer ?? false;
  const dec = (v: string) => (v.trim() === '' ? null : v.trim().replace(',', '.'));
  const save = useApiMutation(() => {
    const minutes = d.week.map(parseHours);
    if (minutes.some((m) => m === null)) throw new Error('Soll-Stunden je Tag zwischen 0 und 24 eingeben.');
    const capHours = d.overtimeCap.trim() === '' ? null : Number(d.overtimeCap.trim().replace(',', '.'));
    if (capHours !== null && (Number.isNaN(capHours) || capHours < 0)) throw new Error('Deckelung in Stunden eingeben.');
    return {
      path: `/employees/${e.id}/employment-periods`,
      method: 'POST',
      body: {
        validFrom: d.validFrom,
        validTo: d.validTo || null,
        categoryId: d.categoryId,
        weekMinutes: minutes,
        vacationDaysPerYear: isFreelancer ? null : dec(d.vacationDaysPerYear),
        vacationDaysFirstYear: isFreelancer ? null : dec(d.vacationDaysFirstYear),
        vacationDaysLastYear: isFreelancer ? null : dec(d.vacationDaysLastYear),
        shortDayMode: d.shortDayMode,
        overtimeModel: isFreelancer ? 'none' : d.overtimeModel,
        overtimeInclusiveValue: isFreelancer || d.overtimeModel === 'none' ? null : dec(d.overtimeInclusiveValue),
        overtimeCapMinutes: isFreelancer || d.overtimeModel === 'none' || capHours === null ? null : Math.round(capHours * 60),
        breakModel: isFreelancer ? null : { statutory: d.statutory, windows: d.windows },
        holidayCountry: d.holidayCountry,
        holidayRegion: d.holidayRegion,
      },
    };
  }, invalidateEmp(e.id));

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Neuer Beschäftigungszeitraum"
      description="Vorbelegt mit dem letzten Zeitraum. Der laufende Zeitraum endet am Vortag des neuen."
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      pending={save.isPending}
      error={save.error}
      wide
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="gültig ab">{(id) => <Input id={id} type="date" required value={d.validFrom} onChange={(ev) => setD({ ...d, validFrom: ev.target.value })} />}</Field>
        <Field label="bis (optional)">{(id) => <Input id={id} type="date" value={d.validTo} onChange={(ev) => setD({ ...d, validTo: ev.target.value })} />}</Field>
        <Field label="Kategorie" hint="steuert FTE und Ziele (2.1.1)">
          {(id) => (
            <Select id={id} value={d.categoryId} onChange={(ev) => setD({ ...d, categoryId: ev.target.value })}>
              {lookups.data?.categories.filter((c) => c.active || c.id === d.categoryId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          )}
        </Field>
        <div className="sm:col-span-3">
          <WeekInputs value={d.week} onChange={(week) => setD({ ...d, week })} />
        </div>
        {isFreelancer ? (
          <p className="text-sm text-muted-foreground sm:col-span-3">Freie Mitarbeiter haben keinen Urlaubsanspruch, kein Überstunden- und kein Pausenmodell (2.1.1).</p>
        ) : (
          <>
            <Field label="Urlaub pro Jahr (Tage)">{(id) => <Input id={id} inputMode="decimal" value={d.vacationDaysPerYear} onChange={(ev) => setD({ ...d, vacationDaysPerYear: ev.target.value })} />}</Field>
            <Field label="im ersten Jahr" hint="leer = anteilig">{(id) => <Input id={id} inputMode="decimal" value={d.vacationDaysFirstYear} onChange={(ev) => setD({ ...d, vacationDaysFirstYear: ev.target.value })} />}</Field>
            <Field label="im letzten Jahr" hint="leer = anteilig">{(id) => <Input id={id} inputMode="decimal" value={d.vacationDaysLastYear} onChange={(ev) => setD({ ...d, vacationDaysLastYear: ev.target.value })} />}</Field>
            <Field label="Kurze Arbeitstage zählen" className="sm:col-span-3">
              {(id) => (
                <Select id={id} value={d.shortDayMode} onChange={(ev) => setD({ ...d, shortDayMode: ev.target.value as 'full_day' | 'hours' })}>
                  <option value="full_day">als voller Urlaubstag</option>
                  <option value="hours">stundenbasiert</option>
                </Select>
              )}
            </Field>
            <Field label="Überstundenmodell (monatsweise)">
              {(id) => (
                <Select id={id} value={d.overtimeModel} onChange={(ev) => setD({ ...d, overtimeModel: ev.target.value as typeof d.overtimeModel })}>
                  {Object.entries(OVERTIME_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              )}
            </Field>
            {d.overtimeModel !== 'none' && (
              <>
                <Field label={d.overtimeModel === 'percent_inclusive' ? 'Inklusivstunden in % des Solls' : 'Inklusivstunden je Monat'}>
                  {(id) => <Input id={id} inputMode="decimal" value={d.overtimeInclusiveValue} onChange={(ev) => setD({ ...d, overtimeInclusiveValue: ev.target.value })} />}
                </Field>
                <Field label="Deckelung (Stunden)" hint="leer = keine">
                  {(id) => <Input id={id} inputMode="decimal" value={d.overtimeCap} onChange={(ev) => setD({ ...d, overtimeCap: ev.target.value })} />}
                </Field>
              </>
            )}
            <div className="space-y-2 sm:col-span-3">
              <p className="text-sm font-medium">Pausenmodell</p>
              <Checkbox
                label="gesetzliche Mindestpausen (ab 6 h 30 min, ab 9 h 45 min; Pausen unter 15 min zählen nicht)"
                checked={d.statutory}
                onChange={(ev) => setD({ ...d, statutory: ev.target.checked })}
              />
              {d.windows.map((w, i) => (
                <div key={i} className="flex flex-wrap items-end gap-2">
                  <Field label="Fenster von">{(id) => <Input id={id} type="time" className="w-28" value={w.start} onChange={(ev) => setD({ ...d, windows: d.windows.map((x, j) => (j === i ? { ...x, start: ev.target.value } : x)) })} />}</Field>
                  <Field label="bis">{(id) => <Input id={id} type="time" className="w-28" value={w.end} onChange={(ev) => setD({ ...d, windows: d.windows.map((x, j) => (j === i ? { ...x, end: ev.target.value } : x)) })} />}</Field>
                  <Field label="min. Min.">{(id) => <Input id={id} type="number" min={0} className="w-24" value={w.minMinutes} onChange={(ev) => setD({ ...d, windows: d.windows.map((x, j) => (j === i ? { ...x, minMinutes: Number(ev.target.value) } : x)) })} />}</Field>
                  <Field label="max. Min.">{(id) => <Input id={id} type="number" min={0} className="w-24" value={w.maxMinutes} onChange={(ev) => setD({ ...d, windows: d.windows.map((x, j) => (j === i ? { ...x, maxMinutes: Number(ev.target.value) } : x)) })} />}</Field>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label="Pausenfenster entfernen" onClick={() => setD({ ...d, windows: d.windows.filter((_, j) => j !== i) })}>
                    <Trash2Icon />
                  </Button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => setD({ ...d, windows: [...d.windows, { start: '12:00', end: '14:00', minMinutes: 30, maxMinutes: 60 }] })}>
                <PlusIcon /> Pausenfenster
              </Button>
            </div>
          </>
        )}
        <Field label="Feiertagsregel" className="sm:col-span-3" hint="Abweichende Regel für diesen Mitarbeiter (2.1.2)">
          {(id) => (
            <HolidayRegionSelect
              id={id}
              country={d.holidayCountry}
              region={d.holidayRegion}
              inheritLabel="wie Organisationseinheit"
              onChange={(c, r) => setD({ ...d, holidayCountry: c, holidayRegion: r })}
            />
          )}
        </Field>
      </div>
    </FormDialog>
  );
}

/* Lohnkosten und Sätze --------------------------------------------------------------------------- */

interface VersionField {
  key: string;
  label: string;
  kind: 'euro' | 'bool' | 'select';
  options?: { value: string; label: string }[];
}

function VersionedSection({
  e,
  title,
  path,
  rows,
  columns,
  fields,
  hint,
}: {
  e: EmployeeDetail;
  title: string;
  path: string;
  rows: VersionRow[];
  columns: { label: string; render: (r: VersionRow) => ReactNode; num?: boolean }[];
  fields: VersionField[];
  hint?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const last = rows.at(-1);
  const initial = () =>
    Object.fromEntries(
      fields.map((f) => [
        f.key,
        f.kind === 'euro' ? centsToInput(last?.[f.key] as number | undefined) : f.kind === 'bool' ? String(last?.[f.key] ?? true) : String(last?.[f.key] ?? f.options?.[0]?.value ?? ''),
      ]),
    );
  const [d, setD] = useState<Record<string, string>>(initial);
  const [validFrom, setValidFrom] = useState(today());
  const save = useApiMutation(() => {
    const body: Record<string, unknown> = { validFrom };
    for (const f of fields) {
      if (f.kind === 'euro') {
        const c = parseEuro(d[f.key] ?? '');
        if (c === null) throw new Error(`${f.label}: Betrag in Euro eingeben, z. B. 4.300,00`);
        body[f.key] = c;
      } else if (f.kind === 'bool') body[f.key] = d[f.key] === 'true';
      else body[f.key] = d[f.key] === '' ? null : d[f.key];
    }
    return { path: `/employees/${e.id}/${path}`, method: 'POST', body };
  }, invalidateEmp(e.id));
  const cur = current(rows);
  return (
    <Section
      title={title}
      actions={
        e.access.canEdit && (
          <Button size="sm" variant="outline" onClick={() => { setD(initial()); setValidFrom(today()); setOpen(true); }}>
            <PlusIcon /> Neuer Wert ab …
          </Button>
        )
      }
    >
      {rows.length === 0 ? (
        <EmptyState>Noch kein Eintrag.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Zeitraum</Th>
              {columns.map((c) => <Th key={c.label} num={c.num}>{c.label}</Th>)}
              <Th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Tr key={r.id}>
                <ValidityCell row={r} currentId={cur} />
                {columns.map((c) => <Td key={c.label} num={c.num}>{c.render(r)}</Td>)}
                <Td>{e.access.canEdit && <DeleteFuture path={`/employees/${e.id}/${path}/${r.id}`} row={r} rows={rows} invalidate={invalidateEmp(e.id)} />}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title={`${title}: neuer Wert`}
        description="Gilt ab dem gewählten Datum; der laufende Wert endet am Vortag."
        onSubmit={() => save.mutate(undefined, { onSuccess: () => setOpen(false) })}
        pending={save.isPending}
        error={save.error}
      >
        <Field label="gültig ab">{(id) => <Input id={id} type="date" required value={validFrom} onChange={(ev) => setValidFrom(ev.target.value)} />}</Field>
        {fields.map((f) =>
          f.kind === 'bool' ? (
            <Checkbox key={f.key} label={f.label} checked={d[f.key] === 'true'} onChange={(ev) => setD({ ...d, [f.key]: String(ev.target.checked) })} />
          ) : f.kind === 'select' ? (
            <Field key={f.key} label={f.label}>
              {(id) => (
                <Select id={id} value={d[f.key] ?? ''} onChange={(ev) => setD({ ...d, [f.key]: ev.target.value })}>
                  {f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              )}
            </Field>
          ) : (
            <Field key={f.key} label={`${f.label} (€)`}>
              {(id) => <Input id={id} className="num" inputMode="decimal" required value={d[f.key] ?? ''} onChange={(ev) => setD({ ...d, [f.key]: ev.target.value })} />}
            </Field>
          ),
        )}
      </FormDialog>
    </Section>
  );
}

function CostsTab({ e }: { e: EmployeeDetail }) {
  const lookups = useQuery(q.lookups);
  const isFreelancer = e.employmentPeriods.find((p) => p.id === current(e.employmentPeriods))?.isFreelancer ?? e.employmentPeriods.at(-1)?.isFreelancer;
  const ouName = (id: unknown) => lookups.data?.orgUnits.find((u) => u.id === id)?.name ?? 'alle Einheiten';
  return (
    <>
      {e.salaryPeriods && !isFreelancer && (
        <VersionedSection
          e={e}
          title="Gehalt und Soziallasten (monatlich, 2.1.3)"
          path="salary-periods"
          rows={e.salaryPeriods}
          columns={[
            { label: 'Bruttogehalt', num: true, render: (r) => fmtEuro(r.grossMonthlyCents as number) },
            { label: 'AG-Anteil Sozialabgaben', num: true, render: (r) => fmtEuro(r.employerSocialMonthlyCents as number) },
          ]}
          fields={[
            { key: 'grossMonthlyCents', label: 'Bruttogehalt', kind: 'euro' },
            { key: 'employerSocialMonthlyCents', label: 'AG-Anteil Sozialabgaben', kind: 'euro' },
          ]}
          hint="Personalkosten kommen ausschließlich aus dem Mitarbeiterstamm. Buchungen daraus entstehen mit der Kostenbuchung (Phase 4)."
        />
      )}
      {e.freelancerRates && isFreelancer && (
        <VersionedSection
          e={e}
          title="Vereinbarter Stundensatz (freier Mitarbeiter, 2.1.1)"
          path="freelancer-rates"
          rows={e.freelancerRates}
          columns={[
            { label: 'Satz je Stunde', num: true, render: (r) => fmtEuro(r.agreedRateCents as number) },
            { label: 'Sach-/Overhead-Zuschlag', render: (r) => (r.addOverheadShare ? 'ja' : 'nein (z. B. Fernarbeit)') },
          ]}
          fields={[
            { key: 'agreedRateCents', label: 'Satz je Stunde', kind: 'euro' },
            { key: 'addOverheadShare', label: 'Sach- und Overhead-Anteil zuschlagen (8.1)', kind: 'bool' },
          ]}
        />
      )}
      {e.hourlyRates && (
        <VersionedSection
          e={e}
          title="Interne Stundensätze von Hand (2.1.4)"
          path="hourly-rates"
          rows={e.hourlyRates}
          columns={[
            { label: 'Art', render: (r) => (r.kind === 'project' ? 'Projektstundensatz' : 'Mitarbeiterkostensatz') },
            { label: 'Organisationseinheit', render: (r) => ouName(r.orgUnitId) },
            { label: 'Satz', num: true, render: (r) => fmtEuro(r.rateCents as number) },
          ]}
          fields={[
            { key: 'kind', label: 'Art', kind: 'select', options: [{ value: 'project', label: 'Projektstundensatz (Vollkosten)' }, { value: 'employee_cost', label: 'Mitarbeiterkostensatz (nur Gehalt)' }] },
            { key: 'orgUnitId', label: 'gilt für', kind: 'select', options: [{ value: '', label: 'alle Einheiten' }, ...(lookups.data?.orgUnits.map((u) => ({ value: u.id, label: u.name })) ?? [])] },
            { key: 'rateCents', label: 'Satz je Stunde', kind: 'euro' },
          ]}
          hint="Ohne hinterlegten Satz rechnet das Programm einen aus, frühestens ab dem zweiten Beschäftigungsmonat (8.1). Von Hand nur für Ausreißer."
        />
      )}
      {e.access.canSeeSalary && <RateDerivationSection e={e} />}
      {e.externalRates && (
        <VersionedSection
          e={e}
          title="Externer Stundensatz (Mitarbeiterstamm, 2.1.4)"
          path="external-rates"
          rows={e.externalRates.filter((r) => r.scope === 'employee')}
          columns={[{ label: 'Satz', num: true, render: (r) => fmtEuro(r.rateCents as number) }]}
          fields={[{ key: 'rateCents', label: 'Satz je Stunde', kind: 'euro' }]}
          hint="Reihenfolge: Phase → Projekt je Mitarbeiter → Projekt je Qualifikationsgruppe → Mitarbeiterstamm. Projekt- und Phasensätze folgen mit Phase 3."
        />
      )}
    </>
  );
}

/** 8.1 Herleitung der internen Sätze je Monat (Fenster der Vormonate) und wirksamer Satz (2.1.4). */
function RateDerivationSection({ e }: { e: EmployeeDetail }) {
  const rates = useQuery(q.employeeRates(e.id));
  const r = rates.data;
  const SOURCE: Record<string, string> = {
    manual: 'von Hand',
    calculated: 'berechnet',
    org_unit_average: 'Durchschnitt OE',
    freelancer: 'vereinbart',
    none: '—',
    missing: 'nicht bestimmbar',
  };
  const rate = (x: { rateCents: number | null; source: string }) => (
    <span>
      <span className="num">{x.rateCents === null ? '—' : fmtEuro(x.rateCents)}</span>
      <span className="ml-1.5 text-xs text-muted-foreground">{SOURCE[x.source]}</span>
    </span>
  );
  return (
    <Section title="Sätze des Rechenkerns (8.1)">
      <FormError error={rates.error} />
      {r && (
        <Table>
          <thead>
            <tr>
              <Th>Monat</Th>
              <Th className="hidden lg:table-cell">Fenster</Th>
              <Th num className="hidden md:table-cell" title="G·a/P">Gehalt Projekt</Th>
              <Th num className="hidden md:table-cell" title="G·(1−a)/P">Gehalt Gemein</Th>
              <Th num className="hidden md:table-cell" title="S/P">Soziallasten</Th>
              <Th num className="hidden md:table-cell" title="(K_Sach + K_OH)/ΣP">Sach + Overhead</Th>
              <Th num className="hidden xl:table-cell" title="Projektstundenanteil">a</Th>
              <Th>Projektstundensatz</Th>
              <Th>Mitarbeiterkostensatz</Th>
            </tr>
          </thead>
          <tbody>
            {r.months.map((m) => {
              const t = m.derivation?.terms;
              return (
                <Tr key={m.month}>
                  <Td className="num whitespace-nowrap">{m.month.slice(5, 7)}/{m.month.slice(0, 4)}</Td>
                  <Td className="num hidden text-xs text-muted-foreground lg:table-cell">
                    {m.window[0]!.slice(5, 7)}/{m.window[0]!.slice(2, 4)} – {m.window.at(-1)!.slice(5, 7)}/{m.window.at(-1)!.slice(2, 4)}
                  </Td>
                  <Td num className="hidden md:table-cell">{t && m.derivation!.projectRateCents > 0 ? fmtEuro(t.grossProject) : '—'}</Td>
                  <Td num className="hidden md:table-cell">{t && m.derivation!.projectRateCents > 0 ? fmtEuro(t.grossOverhead) : '—'}</Td>
                  <Td num className="hidden md:table-cell">{t && m.derivation!.projectRateCents > 0 ? fmtEuro(t.social) : '—'}</Td>
                  <Td num className="hidden md:table-cell">{fmtEuro(m.officeShareCents)}</Td>
                  <Td num className="hidden xl:table-cell">{m.derivation ? `${Number(m.derivation.projectSharePct).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %` : '—'}</Td>
                  <Td>{m.kind === 'overhead' && m.project.source === 'none' ? <span className="text-xs text-muted-foreground">Overhead: kein eigener Satz, Kosten umgelegt</span> : rate(m.project)}</Td>
                  <Td>{rate(m.employeeCost)}</Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      )}
      <p className="text-xs text-muted-foreground">
        Projektstundensatz = G·a/P + G·(1−a)/P + S/P + (K_Sach + K_OH)/ΣP, jeder Term auf Cent gerundet; Mitarbeiterkostensatz = (G + S)/(Projekt- + Gemeinstunden).
        Grundlage sind die {r?.windowMonths ?? 3} Vormonate mit erfassten Zeiten (Option unter Einrichtung). Reihenfolge: von Hand (OE-spezifisch vor allgemein) → berechnet → Durchschnitt der OE.
      </p>
    </Section>
  );
}

/* Login (1.5.2) ----------------------------------------------------------------------------------- */

function LoginTab({ e }: { e: EmployeeDetail }) {
  const authMode = useQuery(authConfigQuery).data?.mode;
  const [mode, setMode] = useState<'create' | 'link'>('create');
  const [loginShortcode, setLoginShortcode] = useState(e.shortcode);
  const [password, setPassword] = useState('');
  const link = useApiMutation(
    () => ({
      path: `/employees/${e.id}/login`,
      method: 'POST',
      body: mode === 'link' ? { mode, loginShortcode } : { mode, loginShortcode, password: password || undefined },
    }),
    invalidateEmp(e.id),
  );
  const unlink = useApiMutation(() => ({ path: `/employees/${e.id}/login`, method: 'DELETE' }), invalidateEmp(e.id));

  if (e.user) {
    return (
      <Card className="max-w-lg">
        <CardHeader>
          <CardTitle className="text-sm">Verknüpftes Login</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>
            <span className="num font-medium">{e.user.loginShortcode}</span> · {e.user.displayName}
            {e.user.email && <span className="text-muted-foreground"> · {e.user.email}</span>}
          </p>
          <p className="text-muted-foreground">
            Ein Login gilt für alle Firmen; je Firma gibt es einen eigenen Mitarbeiter-Datensatz (1.5.2). Rechte über Rollen (Einstellungen → Rollen und Rechte).
          </p>
          {e.access.canManageLogin && authMode && authMode !== 'oidc' && <PasswordReset employeeId={e.id} />}
          {e.access.canManageLogin && (
            <Button variant="outline" size="sm" onClick={() => unlink.mutate()} disabled={unlink.isPending}>
              Login lösen (Zugang zu dieser Firma beenden)
            </Button>
          )}
          <FormError error={unlink.error} />
        </CardContent>
      </Card>
    );
  }
  if (!e.access.canManageLogin) return <EmptyState>Kein Login verknüpft.</EmptyState>;
  return (
    <form
      className="max-w-lg space-y-4"
      onSubmit={(ev) => {
        ev.preventDefault();
        link.mutate();
      }}
    >
      <p className="text-sm text-muted-foreground">
        Der Mitarbeiter bekommt Zugang zu dieser Firma mit der Rolle „Mitarbeiter“ für seine eigenen Daten. Weitere Rollen
        (z. B. Verwaltung) unter Einstellungen → Rollen und Rechte; Team- und Projektleiter-Rechte ergeben sich aus der Zuordnung.
      </p>
      <div className="flex gap-4">
        <Checkbox label="neues Login anlegen" checked={mode === 'create'} onChange={() => setMode('create')} />
        <Checkbox label="vorhandenes Login (andere Firma)" checked={mode === 'link'} onChange={() => setMode('link')} />
      </div>
      <Field label="Login-Kürzel" hint={mode === 'link' ? 'Kürzel des bestehenden Logins exakt eingeben.' : undefined}>
        {(id) => <Input id={id} required value={loginShortcode} onChange={(ev) => setLoginShortcode(ev.target.value.toUpperCase())} />}
      </Field>
      {mode === 'create' && (
        <Field
          label={authMode === 'password' ? 'Startpasswort' : 'Passwort (nur lokaler Dev-Login)'}
          hint={
            authMode === 'password'
              ? 'Mindestens 10 Zeichen. Der Mitarbeiter meldet sich mit Kürzel oder E-Mail an und ändert es danach selbst (Kontomenü → Passwort ändern).'
              : 'Produktiv meldet sich der Mitarbeiter über den zentralen Login-Dienst an.'
          }
        >
          {(id) => <Input id={id} type="password" autoComplete="new-password" value={password} onChange={(ev) => setPassword(ev.target.value)} />}
        </Field>
      )}
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={link.isPending}>
          <KeyRoundIcon /> Login verknüpfen
        </Button>
        <FormError error={link.error} />
      </div>
    </form>
  );
}

/** Passwort eines verknüpften Logins neu setzen (Passwort vergessen); der Mitarbeiter ändert es danach selbst. */
function PasswordReset({ employeeId }: { employeeId: string }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const reset = useApiMutation(() => ({ path: `/employees/${employeeId}/login/password`, method: 'PUT', body: { password } }), []);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <KeyRoundIcon /> Passwort neu setzen
      </Button>
      <FormDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) {
            setPassword('');
            reset.reset();
          }
        }}
        title="Passwort neu setzen"
        description={reset.isSuccess ? 'Gespeichert. Bitte das Passwort auf sicherem Weg weitergeben.' : 'Mindestens 10 Zeichen. Der Mitarbeiter ändert es nach der Anmeldung selbst.'}
        submitLabel={reset.isSuccess ? 'Schließen' : 'Passwort setzen'}
        pending={reset.isPending}
        error={reset.error}
        onSubmit={() => (reset.isSuccess ? setOpen(false) : reset.mutate())}
      >
        {!reset.isSuccess && (
          <Field label="Neues Passwort">
            {(id) => <Input id={id} type="password" autoComplete="new-password" required value={password} onChange={(ev) => setPassword(ev.target.value)} />}
          </Field>
        )}
      </FormDialog>
    </>
  );
}
