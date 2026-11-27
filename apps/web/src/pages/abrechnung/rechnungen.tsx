/**
 * 7.1 Rechnungen: Liste mit Freigaben (Zähler in der Seitenleiste), neue Abschlags-, Teil- oder Schlussrechnung als
 * Entwurf; Freigabe im Vier-Augen-Prinzip in der Detailansicht. Export für die Betriebsprüfung (7.5).
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { DownloadIcon, PlusIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { fmtDate, fmtEuro } from '@/lib/format';
import { q } from '@/lib/queries';
import { useMe } from '@/lib/session';
import { useModule } from '@/lib/modules';
import { INVOICE_KIND_LABELS, INVOICE_STATUS_LABELS, type InvoiceListRow, type InvoiceStatus } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';

type Filter = 'approval' | 'draft' | 'released' | 'all';
const COMMISSIONED = ['commissioned', 'in_progress', 'paused', 'warranty', 'completed'];

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  const cls = status === 'in_approval' ? 'border-amber-500/60 text-amber-700 dark:text-amber-400' : status === 'cancelled' ? 'line-through' : '';
  return <Badge variant={status === 'released' ? 'default' : status === 'draft' ? 'muted' : 'outline'} className={cls}>{INVOICE_STATUS_LABELS[status]}</Badge>;
}

export function InvoicesPage() {
  const me = useMe();
  const data = useQuery(q.invoices);
  const navigate = useNavigate();
  const rows = useMemo(() => data.data ?? [], [data.data]);
  const pending = rows.filter((r) => r.canApprove).length;
  const [chosen, setChosen] = useState<Filter | null>(null);
  // ohne eigene Wahl: offene Freigaben zuerst, sobald die Liste geladen ist
  const filter: Filter = chosen ?? (pending > 0 ? 'approval' : 'all');
  const setFilter = setChosen;
  const [open, setOpen] = useState(false);
  const shown = useMemo(
    () => rows.filter((r) => (filter === 'all' ? true : filter === 'approval' ? r.status === 'in_approval' : filter === 'draft' ? r.status === 'draft' : r.status === 'released' || r.status === 'cancelled')),
    [rows, filter],
  );
  const canCreate = me.permissions.includes('invoice_out.create');
  const gobdOn = useModule('gobd');
  return (
    <PageBody className="max-w-7xl">
      <HeaderActions>
        {gobdOn && (me.permissions.includes('payments.manage') || me.permissions.includes('settings.edit')) && (
          <Button size="sm" variant="outline" asChild>
            <Link to="/abrechnung/gobd"><DownloadIcon /> GoBD-Export</Link>
          </Button>
        )}
        {canCreate && <Button size="sm" onClick={() => setOpen(true)}><PlusIcon /> Neue Rechnung</Button>}
      </HeaderActions>
      <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Auswahl">
        {([['approval', `Zur Freigabe${pending ? ` (${pending})` : ''}`], ['draft', 'Entwürfe'], ['released', 'Freigegeben'], ['all', 'Alle']] as const).map(([k, label]) => (
          <Button key={k} size="sm" variant={filter === k ? 'secondary' : 'ghost'} className="h-7" aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</Button>
        ))}
      </div>
      <FormError error={data.error} />
      {shown.length === 0 ? (
        <EmptyState>Keine Rechnungen in dieser Auswahl.</EmptyState>
      ) : (
        <InvoiceTable rows={shown} />
      )}
      <p className="text-xs text-muted-foreground">
        Rechnungen entstehen als Entwurf beim Projektleiter; die Freigabe erteilt eine zweite berechtigte Person (Teamleiter, Verwaltung), ab der Betragsgrenze die Geschäftsführung.
        Erst mit der Freigabe vergibt das Programm die Rechnungsnummer, sperrt den Beleg (GoBD) und bucht den Erlös auf die Phasen. E-Rechnung (XRechnung/ZUGFeRD) folgt in Phase 8.
      </p>
      <NewInvoiceDialog open={open} onOpenChange={setOpen} onCreated={(id) => void navigate({ to: '/abrechnung/rechnungen/$invoiceId', params: { invoiceId: id } })} />
    </PageBody>
  );
}

export function InvoiceTable({ rows }: { rows: InvoiceListRow[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Nummer</Th>
          <Th>Datum</Th>
          <Th>Art</Th>
          <Th>Projekt</Th>
          <Th className="hidden 2xl:table-cell">Auftraggeber</Th>
          <Th num>Netto</Th>
          <Th num className="hidden xl:table-cell">Brutto</Th>
          <Th num>offen</Th>
          <Th>Status</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <Tr key={r.id}>
            <Td className="num whitespace-nowrap">
              <Link to="/abrechnung/rechnungen/$invoiceId" params={{ invoiceId: r.id }} className="font-medium hover:underline">{r.number ?? 'Entwurf'}</Link>
            </Td>
            <Td className="num">{fmtDate(r.invoiceDate)}</Td>
            <Td className="whitespace-nowrap">
              {INVOICE_KIND_LABELS[r.kind].replace('rechnung', '')}
              {r.contract && <span className="num ml-1.5 text-xs text-muted-foreground">{r.contract.replace(/^.*-(N\d+)$/, '$1')}</span>}
            </Td>
            <Td className="max-w-56 truncate" title={`${r.project} · ${r.client ?? ''}`}>{r.project}</Td>
            <Td className="hidden max-w-48 truncate 2xl:table-cell">{r.client ?? '—'}</Td>
            <Td num>{fmtEuro(r.netCents)}</Td>
            <Td num className="hidden xl:table-cell">{fmtEuro(r.grossCents)}</Td>
            <Td num className={cn(r.overdue && 'font-medium text-red-700 dark:text-red-400')}>
              {r.status === 'released' && r.kind !== 'cancellation' && r.kind !== 'partial_cancellation' ? fmtEuro(r.openCents) : ''}
              {r.dunningLevel > 0 && <span className="ml-1 text-xs">(M{r.dunningLevel})</span>}
            </Td>
            <Td className="whitespace-nowrap">
              <InvoiceStatusBadge status={r.status} />
              {r.status === 'released' && r.docStatusLabel && <span className="ml-1.5 text-xs text-muted-foreground">{r.docStatusLabel}</span>}
              {r.canApprove && <span className="ml-2 text-xs text-amber-700 dark:text-amber-400">wartet auf Sie</span>}
            </Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

function NewInvoiceDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  const projects = useQuery({ ...q.projects, enabled: open });
  const [d, setD] = useState({ projectId: '', kind: 'progress', addendumId: '', manual: false, externalNumber: '', invoiceDate: '' });
  const project = useQuery({ ...q.project(d.projectId), enabled: open && !!d.projectId });
  const addenda = (project.data?.addenda ?? []).filter((a) => a.status === 'commissioned');
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const list = (projects.data ?? []).filter((p) => COMMISSIONED.includes(p.status) && !p.isOverheadProject && p.canEdit);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Neue Rechnung"
      description="Entwurf mit Vorschlag: Leistungsstand je Phase = erbrachte Leistung; abgerechnet wird kumuliert abzüglich bisheriger Abschläge."
      submitLabel="Entwurf anlegen"
      pending={pending}
      error={error}
      onSubmit={async () => {
        setPending(true);
        setError(null);
        try {
          const r = await api<{ id: string }>('/invoices', {
            method: 'POST',
            body: { projectId: d.projectId, kind: d.kind, addendumId: d.addendumId || null, manual: d.manual ? { externalNumber: d.externalNumber, invoiceDate: d.invoiceDate } : null },
          });
          onOpenChange(false);
          onCreated(r.id);
        } catch (e) {
          setError(e);
        } finally {
          setPending(false);
        }
      }}
    >
      <Field label="Projekt">
        {(id) => (
          <Select id={id} required value={d.projectId} onChange={(e) => setD({ ...d, projectId: e.target.value, addendumId: '' })}>
            <option value="">bitte wählen</option>
            {list.map((p) => <option key={p.id} value={p.id}>{p.number} {p.name}</option>)}
          </Select>
        )}
      </Field>
      {addenda.length > 0 && (
        <Field label="Rechnungsfolge (4.3)" hint="Hauptvertrag und jeder Nachtrag werden getrennt kumulativ abgerechnet.">
          {(id) => (
            <Select id={id} value={d.addendumId} onChange={(e) => setD({ ...d, addendumId: e.target.value })}>
              <option value="">Hauptvertrag</option>
              {addenda.map((a) => <option key={a.id} value={a.id}>Nachtrag {a.number} – {a.name}</option>)}
            </Select>
          )}
        </Field>
      )}
      <Field label="Art">
        {(id) => (
          <Select id={id} value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value })}>
            <option value="progress">Abschlagsrechnung</option>
            <option value="partial">Teilrechnung</option>
            <option value="final">Schlussrechnung</option>
          </Select>
        )}
      </Field>
      <Checkbox label="Manuelle Rechnung: extern erstellte Rechnung nachtragen (7.1)" checked={d.manual} onChange={(e) => setD({ ...d, manual: e.target.checked })} />
      {d.manual && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Rechnungsnummer (extern)">{(id) => <Input id={id} required className="num" value={d.externalNumber} onChange={(e) => setD({ ...d, externalNumber: e.target.value })} />}</Field>
          <Field label="Rechnungsdatum">{(id) => <Input id={id} type="date" required value={d.invoiceDate} onChange={(e) => setD({ ...d, invoiceDate: e.target.value })} />}</Field>
          <p className="text-xs text-muted-foreground sm:col-span-2">Damit Abzug, Zahlungen und Controlling stimmen. Freigabe wie alle Rechnungen (Vier-Augen-Prinzip); Nummer und Datum übernimmt die Freigabe von hier.</p>
        </div>
      )}
    </FormDialog>
  );
}
