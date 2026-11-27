/** 1.2 Organisationseinheiten, 1.3 Teams und Teamleiter „gültig ab“. */
import { useQuery } from '@tanstack/react-query';
import { BuildingIcon, CrownIcon, PencilIcon, PlusIcon, UserCogIcon, UsersIcon } from 'lucide-react';
import { useState } from 'react';
import { HolidayRegionSelect, regionLabel } from '@/components/holiday-region-select';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Select, Textarea } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import type { OrgTeam, OrgUnit } from '@/lib/api';
import { fmtDate, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { useMe } from '@/lib/session';
import { PageBody } from '@/pages/page-body';

type UnitDraft = Omit<OrgUnit, 'id' | 'teams' | 'canEdit'> & { id?: string };

export function OrganizationPage() {
  const me = useMe();
  const org = useQuery(q.org);
  const margins = useQuery({ ...q.margins, enabled: me.permissions.includes('budget.margin') });
  const [marginFor, setMarginFor] = useState<{ id: string; name: string; marginPct: string | null } | null>(null);
  const [unitDraft, setUnitDraft] = useState<UnitDraft | null>(null);
  const [teamDraft, setTeamDraft] = useState<{ id?: string; orgUnitId: string; name: string; isOverhead: boolean; active: boolean } | null>(null);
  const [leaderFor, setLeaderFor] = useState<OrgTeam | null>(null);

  if (org.error) return <PageBody><p className="text-sm text-destructive">{(org.error as Error).message}</p></PageBody>;
  const units = org.data?.orgUnits ?? [];
  const root = units.find((u) => u.parentId === null);
  const ordered = root ? [root, ...units.filter((u) => u !== root)] : units;
  const tenant = org.data?.tenant;

  return (
    <PageBody>
      {root?.canEdit && (
        <HeaderActions>
          <Button
            size="sm"
            onClick={() =>
              setUnitDraft({
                parentId: root.id,
                name: '',
                shortCode: null,
                street: null,
                postalCode: null,
                city: null,
                country: 'DE',
                isProfitCenter: false,
                holidayCountry: null,
                holidayRegion: null,
                notes: null,
              })
            }
          >
            <PlusIcon />
            Einheit anlegen
          </Button>
        </HeaderActions>
      )}
      <p className="text-sm text-muted-foreground">
        Mandant → Organisationseinheit → Team (1.2, 1.3). Einheiten tragen nur Abweichungen vom Mandanten; die Feiertage
        gelten für ihre Mitarbeiter. Teamleiter wechseln „gültig ab“ und bekommen die Teamleiter-Rechte automatisch.
      </p>
      <div className="grid gap-4 xl:grid-cols-2">
        {ordered.map((u) => (
          <Card key={u.id}>
            <CardHeader>
              <div className="flex items-start gap-2">
                <CardTitle className="flex flex-1 flex-wrap items-center gap-2">
                  <BuildingIcon className="size-4 text-primary" />
                  {u.name}
                  {u.parentId === null && <Badge variant="muted">Firma</Badge>}
                  {u.isProfitCenter && <Badge variant="outline">Profit-Center</Badge>}
                </CardTitle>
                {u.canEdit && (
                  <Button variant="ghost" size="icon-sm" aria-label={`${u.name} bearbeiten`} onClick={() => setUnitDraft({ ...u })}>
                    <PencilIcon />
                  </Button>
                )}
              </div>
              <CardDescription>
                {[
                  [u.street, [u.postalCode, u.city].filter(Boolean).join(' ')].filter(Boolean).join(', '),
                  u.holidayCountry
                    ? `Feiertage ${regionLabel(u.holidayCountry, u.holidayRegion)}`
                    : `Feiertage wie ${u.parentId ? 'übergeordnete Einheit' : `Mandant (${regionLabel(tenant?.country ?? 'DE', tenant?.region ?? null)})`}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <ul className="divide-y rounded-md border">
                {u.teams.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                    <UsersIcon className="size-4 text-muted-foreground" />
                    <span className={t.active ? 'font-medium' : 'font-medium text-muted-foreground line-through'}>{t.name}</span>
                    {t.isOverhead && <Badge variant="muted">Overhead</Badge>}
                    {!t.active && <Badge variant="outline">inaktiv</Badge>}
                    <span className="num text-xs text-muted-foreground">{t.members} MA</span>
                    {(() => {
                      const m = margins.data?.teams.find((x) => x.id === t.id);
                      if (!m) return null;
                      return (
                        <button
                          type="button"
                          disabled={!m.canEdit}
                          onClick={() => setMarginFor(m)}
                          className="num rounded border px-1.5 text-xs text-muted-foreground hover:bg-accent disabled:hover:bg-transparent"
                          title="Zielmarge des Teams (5.2)"
                        >
                          Marge {(m.marginPct ?? margins.data!.defaultMarginPct).replace('.', ',')} %{m.marginPct === null ? ' (Vorgabe)' : ''}
                        </button>
                      );
                    })()}
                    <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
                      {t.leader.current?.name && (
                        <span className="flex items-center gap-1" title={`Teamleiter seit ${fmtDate(t.leader.current.validFrom)}`}>
                          <CrownIcon className="size-3.5" />
                          {t.leader.current.name}
                        </span>
                      )}
                      {t.leader.history.some((h) => h.validFrom > today()) && (
                        <Badge variant="outline">Wechsel geplant</Badge>
                      )}
                    </span>
                    {u.canEdit && (
                      <span className="flex gap-1">
                        {!t.isOverhead && (
                          <Button variant="ghost" size="icon-sm" aria-label={`Teamleiter für ${t.name}`} onClick={() => setLeaderFor(t)}>
                            <UserCogIcon />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`${t.name} bearbeiten`}
                          onClick={() => setTeamDraft({ id: t.id, orgUnitId: u.id, name: t.name, isOverhead: t.isOverhead, active: t.active })}
                        >
                          <PencilIcon />
                        </Button>
                      </span>
                    )}
                  </li>
                ))}
                {u.teams.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">Keine Teams</li>}
              </ul>
              {u.canEdit && (
                <Button variant="outline" size="sm" onClick={() => setTeamDraft({ orgUnitId: u.id, name: '', isOverhead: false, active: true })}>
                  <PlusIcon />
                  Team anlegen
                </Button>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {unitDraft && <UnitDialog draft={unitDraft} units={units} onClose={() => setUnitDraft(null)} />}
      {teamDraft && <TeamDialog draft={teamDraft} onClose={() => setTeamDraft(null)} />}
      {leaderFor && <LeaderDialog team={leaderFor} onClose={() => setLeaderFor(null)} />}
      {marginFor && <MarginDialog team={marginFor} defaultPct={margins.data?.defaultMarginPct ?? '20'} onClose={() => setMarginFor(null)} />}
    </PageBody>
  );
}

function UnitDialog({ draft, units, onClose }: { draft: UnitDraft; units: OrgUnit[]; onClose: () => void }) {
  const [d, setD] = useState(draft);
  const isRoot = draft.id !== undefined && draft.parentId === null;
  const save = useApiMutation(
    () => {
      const { id, ...rest } = d;
      const body = isRoot ? { ...rest, parentId: undefined } : rest;
      return id ? { path: `/org/units/${id}`, method: 'PATCH', body } : { path: '/org/units', method: 'POST', body };
    },
    [['org-structure'], ['lookups']],
  );
  // keine Einheit unter sich selbst oder ihren Untereinheiten
  const descendants = new Set<string>();
  if (draft.id) {
    const walk = (id: string) => {
      descendants.add(id);
      units.filter((u) => u.parentId === id).forEach((u) => walk(u.id));
    };
    walk(draft.id);
  }
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={draft.id ? `${draft.name} bearbeiten` : 'Organisationseinheit anlegen'}
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      pending={save.isPending}
      error={save.error}
      wide
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name">
          {(id) => <Input id={id} required value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />}
        </Field>
        <Field label="Kürzel" hint="z. B. für Rechnungsnummern ({OE})">
          {(id) => <Input id={id} maxLength={10} value={d.shortCode ?? ''} onChange={(e) => setD({ ...d, shortCode: e.target.value || null })} />}
        </Field>
        {!isRoot && (
          <Field label="Übergeordnete Einheit" className="sm:col-span-2">
            {(id) => (
              <Select id={id} value={d.parentId ?? ''} onChange={(e) => setD({ ...d, parentId: e.target.value })}>
                {units
                  .filter((u) => !descendants.has(u.id))
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
              </Select>
            )}
          </Field>
        )}
        <Field label="Straße" className="sm:col-span-2">
          {(id) => <Input id={id} value={d.street ?? ''} onChange={(e) => setD({ ...d, street: e.target.value })} />}
        </Field>
        <Field label="PLZ">{(id) => <Input id={id} value={d.postalCode ?? ''} onChange={(e) => setD({ ...d, postalCode: e.target.value })} />}</Field>
        <Field label="Ort">{(id) => <Input id={id} value={d.city ?? ''} onChange={(e) => setD({ ...d, city: e.target.value })} />}</Field>
        <Field label="Feiertage" className="sm:col-span-2" hint="Bestimmt die Feiertage der Mitarbeiter dieser Einheit (1.2, 2.4).">
          {(id) => (
            <HolidayRegionSelect
              id={id}
              country={d.holidayCountry}
              region={d.holidayRegion}
              inheritLabel={isRoot ? 'wie Mandant' : 'wie übergeordnete Einheit'}
              onChange={(c, r) => setD({ ...d, holidayCountry: c, holidayRegion: r })}
            />
          )}
        </Field>
        <Checkbox
          className="sm:col-span-2"
          label="Eigene Ergebnisrechnung (Profit-Center)"
          checked={d.isProfitCenter}
          onChange={(e) => setD({ ...d, isProfitCenter: e.target.checked })}
        />
        <Field label="Notizen" className="sm:col-span-2">
          {(id) => <Textarea id={id} value={d.notes ?? ''} onChange={(e) => setD({ ...d, notes: e.target.value })} />}
        </Field>
      </div>
    </FormDialog>
  );
}

function TeamDialog({
  draft,
  onClose,
}: {
  draft: { id?: string; orgUnitId: string; name: string; isOverhead: boolean; active: boolean };
  onClose: () => void;
}) {
  const [d, setD] = useState(draft);
  const save = useApiMutation(
    () =>
      d.id
        ? { path: `/org/teams/${d.id}`, method: 'PATCH', body: { name: d.name, isOverhead: d.isOverhead, active: d.active } }
        : { path: '/org/teams', method: 'POST', body: { orgUnitId: d.orgUnitId, name: d.name, isOverhead: d.isOverhead } },
    [['org-structure'], ['lookups'], ['employees']],
  );
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={d.id ? 'Team bearbeiten' : 'Team anlegen'}
      description="Ein Team gehört dauerhaft zu seiner Organisationseinheit (1.3)."
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      pending={save.isPending}
      error={save.error}
    >
      <Field label="Name">{(id) => <Input id={id} required value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />}</Field>
      <Checkbox
        label="Overhead-Team (Verwaltung u. a., trägt keine eigenen Ziele)"
        checked={d.isOverhead}
        onChange={(e) => setD({ ...d, isOverhead: e.target.checked })}
      />
      {d.id && <Checkbox label="aktiv" checked={d.active} onChange={(e) => setD({ ...d, active: e.target.checked })} />}
    </FormDialog>
  );
}

function LeaderDialog({ team, onClose }: { team: OrgTeam; onClose: () => void }) {
  const employees = useQuery(q.employees);
  const members = (employees.data ?? []).filter((e) => e.teamId === team.id && e.status !== 'ausgetreten');
  const [employeeId, setEmployeeId] = useState<string>(team.leader.current?.employeeId ?? '');
  const [validFrom, setValidFrom] = useState(today());
  const save = useApiMutation(
    () => ({ path: `/org/teams/${team.id}/leaders`, method: 'POST', body: { employeeId: employeeId || null, validFrom } }),
    [['org-structure']],
  );
  const remove = useApiMutation((leaderId: string) => ({ path: `/org/teams/${team.id}/leaders/${leaderId}`, method: 'DELETE' }), [['org-structure']]);
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Teamleiter – ${team.name}`}
      description="Der Wechsel gilt ab dem gewählten Datum; frühere Zuordnungen bleiben unverändert (Grundregel 2)."
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      pending={save.isPending}
      error={save.error ?? remove.error}
    >
      <Field label="Teamleiter" hint="Wählbar sind die aktuellen Mitglieder des Teams.">
        {(id) => (
          <Select id={id} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">kein Teamleiter</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.shortcode} – {m.firstName} {m.lastName}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="gültig ab">{(id) => <Input id={id} type="date" required value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />}</Field>
      {team.leader.history.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Verlauf</p>
          <ul className="divide-y rounded-md border text-sm">
            {[...team.leader.history].reverse().map((h) => (
              <li key={h.id} className="flex items-center gap-3 px-3 py-1.5">
                <span className="num text-xs text-muted-foreground">ab {fmtDate(h.validFrom)}</span>
                <span className="flex-1">{h.name ?? 'kein Teamleiter'}</span>
                {h.validFrom > today() && (
                  <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => remove.mutate(h.id)}>
                    entfernen
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </FormDialog>
  );
}

/** 5.2 Zielmarge je Team (Teamleiter bzw. Geschäftsführung, Entscheidung Phase 3). */
function MarginDialog({ team, defaultPct, onClose }: { team: { id: string; name: string; marginPct: string | null }; defaultPct: string; onClose: () => void }) {
  const [value, setValue] = useState(team.marginPct?.replace('.', ',') ?? '');
  const save = useApiMutation(() => ({ path: `/org/teams/${team.id}/margin`, method: 'PATCH', body: { marginPct: value.trim() === '' ? null : value } }), [['margins']]);
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Zielmarge – ${team.name}`}
      description={`Vorgabe für neue Projekte des Teams. Leer = Vorgabe des Mandanten (${defaultPct.replace('.', ',')} %). Bestehende Projekte behalten ihre Marge.`}
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      pending={save.isPending}
      error={save.error}
    >
      <Field label="Marge in %">{(id) => <Input id={id} className="num" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />}</Field>
    </FormDialog>
  );
}
