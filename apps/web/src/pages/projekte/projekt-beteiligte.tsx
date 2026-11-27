/**
 * 2.3 Rollen je Projekt (Spec-Update 25.11.2026, Stufe 4a): Rechnungsempfänger (auch Schuldner: neue Rechnungen,
 * offene Posten, Mahnung, Zahlungsziel), Bauleiter, Entwurfsverfasser, Projektsteuerer, Fachplaner, sonstige.
 */
import { PROJECT_ADDRESS_ROLE_LABELS, PROJECT_ADDRESS_ROLES, type ProjectAddressRole } from '@pulse/domain';
import { useQuery } from '@tanstack/react-query';
import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, Field, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';

interface RoleRow {
  id: string;
  role: ProjectAddressRole;
  roleLabel: string;
  label: string | null;
  note: string | null;
  addressId: string;
  addressName: string;
  city: string | null;
  email: string | null;
  phone: string | null;
  paymentTermDays: number | null;
  contactId: string | null;
  contactName: string | null;
}
type Draft = { id?: string; role: ProjectAddressRole; addressId: string; contactId: string | null; label: string | null; note: string | null };

export function ProjectRolesSection({ projectId, clientName }: { projectId: string; clientName: string | null }) {
  const key = ['projects', projectId, 'address-roles'];
  const roles = useQuery({ queryKey: key, queryFn: () => api<{ canEdit: boolean; roles: RoleRow[] }>(`/projects/${projectId}/address-roles`) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const del = useApiMutation((id: string) => ({ path: `/projects/${projectId}/address-roles/${id}`, method: 'DELETE' }), [key]);
  const data = roles.data;
  const recipient = data?.roles.find((r) => r.role === 'invoice_recipient');
  return (
    <Section
      title="Beteiligte"
      actions={
        data?.canEdit && (
          <Button size="sm" variant="outline" onClick={() => setDraft({ role: recipient ? 'site_manager' : 'invoice_recipient', addressId: '', contactId: null, label: null, note: null })}>
            <PlusIcon /> Beteiligten zuordnen
          </Button>
        )
      }
    >
      <p className="text-sm text-muted-foreground">
        {recipient
          ? `Rechnungen gehen an ${recipient.addressName} (Schuldner für offene Posten, Mahnung und Zahlungsziel${recipient.paymentTermDays !== null ? ` ${recipient.paymentTermDays} Tage` : ''}); Auftraggeber bleibt ${clientName ?? '—'}.`
          : `Ohne Rechnungsempfänger gehen Rechnungen an den Auftraggeber${clientName ? ` (${clientName})` : ''}.`}
      </p>
      <FormError error={roles.error ?? del.error} />
      {data && data.roles.length === 0 ? (
        <EmptyState>Keine weiteren Beteiligten.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Rolle</Th>
              <Th>Adresse</Th>
              <Th>Ansprechpartner</Th>
              <Th>Kontakt</Th>
              <Th>Bemerkung</Th>
              {data?.canEdit && <Th className="w-20" />}
            </tr>
          </thead>
          <tbody>
            {data?.roles.map((r) => (
              <Tr key={r.id}>
                <Td className="font-medium">{r.roleLabel}</Td>
                <Td>
                  {r.addressName}
                  {r.city && <span className="text-muted-foreground">, {r.city}</span>}
                </Td>
                <Td>{r.contactName ?? '—'}</Td>
                <Td className="text-xs">{[r.email, r.phone].filter(Boolean).join(' · ') || '—'}</Td>
                <Td className="text-xs">{r.role === 'other' ? r.note : [r.label, r.note].filter(Boolean).join(' · ')}</Td>
                {data.canEdit && (
                  <Td className="whitespace-nowrap text-right">
                    <Button variant="ghost" size="icon-sm" aria-label="Beteiligten bearbeiten" onClick={() => setDraft({ id: r.id, role: r.role, addressId: r.addressId, contactId: r.contactId, label: r.label, note: r.note })}>
                      <PencilIcon />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label="Beteiligten entfernen" onClick={() => del.mutate(r.id)}>
                      <Trash2Icon />
                    </Button>
                  </Td>
                )}
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {draft && <RoleDialog projectId={projectId} draft={draft} hasRecipient={!!recipient && recipient.id !== draft.id} onClose={() => setDraft(null)} />}
    </Section>
  );
}

function RoleDialog({ projectId, draft, hasRecipient, onClose }: { projectId: string; draft: Draft; hasRecipient: boolean; onClose: () => void }) {
  const [d, setD] = useState(draft);
  const addresses = useQuery(q.addresses);
  const address = useQuery({ ...q.address(d.addressId), enabled: !!d.addressId });
  const save = useApiMutation(
    () => {
      const body = { role: d.role, addressId: d.addressId, contactId: d.contactId, label: d.label ?? '', note: d.note ?? '' };
      return d.id ? { path: `/projects/${projectId}/address-roles/${d.id}`, method: 'PATCH' as const, body } : { path: `/projects/${projectId}/address-roles`, method: 'POST' as const, body };
    },
    [['projects', projectId, 'address-roles'], ['addresses']],
  );
  const options = (addresses.data ?? []).filter((a) => a.active || a.id === d.addressId);
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={d.id ? 'Beteiligten bearbeiten' : 'Beteiligten zuordnen'}
      description={d.role === 'invoice_recipient' ? 'Neue Rechnungen gehen an diese Adresse; sie ist Schuldner (offene Posten, Mahnung, Zahlungsziel). Bestehende Rechnungen bleiben unverändert.' : undefined}
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      pending={save.isPending}
      error={save.error}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Rolle">
          {(id) => (
            <Select id={id} value={d.role} onChange={(e) => setD({ ...d, role: e.target.value as ProjectAddressRole })}>
              {PROJECT_ADDRESS_ROLES.map((r) => (
                <option key={r} value={r} disabled={r === 'invoice_recipient' && hasRecipient}>
                  {PROJECT_ADDRESS_ROLE_LABELS[r]}
                  {r === 'invoice_recipient' && hasRecipient ? ' (bereits vergeben)' : ''}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={d.role === 'other' ? 'Bezeichnung der Rolle' : 'Zusatz'}>
          {(id) => <Input id={id} required={d.role === 'other'} maxLength={100} value={d.label ?? ''} placeholder={d.role === 'other' ? 'z. B. Prüfstatiker' : 'optional'} onChange={(e) => setD({ ...d, label: e.target.value })} />}
        </Field>
        <Field label="Adresse" className="sm:col-span-2">
          {(id) => (
            <Select id={id} required value={d.addressId} onChange={(e) => setD({ ...d, addressId: e.target.value, contactId: null })}>
              <option value="">— bitte wählen —</option>
              {options.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.city ? `, ${a.city}` : ''}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Ansprechpartner" className="sm:col-span-2">
          {(id) => (
            <Select id={id} disabled={!d.addressId} value={d.contactId ?? ''} onChange={(e) => setD({ ...d, contactId: e.target.value || null })}>
              <option value="">—</option>
              {address.data?.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {[c.firstName, c.lastName].filter(Boolean).join(' ')}
                  {c.function ? ` (${c.function})` : ''}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Bemerkung" className="sm:col-span-2">
          {(id) => <Input id={id} maxLength={1000} value={d.note ?? ''} onChange={(e) => setD({ ...d, note: e.target.value })} />}
        </Field>
      </div>
    </FormDialog>
  );
}
