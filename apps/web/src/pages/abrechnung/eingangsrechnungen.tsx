/**
 * 5.4.3 Eingangsrechnungen der Nachunternehmer: Liste mit Freigaben (Zähler in der Seitenleiste), Erfassung gegen die
 * Auftragspositionen (manuell, Original als PDF), Freigabe PL – ab der Betragsgrenze zusätzlich GF –, „bezahlt“ durch die
 * Verwaltung. Status eingegangen → geprüft → zur Zahlung freigegeben.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ArrowLeftIcon, PlusIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Documents, uploadDocument } from '@/components/documents';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, Field, FormError, Select, Table, Td, Textarea, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { centsToInput, fmtDate, fmtEuro, parseEuro, today } from '@/lib/format';
import { useMe } from '@/lib/session';
import { SUBCONTRACT_KEYS, sq, type IncomingDetail, type IncomingListRow, type IncomingStatus, type SubcontractOrder } from '@/lib/subcontracts';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';

type Filter = 'approval' | 'open' | 'unpaid' | 'all';

export function IncomingStatusBadge({ status, label }: { status: IncomingStatus; label: string }) {
  return <Badge variant={status === 'approved' ? 'default' : status === 'checked' ? 'outline' : 'muted'} className={cn(status === 'checked' && 'border-amber-500/60 text-amber-700 dark:text-amber-400')}>{label}</Badge>;
}

export function IncomingInvoicesPage() {
  const me = useMe();
  const data = useQuery(sq.incoming);
  const rows = useMemo(() => data.data?.rows ?? [], [data.data]);
  const mine = rows.filter((r) => r.canAdvance).length;
  const [chosen, setChosen] = useState<Filter | null>(null);
  const filter: Filter = chosen ?? (mine > 0 ? 'approval' : 'open');
  const [open, setOpen] = useState(false);
  const shown = rows.filter((r) => (filter === 'all' ? true : filter === 'approval' ? r.canAdvance : filter === 'open' ? r.status !== 'approved' : r.status === 'approved' && !r.paidOn));
  return (
    <PageBody className="max-w-7xl">
      <HeaderActions>{me.permissions.includes('subcontract.manage') && <Button size="sm" onClick={() => setOpen(true)}><PlusIcon /> Eingangsrechnung erfassen</Button>}</HeaderActions>
      <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Auswahl">
        {(
          [
            ['approval', `Zur Freigabe${mine ? ` (${mine})` : ''}`],
            ['open', 'In Prüfung'],
            ['unpaid', 'Zur Zahlung offen'],
            ['all', 'Alle'],
          ] as const
        ).map(([k, label]) => (
          <Button key={k} size="sm" variant={filter === k ? 'secondary' : 'ghost'} className="h-7" aria-pressed={filter === k} onClick={() => setChosen(k)}>{label}</Button>
        ))}
      </div>
      <FormError error={data.error} />
      {shown.length === 0 ? <EmptyState>Keine Eingangsrechnungen in dieser Auswahl.</EmptyState> : <IncomingTable rows={shown} />}
      <p className="text-xs text-muted-foreground">
        Der Projektleiter prüft sachlich gegen die Auftragspositionen und gibt zur Zahlung frei; über {fmtEuro(data.data?.limitCents ?? 5_000_000)} netto gibt zusätzlich die Geschäftsführung frei, nie wer die Rechnung erfasst hat.
        Mit der Freigabe bucht das Programm die Kosten (Fremdleister 2998) auf die Phasen, archiviert das Original (GoBD) und plant die Auszahlung zur Fälligkeit im Liquiditätsplan ein.
        XRechnung/ZUGFeRD-Empfang folgt mit dem Punkt E-Rechnung.
      </p>
      {open && <NewIncomingDialog onClose={() => setOpen(false)} />}
    </PageBody>
  );
}

function IncomingTable({ rows }: { rows: IncomingListRow[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>Beleg</Th>
          <Th>Nachunternehmer</Th>
          <Th>Projekt</Th>
          <Th className="hidden 2xl:table-cell">Auftrag</Th>
          <Th className="hidden lg:table-cell">Datum</Th>
          <Th>fällig</Th>
          <Th num>Netto</Th>
          <Th num className="hidden 2xl:table-cell">Brutto</Th>
          <Th>Status</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <Tr key={r.id}>
            <Td className="num whitespace-nowrap"><Link to="/abrechnung/eingangsrechnungen/$incomingId" params={{ incomingId: r.id }} className="font-medium hover:underline">{r.documentNo}</Link></Td>
            <Td className="max-w-40 truncate" title={r.subcontractor}>{r.subcontractor}</Td>
            <Td className="max-w-48 truncate" title={`${r.project.number} ${r.project.name} · ${r.order.title}`}><span className="num mr-1 text-muted-foreground">{r.project.number}</span>{r.project.name}</Td>
            <Td className="hidden max-w-48 truncate 2xl:table-cell">{r.order.title}</Td>
            <Td className="num hidden lg:table-cell">{fmtDate(r.invoiceDate)}</Td>
            <Td className={cn('num', r.overdue && 'font-medium text-red-700 dark:text-red-400')}>{fmtDate(r.dueDate)}</Td>
            <Td num>{fmtEuro(r.netCents)}</Td>
            <Td num className="hidden 2xl:table-cell">{fmtEuro(r.grossCents)}</Td>
            <Td className="whitespace-nowrap">
              <IncomingStatusBadge status={r.status} label={r.statusLabel} />
              {r.paidOn && <span className="ml-2 text-xs text-muted-foreground">bezahlt {fmtDate(r.paidOn)}</span>}
              {r.canAdvance && <span className="ml-2 text-xs text-amber-700 dark:text-amber-400">wartet auf Sie</span>}
            </Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

/** Erfassung gegen die Positionen eines beauftragten Auftrags; ohne vorgegebenen Auftrag Auswahl über die Auftragsübersicht. */
export function NewIncomingDialog({ order, onClose }: { order?: SubcontractOrder; onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const overview = useQuery({ ...sq.overview, enabled: !order });
  const choices = (overview.data ?? []).filter((o) => o.status === 'ordered' || o.status === 'completed');
  const [orderId, setOrderId] = useState(order?.id ?? '');
  const o: SubcontractOrder | undefined = order ?? choices.find((x) => x.id === orderId);
  const [f, setF] = useState({ documentNo: '', kind: 'progress', invoiceDate: today(), receivedOn: today(), dueDate: '', vatRatePct: '' });
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const net = Object.values(amounts).reduce((s, v) => s + (parseEuro(v || '0') ?? 0), 0);
  return (
    <FormDialog
      open
      wide
      onOpenChange={(v) => !v && onClose()}
      title="Eingangsrechnung erfassen"
      description="Beträge netto je Auftragsposition; das Original als PDF anhängen. Dieselbe Belegnummer eines Nachunternehmers wird nicht doppelt erfasst."
      submitLabel="Erfassen"
      pending={pending}
      error={error}
      onSubmit={async () => {
        setPending(true);
        setError(null);
        try {
          if (!o) throw new Error('Bitte einen Auftrag wählen.');
          const lines = o.positions.map((p) => ({ positionId: p.id, netCents: parseEuro(amounts[p.id] || '0') })).filter((l) => l.netCents !== 0);
          if (lines.some((l) => l.netCents === null)) throw new Error('Beträge in Euro eingeben.');
          const r = await api<{ id: string }>('/incoming-invoices', {
            method: 'POST',
            body: { orderId: o.id, documentNo: f.documentNo, kind: f.kind, invoiceDate: f.invoiceDate, receivedOn: f.receivedOn, dueDate: f.dueDate || null, ...(f.vatRatePct ? { vatRatePct: f.vatRatePct } : {}), lines },
          });
          if (file) await uploadDocument('incoming_invoice', r.id, file);
          await Promise.all(SUBCONTRACT_KEYS.map((k) => qc.invalidateQueries({ queryKey: k })));
          onClose();
          void navigate({ to: '/abrechnung/eingangsrechnungen/$incomingId', params: { incomingId: r.id } });
        } catch (e) {
          setError(e);
        } finally {
          setPending(false);
        }
      }}
    >
      {!order && (
        <Field label="Auftrag (beauftragt)">
          {(id) => (
            <Select id={id} required value={orderId} onChange={(e) => { setOrderId(e.target.value); setAmounts({}); }}>
              <option value="">bitte wählen</option>
              {choices.map((c) => <option key={c.id} value={c.id}>{c.project.number} · {c.addressName} · {c.title}</option>)}
            </Select>
          )}
        </Field>
      )}
      {o && <p className="text-sm text-muted-foreground">{o.addressName} · {o.title}{o.number ? ` (${o.number})` : ''}</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Belegnummer des Nachunternehmers">{(id) => <Input id={id} required value={f.documentNo} onChange={(e) => setF({ ...f, documentNo: e.target.value })} />}</Field>
        <Field label="Art">
          {(id) => (
            <Select id={id} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              <option value="progress">Abschlagsrechnung</option>
              <option value="final">Schlussrechnung</option>
            </Select>
          )}
        </Field>
        <Field label="USt %" hint={o ? `aus dem Auftrag: ${Number(o.vatRatePct).toLocaleString('de-DE')} %` : undefined}>{(id) => <Input id={id} className="num" value={f.vatRatePct} placeholder={o ? Number(o.vatRatePct).toLocaleString('de-DE') : ''} onChange={(e) => setF({ ...f, vatRatePct: e.target.value })} />}</Field>
        <Field label="Rechnungsdatum">{(id) => <Input id={id} type="date" required value={f.invoiceDate} onChange={(e) => setF({ ...f, invoiceDate: e.target.value })} />}</Field>
        <Field label="eingegangen am">{(id) => <Input id={id} type="date" required value={f.receivedOn} onChange={(e) => setF({ ...f, receivedOn: e.target.value })} />}</Field>
        <Field label="fällig am">{(id) => <Input id={id} type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />}</Field>
      </div>
      {o && (
        <Table>
          <thead><tr><Th>Position</Th><Th num>Rest vor dieser Rechnung</Th><Th num className="w-40">diese Rechnung netto</Th></tr></thead>
          <tbody>
            {o.positions.map((p) => (
              <Tr key={p.id}>
                <Td><span className="num mr-1.5 text-muted-foreground">{p.phaseCode}</span>{p.description}</Td>
                <Td num>{fmtEuro(p.restCents)}</Td>
                <Td num><Input aria-label={`Betrag ${p.description}`} className="num h-8 text-right" inputMode="decimal" value={amounts[p.id] ?? ''} onChange={(e) => setAmounts({ ...amounts, [p.id]: e.target.value })} /></Td>
              </Tr>
            ))}
          </tbody>
          <tfoot><tr className="font-semibold"><Td colSpan={2}>Summe netto</Td><Td num>{fmtEuro(net)}</Td></tr></tfoot>
        </Table>
      )}
      <Field label="Original (PDF oder Bild, bis 10 MB)">
        {(id) => <Input id={id} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />}
      </Field>
    </FormDialog>
  );
}

export function IncomingDetailPage() {
  const { incomingId } = useParams({ strict: false }) as { incomingId: string };
  const data = useQuery(sq.incomingDetail(incomingId));
  const d = data.data;
  return (
    <PageBody className="max-w-6xl">
      <Link to="/abrechnung/eingangsrechnungen" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeftIcon className="size-4" /> Eingangsrechnungen
      </Link>
      <FormError error={data.error} />
      {d && <IncomingDetailBody key={`${d.id}-${d.status}-${d.netCents}-${d.lines.length}`} d={d} />}
    </PageBody>
  );
}

function IncomingDetailBody({ d }: { d: IncomingDetail }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const [f, setF] = useState({ documentNo: d.documentNo, kind: d.kind, invoiceDate: d.invoiceDate, receivedOn: d.receivedOn, dueDate: d.dueDate ?? '', vatRatePct: Number(d.vatRatePct).toLocaleString('de-DE'), note: d.note ?? '' });
  const [amounts, setAmounts] = useState<Record<string, string>>(() => Object.fromEntries(d.lines.map((l) => [l.positionId, centsToInput(l.netCents)])));
  const [returnOpen, setReturnOpen] = useState(false);
  const [comment, setComment] = useState('');
  const [paidOn, setPaidOn] = useState(today());
  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    setPending(true);
    setError(null);
    try {
      await fn();
      await Promise.all(SUBCONTRACT_KEYS.map((k) => qc.invalidateQueries({ queryKey: k })));
      after?.();
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  };
  const own = new Map(d.lines.map((l) => [l.positionId, l.netCents]));
  const edit = d.canEdit;
  const net = edit ? d.order.positions.reduce((s, p) => s + (parseEuro(amounts[p.id] || '0') ?? 0), 0) : d.netCents;
  const save = () =>
    run(() => {
      const lines = d.order.positions.map((p) => ({ positionId: p.id, netCents: parseEuro(amounts[p.id] || '0') })).filter((l) => l.netCents !== 0);
      if (lines.some((l) => l.netCents === null)) throw new Error('Beträge in Euro eingeben.');
      return api(`/incoming-invoices/${d.id}`, {
        method: 'PATCH',
        body: { documentNo: f.documentNo, kind: f.kind, invoiceDate: f.invoiceDate, receivedOn: f.receivedOn, dueDate: f.dueDate || null, vatRatePct: f.vatRatePct, note: f.note || null, lines },
      });
    });
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold tracking-tight">
            {d.kindLabel} <span className="num">{d.documentNo}</span>
          </h2>
          <p className="text-sm text-muted-foreground">
            {d.order.addressName} ·{' '}
            <Link to="/projekte/$projectId" params={{ projectId: d.project.id }} search={{ tab: 'nachunternehmer' }} className="hover:underline">
              {d.project.number} {d.project.name}
            </Link>{' '}
            · {d.order.title}
          </p>
        </div>
        <IncomingStatusBadge status={d.status} label={d.statusLabel} />
      </div>

      {d.returnComment && d.status === 'received' && (
        <p role="status" className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">Zurückgegeben: {d.returnComment}</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {d.step && d.canAdvance && <Button disabled={pending} onClick={() => void run(() => api(`/incoming-invoices/${d.id}/approve`, { method: 'POST' }))}>{d.step.label}</Button>}
        {d.step && !d.canAdvance && d.blockedReason && <span className="text-sm text-muted-foreground">{d.blockedReason}</span>}
        {d.step && !d.canAdvance && !d.blockedReason && (
          <span className="text-sm text-muted-foreground">
            {d.status === 'checked' ? `Sachlich geprüft; über ${fmtEuro(d.limitCents)} gibt die Geschäftsführung frei.` : 'Wartet auf die Freigabe durch den Projektleiter.'}
          </span>
        )}
        {d.canReturn && <Button variant="outline" disabled={pending} onClick={() => setReturnOpen(true)}>Zurückgeben</Button>}
        {edit && <Button variant="ghost" disabled={pending} onClick={() => void run(() => api(`/incoming-invoices/${d.id}`, { method: 'DELETE' }), () => void navigate({ to: '/abrechnung/eingangsrechnungen' }))}>Löschen</Button>}
        {d.status === 'approved' && (
          <div className="ml-auto flex items-center gap-2 text-sm">
            {d.paidOn ? (
              <>
                bezahlt am <span className="num font-medium">{fmtDate(d.paidOn)}</span>
                {d.canPay && <Button size="sm" variant="ghost" onClick={() => void run(() => api(`/incoming-invoices/${d.id}/paid`, { method: 'POST', body: { paidOn: null } }))}>zurücknehmen</Button>}
              </>
            ) : d.canPay ? (
              <>
                <Input type="date" aria-label="bezahlt am" className="h-8 w-40" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
                <Button size="sm" variant="outline" onClick={() => void run(() => api(`/incoming-invoices/${d.id}/paid`, { method: 'POST', body: { paidOn } }))}>als bezahlt markieren</Button>
              </>
            ) : (
              <span className="text-muted-foreground">noch nicht bezahlt{d.dueDate ? `, fällig ${fmtDate(d.dueDate)}` : ''}</span>
            )}
          </div>
        )}
      </div>
      <FormError error={error} />

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Belegnummer">{(id) => <Input id={id} disabled={!edit} value={f.documentNo} onChange={(e) => setF({ ...f, documentNo: e.target.value })} />}</Field>
            <Field label="Art">
              {(id) => (
                <Select id={id} disabled={!edit} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as 'progress' | 'final' })}>
                  <option value="progress">Abschlagsrechnung</option>
                  <option value="final">Schlussrechnung</option>
                </Select>
              )}
            </Field>
            <Field label="USt %">{(id) => <Input id={id} className="num" disabled={!edit} value={f.vatRatePct} onChange={(e) => setF({ ...f, vatRatePct: e.target.value })} />}</Field>
            <Field label="Rechnungsdatum">{(id) => <Input id={id} type="date" disabled={!edit} value={f.invoiceDate} onChange={(e) => setF({ ...f, invoiceDate: e.target.value })} />}</Field>
            <Field label="eingegangen am">{(id) => <Input id={id} type="date" disabled={!edit} value={f.receivedOn} onChange={(e) => setF({ ...f, receivedOn: e.target.value })} />}</Field>
            <Field label="fällig am">{(id) => <Input id={id} type="date" disabled={!edit} value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />}</Field>
          </div>
          <Table>
            <thead>
              <tr>
                <Th>Auftragsposition</Th>
                <Th num>Auftrag</Th>
                <Th num className="hidden md:table-cell">bisher freigegeben</Th>
                <Th num className="w-40">diese Rechnung</Th>
                <Th num>Rest danach</Th>
              </tr>
            </thead>
            <tbody>
              {d.order.positions.map((p) => {
                const mineCents = edit ? (parseEuro(amounts[p.id] || '0') ?? 0) : (own.get(p.id) ?? 0);
                const thisApproved = d.status === 'approved' ? (own.get(p.id) ?? 0) : 0;
                const otherPending = p.pendingCents - (d.status === 'approved' ? 0 : (own.get(p.id) ?? 0));
                const rest = p.orderedCents - (p.approvedCents - thisApproved) - otherPending - mineCents;
                return (
                  <Tr key={p.id}>
                    <Td><span className="num mr-1.5 text-muted-foreground">{p.phaseCode}</span>{p.description}</Td>
                    <Td num>{fmtEuro(p.orderedCents)}</Td>
                    <Td num className="hidden md:table-cell">{fmtEuro(p.approvedCents - thisApproved)}</Td>
                    <Td num>
                      {edit ? (
                        <Input aria-label={`Betrag ${p.description}`} className="num h-8 text-right" inputMode="decimal" value={amounts[p.id] ?? ''} onChange={(e) => setAmounts({ ...amounts, [p.id]: e.target.value })} />
                      ) : (
                        fmtEuro(mineCents)
                      )}
                    </Td>
                    <Td num className={cn(rest < 0 && 'font-medium text-red-700 dark:text-red-400')}>{fmtEuro(rest)}</Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
          <div className="ml-auto w-full max-w-sm space-y-1 text-sm">
            <p className="flex justify-between"><span>Summe netto</span><span className="num">{fmtEuro(net)}</span></p>
            {!edit && (
              <>
                <p className="flex justify-between"><span>USt {Number(d.vatRatePct).toLocaleString('de-DE')} %</span><span className="num">{fmtEuro(d.vatCents)}</span></p>
                <p className="flex justify-between font-semibold"><span>Rechnungsbetrag brutto</span><span className="num">{fmtEuro(d.grossCents)}</span></p>
              </>
            )}
            {edit && <p className="text-xs text-muted-foreground">USt und Brutto werden beim Speichern gerechnet.</p>}
          </div>
          {edit && (
            <div className="space-y-3">
              <Field label="Notiz">{(id) => <Textarea id={id} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />}</Field>
              <Button disabled={pending} onClick={() => void save()}>Speichern</Button>
            </div>
          )}
          {!edit && d.note && <p className="whitespace-pre-line text-sm">{d.note}</p>}
        </div>
        <aside className="space-y-4">
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Original</h3>
            <Documents ownerType="incoming_invoice" ownerId={d.id} docs={d.documents} canEdit={d.canAttach} invalidate={[['incoming-invoices', d.id]]} label="Original anhängen" empty="Kein Original angehängt." />
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">erfasst</dt>
            <dd>{d.enteredByName ?? '—'}</dd>
            <dt className="text-muted-foreground">geprüft</dt>
            <dd>{d.checkedByName ? `${d.checkedByName}, ${fmtDate(d.checkedAt?.slice(0, 10))}` : '—'}</dd>
            <dt className="text-muted-foreground">freigegeben</dt>
            <dd>{d.approvedByName ? `${d.approvedByName}, ${fmtDate(d.approvedAt?.slice(0, 10))}` : '—'}</dd>
          </dl>
          {d.large && d.status !== 'approved' && <p className="text-xs text-muted-foreground">Über der Betragsgrenze ({fmtEuro(d.limitCents)} netto): Freigabe zusätzlich durch die Geschäftsführung.</p>}
        </aside>
      </div>

      {returnOpen && (
        <FormDialog
          open
          onOpenChange={setReturnOpen}
          title="Zurückgeben"
          description="Die Rechnung geht zurück an die Erfassung; die sachliche Prüfung beginnt neu."
          submitLabel="Zurückgeben"
          pending={pending}
          error={error}
          onSubmit={() => void run(() => api(`/incoming-invoices/${d.id}/return`, { method: 'POST', body: { comment } }), () => setReturnOpen(false))}
        >
          <Field label="Kommentar">{(id) => <Textarea id={id} required value={comment} onChange={(e) => setComment(e.target.value)} />}</Field>
        </FormDialog>
      )}
    </>
  );
}
