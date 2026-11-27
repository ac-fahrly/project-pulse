/**
 * 1.4 Rollen zuweisen und beenden (Zugänge verwalten, Betrieb ohne Demodaten). Zuweisungen gelten „ab“ und enden mit
 * „bis“; Vergangenes bleibt erhalten. Team- und Projektleiter-Rechte ergeben sich weiter aus den Zuordnungen.
 */
import { useQuery } from '@tanstack/react-query';
import { PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';

type Scope = 'tenant' | 'org_unit' | 'team' | 'self';
const SCOPES: { value: Scope; label: string }[] = [
  { value: 'tenant', label: 'Mandant (ganze Firma)' },
  { value: 'org_unit', label: 'Organisationseinheit' },
  { value: 'team', label: 'Team' },
  { value: 'self', label: 'eigene Daten' },
];

export function AssignRoleButton({ roleId, roleName }: { roleId: string; roleName: string }) {
  const [open, setOpen] = useState(false);
  const [d, setD] = useState({ membershipId: '', scopeType: 'tenant' as Scope, scopeId: '', validFrom: today() });
  const members = useQuery({ queryKey: ['access-members'], queryFn: () => api<{ membershipId: string; label: string }[]>('/access/members'), enabled: open });
  const org = useQuery({ ...q.org, enabled: open });
  const units = org.data?.orgUnits ?? [];
  const teams = units.flatMap((u) => u.teams.map((t) => ({ id: t.id, name: `${t.name} (${u.name})` })));
  const assign = useApiMutation(
    () => ({
      path: '/access/assignments',
      method: 'POST',
      body: { roleId, membershipId: d.membershipId, scopeType: d.scopeType, scopeId: d.scopeType === 'org_unit' || d.scopeType === 'team' ? d.scopeId || null : null, validFrom: d.validFrom },
    }),
    [['roles']],
  );
  const close = (o: boolean) => {
    setOpen(o);
    if (!o) {
      setD({ membershipId: '', scopeType: 'tenant', scopeId: '', validFrom: today() });
      assign.reset();
    }
  };
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <PlusIcon /> Zuweisen
      </Button>
      <FormDialog
        open={open}
        onOpenChange={close}
        title={`Rolle „${roleName}“ zuweisen`}
        description="Nur Personen mit Login in dieser Firma (Stammdaten → Mitarbeiter → Login)."
        submitLabel="Zuweisen"
        pending={assign.isPending}
        error={assign.error}
        onSubmit={() => assign.mutate(undefined, { onSuccess: () => close(false) })}
      >
        <Field label="Person">
          {(id) => (
            <Select id={id} required value={d.membershipId} onChange={(e) => setD({ ...d, membershipId: e.target.value })}>
              <option value="">Bitte wählen …</option>
              {members.data?.map((m) => (
                <option key={m.membershipId} value={m.membershipId}>
                  {m.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Geltungsbereich">
          {(id) => (
            <Select id={id} value={d.scopeType} onChange={(e) => setD({ ...d, scopeType: e.target.value as Scope, scopeId: '' })}>
              {SCOPES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {(d.scopeType === 'org_unit' || d.scopeType === 'team') && (
          <Field label={d.scopeType === 'team' ? 'Team' : 'Organisationseinheit'}>
            {(id) => (
              <Select id={id} required value={d.scopeId} onChange={(e) => setD({ ...d, scopeId: e.target.value })}>
                <option value="">Bitte wählen …</option>
                {(d.scopeType === 'team' ? teams : units).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <Field label="gültig ab">{(id) => <Input id={id} type="date" required value={d.validFrom} onChange={(e) => setD({ ...d, validFrom: e.target.value })} />}</Field>
      </FormDialog>
    </>
  );
}

export function EndAssignmentButton({ assignmentId, label }: { assignmentId: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [validTo, setValidTo] = useState(today());
  const end = useApiMutation(() => ({ path: `/access/assignments/${assignmentId}/end`, method: 'POST', body: { validTo } }), [['roles']]);
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Beenden
      </Button>
      <FormDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) end.reset();
        }}
        title="Zuweisung beenden"
        description={label}
        submitLabel="Beenden"
        pending={end.isPending}
        error={end.error}
        onSubmit={() => end.mutate(undefined, { onSuccess: () => setOpen(false) })}
      >
        <Field label="gültig bis" hint="Liegt das Datum vor dem Beginn, wird die Zuweisung gelöscht.">
          {(id) => <Input id={id} type="date" required value={validTo} onChange={(e) => setValidTo(e.target.value)} />}
        </Field>
      </FormDialog>
    </>
  );
}
