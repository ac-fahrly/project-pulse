/**
 * 5.4 Nachunternehmer im Projekt: Aufträge mit Positionen je Phase (Wert fließt automatisch in die Budgetierung 5.2),
 * Angebots-/Vertragsstatus mit Datum, Abrechnungsstand und Restbetrag je Position (5.4.3), Eingangsrechnungen,
 * Vergleichsangebote als Dokument am Auftrag.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { Documents } from '@/components/documents';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, Field, FormError, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { centsToInput, fmtDate, fmtEuro, parseEuro, today } from '@/lib/format';
import { SUBCONTRACT_KEYS, SUBCONTRACT_STATUS_ACTIONS, sq, type ProjectSubcontracts, type SubcontractOrder } from '@/lib/subcontracts';
import type { ProjectDetail } from '@/lib/types';
import { cn } from '@/lib/utils';
import { NewIncomingDialog } from '@/pages/abrechnung/eingangsrechnungen';

export function SubcontractStatusBadge({ status, label }: { status: SubcontractOrder['status']; label: string }) {
  return <Badge variant={status === 'ordered' ? 'default' : status === 'cancelled' ? 'outline' : 'muted'} className={cn(status === 'cancelled' && 'line-through')}>{label}</Badge>;
}

export function SubcontractTab({ p }: { p: ProjectDetail }) {
  const data = useQuery(sq.project(p.id));
  const [newOpen, setNewOpen] = useState(false);
  const d = data.data;
  if (!d) return <FormError error={data.error} />;
  const total = d.orders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.totals.orderedCents, 0);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-sm text-muted-foreground">
          Auftragspositionen je Phase fließen automatisch in die Budgetierung (Nachunternehmer-Wert der Phase, dort dann gesperrt); stornierte Aufträge zählen nicht.
          Nach Änderungen die Planstunden im Reiter „Honorar und Budget“ neu berechnen. Summe aktiver Aufträge: <span className="num font-medium text-foreground">{fmtEuro(total)}</span>
        </p>
        {d.canEdit && <Button size="sm" onClick={() => setNewOpen(true)}><PlusIcon /> Neuer Auftrag</Button>}
      </div>
      {d.orders.length === 0 && <EmptyState>Noch keine Nachunternehmer beauftragt.</EmptyState>}
      {d.orders.map((o) => (
        <OrderCard key={`${o.id}-${o.positions.map((x) => `${x.id}${x.amountCents}${x.phaseId}${x.description}`).join()}`} o={o} d={d} />
      ))}
      {newOpen && <NewOrderDialog projectId={p.id} d={d} onClose={() => setNewOpen(false)} />}
    </div>
  );
}

function useRun() {
  const qc = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setPending(true);
    setError(null);
    try {
      await fn();
      await Promise.all(SUBCONTRACT_KEYS.map((k) => qc.invalidateQueries({ queryKey: k })));
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setPending(false);
    }
  };
  return { run, error, pending, setError };
}

function NewOrderDialog({ projectId, d, onClose }: { projectId: string; d: ProjectSubcontracts; onClose: () => void }) {
  const { run, error, pending } = useRun();
  const [f, setF] = useState({ addressId: '', contactId: '', title: '', number: '', status: 'offer', date: today(), vatRatePct: '19' });
  const nu = d.subcontractors.find((a) => a.id === f.addressId);
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Neuer Nachunternehmer-Auftrag"
      description="Ausschreibungen laufen in der Vergabesoftware; hier wird der Auftrag mit Positionen festgehalten (5.4.1/5.4.2)."
      submitLabel="Anlegen"
      pending={pending}
      error={error}
      onSubmit={() =>
        void run(() =>
          api(`/projects/${projectId}/subcontracts`, {
            method: 'POST',
            body: { addressId: f.addressId, contactId: f.contactId || null, title: f.title, number: f.number || null, status: f.status, date: f.date, vatRatePct: f.vatRatePct },
          }),
        ).then((ok) => ok && onClose())
      }
    >
      <Field label="Nachunternehmer" hint="Adressen mit Rolle „Nachunternehmer“ und mindestens einem Ansprechpartner (Stammdaten → Adressen)">
        {(id) => (
          <Select id={id} required value={f.addressId} onChange={(e) => setF({ ...f, addressId: e.target.value, contactId: d.subcontractors.find((a) => a.id === e.target.value)?.contacts.find((c) => c.isPrimary)?.id ?? '' })}>
            <option value="">bitte wählen</option>
            {d.subcontractors.map((a) => <option key={a.id} value={a.id} disabled={a.contacts.length === 0}>{a.name}{a.contacts.length === 0 ? ' (ohne Ansprechpartner)' : ''}</option>)}
          </Select>
        )}
      </Field>
      <Field label="Ansprechpartner">
        {(id) => (
          <Select id={id} value={f.contactId} disabled={!nu} onChange={(e) => setF({ ...f, contactId: e.target.value })}>
            <option value="">—</option>
            {nu?.contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        )}
      </Field>
      <Field label="Leistung">{(id) => <Input id={id} required value={f.title} placeholder="z. B. Tragwerksplanung LP 5" onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Auftragsnummer">{(id) => <Input id={id} value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} />}</Field>
        <Field label="USt %">{(id) => <Input id={id} className="num" value={f.vatRatePct} onChange={(e) => setF({ ...f, vatRatePct: e.target.value })} />}</Field>
        <Field label="Status">
          {(id) => (
            <Select id={id} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
              <option value="offer">Angebot liegt vor</option>
              <option value="ordered">beauftragt</option>
            </Select>
          )}
        </Field>
        <Field label="am">{(id) => <Input id={id} type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />}</Field>
      </div>
    </FormDialog>
  );
}

interface EditPosition {
  id?: string;
  phaseId: string;
  description: string;
  amount: string;
}

function OrderCard({ o, d }: { o: SubcontractOrder; d: ProjectSubcontracts }) {
  const { run, error, pending } = useRun();
  const edit = d.canEdit;
  const initial: EditPosition[] = o.positions.map((x) => ({ id: x.id, phaseId: x.phaseId, description: x.description, amount: centsToInput(x.amountCents) }));
  const [rows, setRows] = useState<EditPosition[]>(initial);
  const [statusTo, setStatusTo] = useState<{ to: string; label: string; date: string } | null>(null);
  const [incomingOpen, setIncomingOpen] = useState(false);
  const dirty = JSON.stringify(rows) !== JSON.stringify(initial);
  const settled = (id?: string) => o.positions.find((x) => x.id === id);
  const save = () =>
    run(() => {
      const positions = rows.map((r) => {
        const cents = parseEuro(r.amount || '0');
        if (cents === null || cents < 0) throw new Error('Beträge in Euro eingeben.');
        if (!r.phaseId || !r.description.trim()) throw new Error('Jede Position braucht Phase und Beschreibung.');
        return { ...(r.id ? { id: r.id } : {}), phaseId: r.phaseId, description: r.description, amountCents: cents };
      });
      return api(`/subcontracts/${o.id}/positions`, { method: 'PUT', body: { positions } });
    });
  const sum = rows.reduce((s, r) => s + (parseEuro(r.amount || '0') ?? 0), 0);
  const canInvoice = o.status === 'ordered' || o.status === 'completed';
  return (
    <section className="space-y-4 rounded-lg border bg-card p-4">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">
            {o.title}
            {o.number && <span className="num ml-2 text-sm font-normal text-muted-foreground">{o.number}</span>}
          </h3>
          <p className="text-sm text-muted-foreground">{[o.addressName, o.contactName].filter(Boolean).join(' · ')} · USt {Number(o.vatRatePct).toLocaleString('de-DE')} %</p>
          <p className="text-xs text-muted-foreground">{o.history.map((h) => `${h.label} ${fmtDate(h.date)}`).join(' → ')}</p>
        </div>
        <SubcontractStatusBadge status={o.status} label={o.statusLabel} />
        {edit && (
          <div className="flex flex-wrap gap-1">
            {SUBCONTRACT_STATUS_ACTIONS[o.status]
              .filter((a) => !(a.to === 'cancelled' && o.invoices.length))
              .map((a) => (
                <Button key={a.to} size="sm" variant="outline" onClick={() => setStatusTo({ to: a.to, label: a.label, date: today() })}>{a.label}</Button>
              ))}
            {o.invoices.length === 0 && (
              <Button size="icon-sm" variant="ghost" aria-label="Auftrag löschen" onClick={() => void run(() => api(`/subcontracts/${o.id}`, { method: 'DELETE' }))}><Trash2Icon /></Button>
            )}
          </div>
        )}
      </header>

      <Table>
        <thead>
          <tr>
            <Th className="w-44">Phase</Th>
            <Th className="min-w-48">Position</Th>
            <Th num className="w-32">Auftrag netto</Th>
            <Th num>freigegeben</Th>
            <Th num className="hidden xl:table-cell">in Prüfung</Th>
            <Th num>Rest</Th>
            {edit && <Th className="w-10" />}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const s = settled(r.id);
            return (
              <Tr key={r.id ?? `new-${i}`}>
                <Td>
                  {edit ? (
                    <Select aria-label="Phase" className="h-8" value={r.phaseId} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, phaseId: e.target.value } : x)))}>
                      <option value="">bitte wählen</option>
                      {d.phases.map((ph) => <option key={ph.id} value={ph.id}>{[ph.code, ph.name].filter(Boolean).join(' ')}</option>)}
                    </Select>
                  ) : (
                    <span>{s?.phaseCode && <span className="num mr-1.5 text-muted-foreground">{s.phaseCode}</span>}{s?.phaseName}</span>
                  )}
                </Td>
                <Td>{edit ? <Input aria-label="Beschreibung" className="h-8" value={r.description} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} /> : r.description}</Td>
                <Td num>{edit ? <Input aria-label="Betrag" className="num h-8 text-right" inputMode="decimal" value={r.amount} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} /> : fmtEuro(s?.amountCents ?? 0)}</Td>
                <Td num>{s ? fmtEuro(s.approvedCents) : '—'}</Td>
                <Td num className="hidden xl:table-cell">{s && s.pendingCents ? fmtEuro(s.pendingCents) : '—'}</Td>
                <Td num className={cn(s?.overrun && 'font-medium text-red-700 dark:text-red-400')}>{s ? fmtEuro(s.restCents) : '—'}</Td>
                {edit && (
                  <Td>
                    <Button size="icon-sm" variant="ghost" aria-label="Position entfernen" disabled={!!s && (s.approvedCents !== 0 || s.pendingCents !== 0)} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2Icon /></Button>
                  </Td>
                )}
              </Tr>
            );
          })}
          {rows.length === 0 && (
            <Tr><Td colSpan={edit ? 7 : 6} className="text-muted-foreground">Noch keine Positionen.</Td></Tr>
          )}
        </tbody>
        <tfoot>
          <tr className="bg-muted/40 font-semibold">
            <Td colSpan={2}>Summe</Td>
            <Td num>{fmtEuro(sum)}</Td>
            <Td num>{fmtEuro(o.totals.approvedCents)}</Td>
            <Td num className="hidden xl:table-cell">{fmtEuro(o.totals.pendingCents)}</Td>
            <Td num className={cn(o.totals.restCents < 0 && 'text-red-700 dark:text-red-400')}>{fmtEuro(o.totals.restCents)}</Td>
            {edit && <Td />}
          </tr>
        </tfoot>
      </Table>
      {edit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => setRows([...rows, { phaseId: '', description: '', amount: '' }])}><PlusIcon /> Position</Button>
          <Button size="sm" disabled={!dirty || pending} onClick={() => void save()}>Positionen speichern</Button>
          {dirty && <span className="text-xs text-amber-700 dark:text-amber-400">nicht gespeichert</span>}
        </div>
      )}
      <FormError error={error} />

      <div className="grid gap-6 xl:grid-cols-[1fr_22rem]">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-medium">Eingangsrechnungen (5.4.3)</h4>
            {edit && canInvoice && <Button size="sm" variant="outline" onClick={() => setIncomingOpen(true)}><PlusIcon /> Eingangsrechnung erfassen</Button>}
          </div>
          {o.invoices.length === 0 ? (
            <p className="text-sm text-muted-foreground">{canInvoice ? 'Noch keine Rechnungen.' : 'Rechnungen gibt es erst nach der Beauftragung.'}</p>
          ) : (
            <Table>
              <thead><tr><Th>Beleg</Th><Th>Datum</Th><Th className="hidden md:table-cell">Art</Th><Th num>Netto</Th><Th>Status</Th></tr></thead>
              <tbody>
                {o.invoices.map((i) => (
                  <Tr key={i.id}>
                    <Td className="num whitespace-nowrap"><Link to="/abrechnung/eingangsrechnungen/$incomingId" params={{ incomingId: i.id }} className="font-medium hover:underline">{i.documentNo}</Link></Td>
                    <Td className="num">{fmtDate(i.invoiceDate)}</Td>
                    <Td className="hidden md:table-cell">{i.kindLabel}</Td>
                    <Td num>{fmtEuro(i.netCents)}</Td>
                    <Td className="whitespace-nowrap text-sm">{i.statusLabel}{i.paidOn && <span className="ml-1 text-xs text-muted-foreground">· bezahlt {fmtDate(i.paidOn)}</span>}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
        <div className="space-y-2">
          <h4 className="text-sm font-medium">Vergleichsangebote und Vertrag</h4>
          <Documents ownerType="subcontract_order" ownerId={o.id} docs={o.documents} canEdit={edit} invalidate={[['subcontracts']]} empty="Keine Dokumente am Auftrag." />
        </div>
      </div>

      {statusTo && (
        <FormDialog
          open
          onOpenChange={(v) => !v && setStatusTo(null)}
          title={`${statusTo.label}: ${o.title}`}
          description={statusTo.to === 'cancelled' ? 'Stornierte Aufträge zählen nicht mehr in der Budgetierung.' : 'Das Datum wird in der Statushistorie festgehalten.'}
          submitLabel={statusTo.label}
          pending={pending}
          error={error}
          onSubmit={() => void run(() => api(`/subcontracts/${o.id}/status`, { method: 'POST', body: { status: statusTo.to, date: statusTo.date } })).then((ok) => ok && setStatusTo(null))}
        >
          <Field label="am">{(id) => <Input id={id} type="date" value={statusTo.date} onChange={(e) => setStatusTo({ ...statusTo, date: e.target.value })} />}</Field>
        </FormDialog>
      )}
      {incomingOpen && <NewIncomingDialog order={o} onClose={() => setIncomingOpen(false)} />}
    </section>
  );
}

