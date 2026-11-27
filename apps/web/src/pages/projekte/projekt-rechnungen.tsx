/**
 * 7.1 Rechnungen im Projekt: Liste der Rechnungen dieses Projekts und neuer Entwurf direkt aus dem Projekt
 * (Vorschlag aus dem Leistungsstand je Phase, 5.5); durchlaufende Posten (7.1, Spec-Update 3b): erfassen, Status
 * neu → weiterberechnet → erstattet.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, Field, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { fmtDate, fmtEuro, parseEuro, today } from '@/lib/format';
import { q } from '@/lib/queries';
import { useMe } from '@/lib/session';
import type { ProjectDetail } from '@/lib/types';
import { InvoiceTable } from '@/pages/abrechnung/rechnungen';

export function ProjectInvoicesTab({ p }: { p: ProjectDetail }) {
  const me = useMe();
  const invoices = useQuery(q.invoices);
  const navigate = useNavigate();
  const rows = (invoices.data ?? []).filter((r) => r.projectId === p.id);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState('progress');
  const [addendumId, setAddendumId] = useState('');
  const addenda = p.addenda.filter((a) => a.status === 'commissioned');
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const canCreate = me.permissions.includes('invoice_out.create') && p.access.canEdit && p.commissioned && !p.isOverheadProject;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-sm text-muted-foreground">
          Der Vorschlag einer neuen Rechnung kommt aus dem Leistungsstand je Phase (Reiter „Status und Leistungsstand“); abgerechnet wird kumuliert abzüglich bisheriger Abschläge.
        </p>
        {canCreate && <Button size="sm" onClick={() => setOpen(true)}><PlusIcon /> Neue Rechnung</Button>}
      </div>
      <FormError error={invoices.error} />
      {rows.length === 0 ? <EmptyState>Für dieses Projekt gibt es noch keine Rechnungen.</EmptyState> : <InvoiceTable rows={rows} />}
      {!p.commissioned && <p className="text-xs text-muted-foreground">Rechnungen sind erst nach der Beauftragung möglich.</p>}
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title="Neue Rechnung"
        description={`${p.number} ${p.name}`}
        submitLabel="Entwurf anlegen"
        pending={pending}
        error={error}
        onSubmit={async () => {
          setPending(true);
          setError(null);
          try {
            const r = await api<{ id: string }>('/invoices', { method: 'POST', body: { projectId: p.id, kind, addendumId: addendumId || null } });
            setOpen(false);
            void navigate({ to: '/abrechnung/rechnungen/$invoiceId', params: { invoiceId: r.id } });
          } catch (e) {
            setError(e);
          } finally {
            setPending(false);
          }
        }}
      >
        {addenda.length > 0 && (
          <Field label="Rechnungsfolge (4.3)" hint="Hauptvertrag und jeder Nachtrag werden getrennt kumulativ abgerechnet.">
            {(id) => (
              <Select id={id} value={addendumId} onChange={(e) => setAddendumId(e.target.value)}>
                <option value="">Hauptvertrag</option>
                {addenda.map((a) => <option key={a.id} value={a.id}>Nachtrag {a.number} – {a.name}</option>)}
              </Select>
            )}
          </Field>
        )}
        <Field label="Art">
          {(id) => (
            <Select id={id} value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="progress">Abschlagsrechnung</option>
              <option value="partial">Teilrechnung</option>
              <option value="final">Schlussrechnung</option>
            </Select>
          )}
        </Field>
      </FormDialog>
      <PassThroughItems p={p} />
    </div>
  );
}

interface PassThrough {
  id: string;
  date: string;
  description: string;
  receiptNo: string | null;
  amountCents: number;
  addendumId: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  status: 'new' | 'invoiced' | 'refunded';
  statusLabel: string;
}

/** 7.1 durchlaufende Posten (z. B. Gebühren im Namen des Auftraggebers): ohne USt, weiterberechnet mit der nächsten Rechnung */
function PassThroughItems({ p }: { p: ProjectDetail }) {
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['pass-through', p.id], queryFn: () => api<{ canEdit: boolean; items: PassThrough[] }>(`/projects/${p.id}/pass-through-items`) });
  const [d, setD] = useState({ date: today(), description: '', receiptNo: '', amount: '', addendumId: '' });
  const [error, setError] = useState<unknown>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['pass-through', p.id] });
      return true;
    } catch (e) {
      setError(e);
      return false;
    }
  };
  const items = data.data?.items ?? [];
  const edit = data.data?.canEdit ?? false;
  if (!edit && items.length === 0) return null;
  return (
    <Section title="Durchlaufende Posten (7.1)">
      <FormError error={error ?? data.error} />
      {items.length > 0 && (
        <Table>
          <thead><tr><Th>Datum</Th><Th>Bezeichnung</Th><Th>Beleg</Th><Th num>Betrag</Th><Th>Status</Th><Th /></tr></thead>
          <tbody>
            {items.map((x) => (
              <Tr key={x.id}>
                <Td className="num">{fmtDate(x.date)}</Td>
                <Td>{x.description}{x.addendumId && <span className="ml-1 text-xs text-muted-foreground">({p.addenda.find((a) => a.id === x.addendumId)?.number})</span>}</Td>
                <Td className="num">{x.receiptNo ?? '—'}</Td>
                <Td num>{fmtEuro(x.amountCents)}</Td>
                <Td>
                  <Badge variant={x.status === 'refunded' ? 'muted' : x.status === 'invoiced' ? 'default' : 'outline'}>{x.statusLabel}</Badge>
                  {x.invoiceId && (
                    <Link to="/abrechnung/rechnungen/$invoiceId" params={{ invoiceId: x.invoiceId }} className="num ml-2 text-xs text-primary hover:underline">{x.invoiceNumber ?? 'Entwurf'}</Link>
                  )}
                </Td>
                <Td className="text-right">{edit && !x.invoiceId && <Button size="icon-sm" variant="ghost" aria-label="Posten löschen" onClick={() => void run(() => api(`/pass-through-items/${x.id}`, { method: 'DELETE' }))}><Trash2Icon /></Button>}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {edit && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const amountCents = parseEuro(d.amount);
              if (!amountCents || amountCents <= 0) throw new Error('Betrag ungültig');
              await api(`/projects/${p.id}/pass-through-items`, { method: 'POST', body: { date: d.date, description: d.description, receiptNo: d.receiptNo || null, amountCents, addendumId: d.addendumId || null } });
            }).then((ok) => ok && setD({ ...d, description: '', receiptNo: '', amount: '' }));
          }}
        >
          <Field label="Datum">{(id) => <Input id={id} type="date" required value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} />}</Field>
          <Field label="Bezeichnung" className="min-w-56 flex-1">{(id) => <Input id={id} required placeholder="z. B. Baugenehmigungsgebühr" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />}</Field>
          <Field label="Beleg-Nr.">{(id) => <Input id={id} className="w-28" value={d.receiptNo} onChange={(e) => setD({ ...d, receiptNo: e.target.value })} />}</Field>
          <Field label="Betrag €">{(id) => <Input id={id} className="num w-28" inputMode="decimal" required value={d.amount} onChange={(e) => setD({ ...d, amount: e.target.value })} />}</Field>
          {p.addenda.some((a) => a.status === 'commissioned') && (
            <Field label="Rechnungsfolge">
              {(id) => (
                <Select id={id} value={d.addendumId} onChange={(e) => setD({ ...d, addendumId: e.target.value })}>
                  <option value="">Hauptvertrag</option>
                  {p.addenda.filter((a) => a.status === 'commissioned').map((a) => <option key={a.id} value={a.id}>Nachtrag {a.number}</option>)}
                </Select>
              )}
            </Field>
          )}
          <Button size="sm" type="submit"><PlusIcon /> Posten erfassen</Button>
        </form>
      )}
      <p className="text-xs text-muted-foreground">Ohne Umsatzsteuer und ohne Erlös; die Rechnung weist sie nach der Rechnungssumme aus. „Erstattet“, sobald die Rechnung bezahlt ist.</p>
    </Section>
  );
}
