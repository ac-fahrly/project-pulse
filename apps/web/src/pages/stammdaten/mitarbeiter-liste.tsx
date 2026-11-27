/** 2.1 Mitarbeiterliste mit Filter nach Organisationseinheit, Team und Status. */
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { KeyRoundIcon, PlusIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { FilterBar, SearchInput } from '@/components/ui/filters';
import { EmptyState, Field, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { fmtFte, parseHours, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { useMe } from '@/lib/session';
import { PageBody } from '@/pages/page-body';
import { WeekInputs } from './week-inputs';

export function EmployeeListPage() {
  const me = useMe();
  const employees = useQuery(q.employees);
  const lookups = useQuery(q.lookups);
  const [search, setSearch] = useState('');
  const [orgUnitId, setOrgUnitId] = useState('');
  const [teamId, setTeamId] = useState('');
  const [status, setStatus] = useState('aktiv');
  const [creating, setCreating] = useState(false);

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (employees.data ?? []).filter(
      (e) =>
        (!s || `${e.shortcode} ${e.firstName} ${e.lastName} ${e.personnelNo ?? ''}`.toLowerCase().includes(s)) &&
        (!orgUnitId || e.orgUnitId === orgUnitId) &&
        (!teamId || e.teamId === teamId) &&
        (!status || e.status === status),
    );
  }, [employees.data, search, orgUnitId, teamId, status]);

  const canCreate = me.permissions.includes('master.edit');

  return (
    <PageBody className="max-w-7xl">
      {canCreate && (
        <HeaderActions>
          <Button size="sm" onClick={() => setCreating(true)}>
            <PlusIcon />
            Mitarbeiter anlegen
          </Button>
        </HeaderActions>
      )}
      <FilterBar>
        <SearchInput value={search} onChange={setSearch} placeholder="Name, Kürzel, Personalnr." className="w-full sm:w-64" />
        <Select className="w-auto" value={orgUnitId} onChange={(e) => { setOrgUnitId(e.target.value); setTeamId(''); }} aria-label="Organisationseinheit">
          <option value="">alle Einheiten</option>
          {lookups.data?.orgUnits.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </Select>
        <Select className="w-auto" value={teamId} onChange={(e) => setTeamId(e.target.value)} aria-label="Team">
          <option value="">alle Teams</option>
          {lookups.data?.teams.filter((t) => !orgUnitId || t.orgUnitId === orgUnitId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">alle</option>
          <option value="aktiv">aktiv</option>
          <option value="künftig">künftig</option>
          <option value="ausgetreten">ausgetreten</option>
        </Select>
        <span className="ml-auto text-sm text-muted-foreground">
          <span className="num">{rows.length}</span> Mitarbeiter
        </span>
      </FilterBar>

      {employees.error ? (
        <p className="text-sm text-destructive">{(employees.error as Error).message}</p>
      ) : rows.length === 0 && !employees.isLoading ? (
        <EmptyState>Keine Mitarbeiter für diese Auswahl.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Kürzel</Th>
              <Th>Name</Th>
              <Th className="hidden md:table-cell">Personalnr.</Th>
              <Th>Team</Th>
              <Th className="hidden lg:table-cell">Organisationseinheit</Th>
              <Th className="hidden sm:table-cell">Kategorie</Th>
              <Th num>FTE</Th>
              <Th className="hidden sm:table-cell">Status</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <Tr key={e.id}>
                <Td className="num font-medium">
                  <Link to="/stammdaten/mitarbeiter/$employeeId" params={{ employeeId: e.id }} className="hover:underline">
                    {e.shortcode}
                  </Link>
                </Td>
                <Td>
                  <Link to="/stammdaten/mitarbeiter/$employeeId" params={{ employeeId: e.id }} className="hover:underline">
                    {e.lastName}, {e.firstName}
                  </Link>
                  {e.hasLogin && <KeyRoundIcon className="ml-1.5 inline size-3.5 text-muted-foreground" aria-label="mit Login" />}
                </Td>
                <Td className="num hidden text-muted-foreground md:table-cell">{e.personnelNo ?? '—'}</Td>
                <Td>{e.teamName ?? '—'}</Td>
                <Td className="hidden text-muted-foreground lg:table-cell">{e.orgUnitName ?? '—'}</Td>
                <Td className="hidden sm:table-cell">{e.categoryName ?? '—'}</Td>
                <Td num>{fmtFte(e.fte)}</Td>
                <Td className="hidden sm:table-cell">
                  <Badge variant={e.status === 'aktiv' ? 'default' : 'muted'}>{e.status}</Badge>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {creating && <CreateEmployeeDialog onClose={() => setCreating(false)} />}
    </PageBody>
  );
}

function CreateEmployeeDialog({ onClose }: { onClose: () => void }) {
  const lookups = useQuery(q.lookups);
  const navigate = useNavigate();
  const operative = lookups.data?.categories.find((c) => c.countsAs === 'operative');
  const [d, setD] = useState({
    shortcode: '',
    personnelNo: '',
    firstName: '',
    lastName: '',
    orgUnitId: '',
    teamId: '',
    entryDate: today(),
    categoryId: '',
    week: ['8', '8', '8', '8', '8', '0', '0'],
    vacationDaysPerYear: '30',
  });
  const categoryId = d.categoryId || operative?.id || '';
  const isFreelancer = lookups.data?.categories.find((c) => c.id === categoryId)?.isFreelancer ?? false;
  const minutes = d.week.map(parseHours);
  const save = useApiMutation(
    () => {
      if (minutes.some((m) => m === null)) throw new Error('Soll-Stunden je Tag zwischen 0 und 24 eingeben.');
      return {
        path: '/employees',
        method: 'POST',
        body: {
          shortcode: d.shortcode,
          personnelNo: d.personnelNo,
          firstName: d.firstName,
          lastName: d.lastName,
          teamId: d.teamId,
          entryDate: d.entryDate,
          categoryId,
          weekMinutes: minutes,
          vacationDaysPerYear: isFreelancer ? null : d.vacationDaysPerYear,
        },
      };
    },
    [['employees']],
  );
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Mitarbeiter anlegen"
      description="Legt Stammblatt, Team und ersten Beschäftigungszeitraum an. Alles Weitere im Stammblatt."
      onSubmit={() =>
        save.mutate(undefined, {
          onSuccess: (res) => {
            onClose();
            void navigate({ to: '/stammdaten/mitarbeiter/$employeeId', params: { employeeId: (res as { id: string }).id } });
          },
        })
      }
      pending={save.isPending}
      error={save.error}
      wide
    >
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="Kürzel">{(id) => <Input id={id} required maxLength={10} value={d.shortcode} onChange={(e) => setD({ ...d, shortcode: e.target.value.toUpperCase() })} />}</Field>
        <Field label="Personalnr.">{(id) => <Input id={id} value={d.personnelNo} onChange={(e) => setD({ ...d, personnelNo: e.target.value })} />}</Field>
        <Field label="Vorname">{(id) => <Input id={id} required value={d.firstName} onChange={(e) => setD({ ...d, firstName: e.target.value })} />}</Field>
        <Field label="Nachname">{(id) => <Input id={id} required value={d.lastName} onChange={(e) => setD({ ...d, lastName: e.target.value })} />}</Field>
        <Field label="Organisationseinheit" className="sm:col-span-2" hint="Bestimmt Feiertage und Kostenstelle; nur Teams dieser Einheit sind wählbar (2.1.1).">
          {(id) => (
            <Select id={id} required value={d.orgUnitId} onChange={(e) => setD({ ...d, orgUnitId: e.target.value, teamId: '' })}>
              <option value="">bitte wählen</option>
              {lookups.data?.orgUnits.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Team" className="sm:col-span-2">
          {(id) => (
            <Select id={id} required value={d.teamId} onChange={(e) => setD({ ...d, teamId: e.target.value })} disabled={!d.orgUnitId}>
              <option value="">bitte wählen</option>
              {lookups.data?.teams.filter((t) => t.orgUnitId === d.orgUnitId && t.active).map((t) => (
                <option key={t.id} value={t.id}>{t.name}{t.isOverhead ? ' (Overhead)' : ''}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Eintritt">{(id) => <Input id={id} type="date" required value={d.entryDate} onChange={(e) => setD({ ...d, entryDate: e.target.value })} />}</Field>
        <Field label="Kategorie" className="sm:col-span-2">
          {(id) => (
            <Select id={id} value={categoryId} onChange={(e) => setD({ ...d, categoryId: e.target.value })}>
              {lookups.data?.categories.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          )}
        </Field>
        {!isFreelancer && (
          <Field label="Urlaub/Jahr">{(id) => <Input id={id} inputMode="decimal" value={d.vacationDaysPerYear} onChange={(e) => setD({ ...d, vacationDaysPerYear: e.target.value })} />}</Field>
        )}
        <div className="sm:col-span-4">
          <WeekInputs value={d.week} onChange={(week) => setD({ ...d, week })} />
        </div>
      </div>
    </FormDialog>
  );
}
