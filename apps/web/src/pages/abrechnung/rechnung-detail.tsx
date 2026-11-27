/**
 * 7.1 Rechnung: Entwurf bearbeiten (kumulierter Leistungsstand je Phase, Nebenkosten/Zeithonorar/Abzug), zur Freigabe
 * geben; Freigabe mit Prüfhilfen (abgerechnet gegen erbrachte Leistung, bisherige Abschläge, offene Posten des
 * Auftraggebers); Storno; Zahlungen und Mahnungen der Rechnung. Spec-Update 3b: Leistungszeitraum mit USt-Satz aus der
 * zentralen Tabelle (oder von Hand) und Nachversteuerung, abweichender Empfänger, Mahnfrist, Brutto-Zu-/Abschläge,
 * durchlaufende Posten, manuelle Rechnung, Teilstorno, Zahlungsausfall, Inkasso.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ArrowLeftIcon, PlusIcon, PrinterIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Field, FormError, Section, Select, Table, Td, Textarea, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { centsToInput, fmtDate, fmtEuro, parseEuro, today } from '@/lib/format';
import { q } from '@/lib/queries';
import { useModule } from '@/lib/modules';
import type { InvoiceDetail } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';
import { InvoiceStatusBadge } from './rechnungen';

const EXTRA_LABELS = { additional_cost: 'Nebenkosten', time_fee: 'Zeithonorar', deduction: 'Abzug', gross_adjustment: 'Brutto-Zu-/Abschlag' } as const;
const LINE_LABELS: Record<string, string> = { ...EXTRA_LABELS, pass_through: 'durchlaufender Posten' };
/** Betrag mit Vorzeichen (Brutto-Abschläge negativ) */
const parseSigned = (v: string) => {
  const t = v.trim();
  const c = parseEuro(t.replace(/^[-−]/, ''));
  return c === null ? null : /^[-−]/.test(t) ? -c : c;
};
type ExtraKind = keyof typeof EXTRA_LABELS;

export function InvoiceDetailPage() {
  const { invoiceId } = useParams({ strict: false }) as { invoiceId: string };
  const data = useQuery(q.invoice(invoiceId));
  const d = data.data;
  return (
    <PageBody className="max-w-6xl">
      <Link to="/abrechnung/rechnungen" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeftIcon className="size-4" /> Rechnungen
      </Link>
      <FormError error={data.error} />
      {d && <InvoiceBody key={`${d.id}-${d.status}-${d.netCents}`} d={d} />}
    </PageBody>
  );
}

function InvoiceBody({ d }: { d: InvoiceDetail }) {
  const dunningOn = useModule('dunning');
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'return' | 'cancel' | 'partial' | 'writeoff' | 'collection' | null>(null);
  const [comment, setComment] = useState('');
  const [partial, setPartial] = useState<Record<string, string>>({});
  const [writeOff, setWriteOff] = useState({ date: today(), amount: '' });
  const [collection, setCollection] = useState({ since: d.collectionSince ?? today() });
  const addresses = useQuery({ ...q.addresses, enabled: d.access.canEdit });
  const [ptIds, setPtIds] = useState<string[]>(() => d.passThroughAvailable.filter((x) => x.selected).map((x) => x.id));
  const [travelIds, setTravelIds] = useState<string[]>(() => d.travelAvailable.filter((x) => x.selected).map((x) => x.id));
  const feeLines = d.lines.filter((l) => l.kind === 'fee');
  const [cum, setCum] = useState<Record<string, string>>(() =>
    Object.fromEntries(d.basis.map((b) => [b.phaseId, centsToInput(feeLines.find((l) => l.phaseId === b.phaseId)?.cumulativeCents ?? b.previousCents)])),
  );
  const [extras, setExtras] = useState<{ kind: ExtraKind; description: string; phaseId: string | null; net: string }[]>(() =>
    d.lines
      .filter((l) => l.kind !== 'fee' && l.kind !== 'pass_through' && !l.travelItemId)
      .map((l) => ({ kind: l.kind as ExtraKind, description: l.description, phaseId: l.phaseId, net: centsToInput(l.kind === 'gross_adjustment' ? (l.netCents ?? 0) : Math.abs(l.netCents ?? 0)) })),
  );
  const [meta, setMeta] = useState({
    vatRatePct: Number(d.vatRatePct).toLocaleString('de-DE'),
    vatManual: d.vatManual,
    intro: d.intro ?? '',
    note: d.note ?? '',
    serviceFrom: d.serviceFrom ?? '',
    serviceUntil: d.serviceUntil ?? '',
    recipientAddressId: d.client?.id ?? '',
    dunningDays: d.dunningDays === null ? '' : String(d.dunningDays),
    externalNumber: d.externalNumber ?? '',
    invoiceDate: d.invoiceDate,
  });
  const edit = d.access.canEdit;

  const refresh = () => Promise.all(['invoices', 'controlling', 'open-items', 'target-control', 'dashboard', 'liquidity'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refresh();
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      const phases = d.basis.map((b) => {
        const c = parseEuro(cum[b.phaseId] ?? '');
        if (c === null) throw new Error(`Ungültiger Betrag bei ${b.code ?? b.name}`);
        return { phaseId: b.phaseId, cumulativeCents: c };
      }).filter((p) => d.kind === 'final' || p.cumulativeCents !== (d.basis.find((b) => b.phaseId === p.phaseId)?.previousCents ?? 0));
      const ex = extras.map((e) => {
        const c = e.kind === 'gross_adjustment' ? parseSigned(e.net) : parseEuro(e.net);
        if (c === null || !e.description.trim()) throw new Error('Zusatzzeile unvollständig');
        return { kind: e.kind, description: e.description, phaseId: e.phaseId, netCents: c };
      });
      const dunningDays = meta.dunningDays.trim() === '' ? null : Number(meta.dunningDays);
      if (dunningDays !== null && !(dunningDays >= 0 && dunningDays <= 365)) throw new Error('Mahnfrist in Tagen (0–365)');
      await api(`/invoices/${d.id}`, {
        method: 'PUT',
        body: {
          phases,
          extras: ex,
          ...(meta.vatManual ? { vatRatePct: meta.vatRatePct } : d.vatManual ? { vatAuto: true } : {}),
          intro: meta.intro || null,
          note: meta.note || null,
          serviceFrom: meta.serviceFrom || null,
          serviceUntil: meta.serviceUntil || null,
          dunningDays,
          passThroughIds: ptIds,
          travelItemIds: travelIds,
          ...(meta.recipientAddressId && meta.recipientAddressId !== d.client?.id ? { recipientAddressId: meta.recipientAddressId } : {}),
          ...(d.isManual ? { externalNumber: meta.externalNumber.trim() || undefined, invoiceDate: meta.invoiceDate } : {}),
        },
      });
    });

  const preview =
    d.basis.reduce((s, b) => s + ((parseEuro(cum[b.phaseId] ?? '') ?? b.previousCents) - b.previousCents), 0) +
    extras.filter((e) => e.kind !== 'gross_adjustment').reduce((s, e) => s + (e.kind === 'deduction' ? -1 : 1) * (parseEuro(e.net) ?? 0), 0) +
    d.travelAvailable.filter((x) => travelIds.includes(x.id)).reduce((s, x) => s + x.netCents, 0);
  const released = d.status === 'released' || d.status === 'cancelled';
  const revenueLines = d.lines.filter((l) => ['fee', 'additional_cost', 'time_fee'].includes(l.kind) && (l.netCents ?? 0) > 0);

  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold tracking-tight">
            {d.kindLabel} <span className="num text-muted-foreground">{d.number ?? '(Entwurf)'}</span>
            {d.contract.addendumId && <Badge className="ml-2 align-middle">Nachtrag {d.contract.number}</Badge>}
            {d.isManual && <Badge variant="outline" className="ml-2 align-middle">manuell erfasst</Badge>}
          </h2>
          <p className="text-sm text-muted-foreground">
            <Link to="/projekte/$projectId" params={{ projectId: d.project.id }} search={{ tab: 'controlling' }} className="hover:underline">{d.project.number} {d.project.name}</Link>
            {' · '}{d.client?.name ?? 'kein Auftraggeber'}
            {d.number && ` · ${fmtDate(d.invoiceDate)}, fällig ${fmtDate(d.dueDate)}`}
          </p>
          <p className="text-xs text-muted-foreground">
            erstellt von {d.createdBy ?? '—'}
            {d.submittedBy && ` · zur Freigabe von ${d.submittedBy}`}
            {d.approvedBy && ` · freigegeben von ${d.approvedBy} am ${fmtDate(d.approvedAt)}`}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <InvoiceStatusBadge status={d.status} />
          {d.state?.docStatusLabel && d.status === 'released' && <Badge variant="outline">{d.state.docStatusLabel}</Badge>}
        </div>
      </div>
      {d.returnComment && d.status === 'draft' && <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Zurückgegeben: {d.returnComment}</p>}

      <div className="flex flex-wrap gap-2">
        {edit && <Button size="sm" variant="outline" disabled={busy} onClick={() => void save()}>Entwurf speichern</Button>}
        {d.access.canSubmit && (
          <Button size="sm" disabled={busy} onClick={() => void save().then((ok) => ok && run(() => api(`/invoices/${d.id}/submit`, { method: 'POST' })))}>Zur Freigabe geben</Button>
        )}
        {edit && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => api(`/invoices/${d.id}`, { method: 'DELETE' })).then((ok) => { if (ok) void navigate({ to: '/abrechnung/rechnungen' }); })}>
            <Trash2Icon /> Entwurf löschen
          </Button>
        )}
        {d.access.canApprove && <Button size="sm" disabled={busy} onClick={() => void run(() => api(`/invoices/${d.id}/approve`, { method: 'POST' }))}>Freigeben</Button>}
        {d.status === 'in_approval' && (d.access.canApprove || d.access.approveBlockedReason) && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog('return')}>Zurückgeben</Button>
        )}
        {d.access.canCancel && <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog('cancel')}>Stornieren</Button>}
        {d.access.canPartialCancel && revenueLines.length > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => { setPartial({}); setComment(''); setDialog('partial'); }}>Teilstorno …</Button>}
        {d.access.canManagePayments && d.state && d.state.openCents > 0 && d.status === 'released' && (
          <>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDialog('collection')}>{d.collectionSince ? 'Inkasso …' : 'An Inkasso …'}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setWriteOff({ date: today(), amount: centsToInput(d.state!.openCents) }); setComment(''); setDialog('writeoff'); }}>Zahlungsausfall …</Button>
          </>
        )}
        {d.number && (
          <Button size="sm" variant="ghost" asChild>
            <Link to="/abrechnung/rechnungen/$invoiceId/druck" params={{ invoiceId: d.id }}><PrinterIcon /> Druckansicht</Link>
          </Button>
        )}
      </div>
      {d.access.approveBlockedReason && <p className="text-sm text-muted-foreground">{d.access.approveBlockedReason}</p>}
      <FormError error={error} />

      {d.checks && (
        <Section title="Prüfhilfen (7.1)">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Kpi label="Vereinbartes Honorar" value={fmtEuro(d.checks.agreedFeeCents)} />
            <Kpi label="Erbrachte Leistung" value={fmtEuro(d.checks.earnedValueCents)} />
            <Kpi label="Bisher abgerechnet" value={fmtEuro(d.checks.billedCents)} />
            <Kpi label="Nach dieser Rechnung" value={fmtEuro(d.checks.billedCents + (d.status === 'released' || d.status === 'cancelled' ? 0 : (edit ? preview : (d.netCents ?? 0))))} warn={d.checks.earnedValueCents !== null && d.checks.billedCents + (edit ? preview : (d.netCents ?? 0)) > d.checks.earnedValueCents && d.status !== 'released'} />
            <Kpi label="Offene Posten des Auftraggebers" value={`${fmtEuro(d.checks.clientOpenCents)} (${d.checks.clientOpenCount})`} warn={d.checks.clientOverdueCount > 0} hint={d.checks.clientOverdueCount ? `${d.checks.clientOverdueCount} überfällig` : undefined} />
          </div>
        </Section>
      )}

      <Section title={d.kind === 'final' ? 'Schlussrechnung: vereinbartes Honorar abzüglich aller Abschläge' : 'Leistungsstand je Phase (kumuliert, 7.1)'}>
        {edit ? (
          <Table>
            <thead>
              <tr>
                <Th>Phase</Th>
                <Th num>Honorar</Th>
                <Th num>erbrachte Leistung</Th>
                <Th num>bisher abgerechnet</Th>
                <Th num>Leistungsstand kumuliert</Th>
                <Th num>diese Rechnung</Th>
              </tr>
            </thead>
            <tbody>
              {d.basis.map((b) => {
                const c = parseEuro(cum[b.phaseId] ?? '');
                const net = (c ?? b.previousCents) - b.previousCents;
                const pct = b.agreedFeeCents ? Math.round(((c ?? 0) / b.agreedFeeCents) * 1000) / 10 : 0;
                return (
                  <Tr key={b.phaseId}>
                    <Td>{[b.code, b.name].filter(Boolean).join(' ')}</Td>
                    <Td num>{fmtEuro(b.agreedFeeCents)}</Td>
                    <Td num>
                      <button type="button" className="hover:underline" title="als Leistungsstand übernehmen" onClick={() => setCum({ ...cum, [b.phaseId]: centsToInput(Math.max(b.previousCents, Math.min(b.earnedCents, b.agreedFeeCents))) })}>
                        {fmtEuro(b.earnedCents)}
                      </button>
                    </Td>
                    <Td num>{fmtEuro(b.previousCents)}</Td>
                    <Td num>
                      {d.kind === 'final' ? (
                        fmtEuro(b.agreedFeeCents)
                      ) : (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="text-xs text-muted-foreground">{pct.toLocaleString('de-DE')} %</span>
                          <Input className="num h-8 w-32 text-right" inputMode="decimal" aria-label={`Leistungsstand ${b.code ?? b.name}`} value={cum[b.phaseId] ?? ''} onChange={(e) => setCum({ ...cum, [b.phaseId]: e.target.value })} aria-invalid={c === null || c < b.previousCents || c > b.agreedFeeCents || undefined} />
                        </span>
                      )}
                    </Td>
                    <Td num className={cn(net !== 0 && 'font-medium')}>{fmtEuro(d.kind === 'final' ? b.agreedFeeCents - b.previousCents : net)}</Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        ) : (
          <Table>
            <thead><tr><Th>Position</Th><Th num>Leistungsstand</Th><Th num>bisher abgerechnet</Th><Th num>Betrag netto</Th></tr></thead>
            <tbody>
              {d.lines.map((l) => (
                <Tr key={l.id}>
                  <Td>{l.kind !== 'fee' && <span className="mr-1.5 text-xs text-muted-foreground">{LINE_LABELS[l.kind]}</span>}{l.description}</Td>
                  <Td num>{l.cumulativeCents === null ? '' : fmtEuro(l.cumulativeCents)}</Td>
                  <Td num>{l.previousCents === null ? '' : fmtEuro(l.previousCents)}</Td>
                  <Td num>{fmtEuro(l.netCents)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
        {edit && (
          <div className="space-y-2">
            {extras.map((e, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Select className="h-8 w-auto" value={e.kind} aria-label="Art" onChange={(ev) => setExtras(extras.map((x, j) => (j === i ? { ...x, kind: ev.target.value as ExtraKind } : x)))}>
                  {Object.entries(EXTRA_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
                <Input className="h-8 min-w-48 flex-1" placeholder="Bezeichnung" value={e.description} onChange={(ev) => setExtras(extras.map((x, j) => (j === i ? { ...x, description: ev.target.value } : x)))} />
                <Select className="h-8 w-auto" value={e.phaseId ?? ''} aria-label="Phase" onChange={(ev) => setExtras(extras.map((x, j) => (j === i ? { ...x, phaseId: ev.target.value || null } : x)))}>
                  <option value="">anteilig auf alle Phasen</option>
                  {d.basis.map((b) => <option key={b.phaseId} value={b.phaseId}>{b.code ?? b.name}</option>)}
                </Select>
                <Input className="num h-8 w-32 text-right" inputMode="decimal" placeholder={e.kind === 'gross_adjustment' ? 'brutto ±' : 'netto'} value={e.net} onChange={(ev) => setExtras(extras.map((x, j) => (j === i ? { ...x, net: ev.target.value } : x)))} />
                <Button size="icon-sm" variant="ghost" aria-label="Zeile entfernen" onClick={() => setExtras(extras.filter((_, j) => j !== i))}><Trash2Icon /></Button>
              </div>
            ))}
            <Button size="sm" variant="ghost" onClick={() => setExtras([...extras, { kind: 'additional_cost', description: '', phaseId: null, net: '' }])}><PlusIcon /> Nebenkosten, Zeithonorar, Abzug oder Brutto-Zu-/Abschlag</Button>
            <p className="text-xs text-muted-foreground">Brutto-Zu-/Abschläge (z. B. Förderanteil, negativ als Abschlag) ändern nur den Zahlbetrag; Umsatz und USt bleiben.</p>
            {d.travelAvailable.length > 0 && (
              <div className="space-y-1 rounded-md border p-2">
                <p className="text-xs font-medium">Reisekosten als Nebenkosten übernehmen (6.4, netto, nur einmal abrechenbar)</p>
                {d.travelAvailable.map((x) => (
                  <label key={x.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={travelIds.includes(x.id)} onChange={(e) => setTravelIds(e.target.checked ? [...travelIds, x.id] : travelIds.filter((y) => y !== x.id))} />
                    <span className="num text-xs text-muted-foreground">{fmtDate(x.date)}</span>
                    <span className="flex-1">{x.description || x.reportTitle}<span className="text-xs text-muted-foreground"> · {x.employee}</span></span>
                    <span className="num">{fmtEuro(x.netCents)}</span>
                  </label>
                ))}
              </div>
            )}
            {d.passThroughAvailable.length > 0 && (
              <div className="space-y-1 rounded-md border p-2">
                <p className="text-xs font-medium">Durchlaufende Posten (ohne USt, nach der Rechnungssumme)</p>
                {d.passThroughAvailable.map((x) => (
                  <label key={x.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={ptIds.includes(x.id)} onChange={(e) => setPtIds(e.target.checked ? [...ptIds, x.id] : ptIds.filter((y) => y !== x.id))} />
                    <span className="num text-xs text-muted-foreground">{fmtDate(x.date)}</span>
                    <span className="flex-1">{x.description}{x.receiptNo && <span className="text-xs text-muted-foreground"> · Beleg {x.receiptNo}</span>}</span>
                    <span className="num">{fmtEuro(x.amountCents)}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="ml-auto w-full max-w-sm space-y-1 text-sm">
          <Row label="Summe netto" value={fmtEuro(edit ? preview : d.netCents)} />
          <Row
            label={
              edit && meta.vatManual ? (
                <span className="inline-flex items-center gap-1">zzgl. USt <Input className="num h-7 w-16 text-right" aria-label="USt-Satz" value={meta.vatRatePct} onChange={(e) => setMeta({ ...meta, vatRatePct: e.target.value })} /> %</span>
              ) : (
                `zzgl. USt ${Number(d.vatRatePct).toLocaleString('de-DE')} %`
              )
            }
            value={edit ? '' : fmtEuro(d.vatCents)}
          />
          {!edit && !!d.vatAdjustmentCents && <Row label="davon Nachversteuerung Vorrechnungen (Satzänderung)" value={fmtEuro(d.vatAdjustmentCents)} />}
          {!edit && <Row label="Rechnungsbetrag brutto" value={fmtEuro(d.grossCents)} strong />}
          {!edit && !!d.retentionCents && <Row label={retentionLabel(d)} value={`${d.retentionCents > 0 ? '−' : '+'}${fmtEuro(Math.abs(d.retentionCents))}`} />}
          {!edit && !!d.grossAdjustmentCents && <Row label="Brutto-Zu-/Abschläge" value={fmtEuro(d.grossAdjustmentCents)} />}
          {!edit && !!d.passThroughCents && <Row label="zuzüglich durchlaufende Posten (ohne USt)" value={fmtEuro(d.passThroughCents)} />}
          {!edit && (!!d.retentionCents || !!d.grossAdjustmentCents || !!d.passThroughCents) && <Row label="Zahlbetrag" value={fmtEuro(d.payableCents)} strong />}
          {d.previousOpen.length > 0 && (
            <>
              <Row label={`offene Beträge aus Vorrechnungen (${d.previousOpen.map((x) => x.number).join(', ')})`} value={fmtEuro(d.previousOpen.reduce((x, y) => x + y.openCents, 0))} />
              {!edit && <Row label="Betrag zur Zahlung" value={fmtEuro((d.payableCents ?? 0) + d.previousOpen.reduce((x, y) => x + y.openCents, 0))} strong />}
            </>
          )}
          {edit && (
            <p className="text-xs text-muted-foreground">
              USt, Brutto und Einbehalt werden beim Speichern gerechnet{meta.vatManual ? '' : '; der USt-Satz richtet sich nach dem Ende des Leistungszeitraums (zentrale Tabelle), bei Satzänderung werden Vorrechnungen nachversteuert'}.
              {d.retentionMode !== 'none' && ` Sicherheitseinbehalt: ${d.retentionModeLabel}${d.retentionMode === 'cumulative' || d.retentionMode === 'invoice' ? ` ${Number(d.retentionPct).toLocaleString('de-DE')} %` : ''} (${d.contract.label}).`}
              {d.kind === 'final' && !!d.previousRetentionCents && ` Die Schlussrechnung löst den offenen Einbehalt von ${fmtEuro(d.previousRetentionCents)} auf.`}
            </p>
          )}
        </div>
        {edit && (
          <div className="grid gap-3 md:grid-cols-4">
            <Field label="Leistung von">{(id) => <Input id={id} type="date" value={meta.serviceFrom} onChange={(e) => setMeta({ ...meta, serviceFrom: e.target.value })} />}</Field>
            <Field label="Leistung bis">{(id) => <Input id={id} type="date" value={meta.serviceUntil} onChange={(e) => setMeta({ ...meta, serviceUntil: e.target.value })} />}</Field>
            <Field label="USt-Satz">
              {(id) => (
                <Select id={id} value={meta.vatManual ? 'manual' : 'auto'} onChange={(e) => setMeta({ ...meta, vatManual: e.target.value === 'manual' })}>
                  <option value="auto">nach Leistungszeitraum ({Number(d.vatRatePct).toLocaleString('de-DE')} %)</option>
                  <option value="manual">von Hand</option>
                </Select>
              )}
            </Field>
            {meta.vatManual ? (
              <Field label="Satz %">{(id) => <Input id={id} className="num" inputMode="decimal" value={meta.vatRatePct} onChange={(e) => setMeta({ ...meta, vatRatePct: e.target.value })} />}</Field>
            ) : (
              <Field label="Mahnfrist je Stufe (Tage)" hint="leer = allgemeine Fristen">{(id) => <Input id={id} className="num" inputMode="numeric" value={meta.dunningDays} onChange={(e) => setMeta({ ...meta, dunningDays: e.target.value })} />}</Field>
            )}
            <Field label="Rechnungsempfänger" className="md:col-span-2" hint="abweichender Empfänger aus der Adressdatenbank">
              {(id) => (
                <Select id={id} value={meta.recipientAddressId} onChange={(e) => setMeta({ ...meta, recipientAddressId: e.target.value })}>
                  {d.client && <option value={d.client.id}>{d.client.name}</option>}
                  {(addresses.data ?? []).filter((a) => a.id !== d.client?.id).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
              )}
            </Field>
            {meta.vatManual && <Field label="Mahnfrist je Stufe (Tage)" hint="leer = allgemeine Fristen">{(id) => <Input id={id} className="num" inputMode="numeric" value={meta.dunningDays} onChange={(e) => setMeta({ ...meta, dunningDays: e.target.value })} />}</Field>}
            {d.isManual && (
              <>
                <Field label="Nummer der externen Rechnung">{(id) => <Input id={id} className="num" value={meta.externalNumber} onChange={(e) => setMeta({ ...meta, externalNumber: e.target.value })} />}</Field>
                <Field label="Rechnungsdatum">{(id) => <Input id={id} type="date" value={meta.invoiceDate} onChange={(e) => setMeta({ ...meta, invoiceDate: e.target.value })} />}</Field>
              </>
            )}
            <Field label="Einleitungstext" className="md:col-span-2">{(id) => <Textarea id={id} value={meta.intro} onChange={(e) => setMeta({ ...meta, intro: e.target.value })} />}</Field>
            <Field label="Schlusstext / Hinweis" className="md:col-span-2">{(id) => <Textarea id={id} value={meta.note} onChange={(e) => setMeta({ ...meta, note: e.target.value })} />}</Field>
          </div>
        )}
      </Section>

      {released && d.kind !== 'cancellation' && d.kind !== 'partial_cancellation' && (
        <Section title="Zahlungen und Mahnungen (7.3, 7.4)">
          {d.state && (
            <p className="text-sm">
              bezahlt <span className="num">{fmtEuro(d.state.paidCents)}</span>
              {d.state.differenceCents !== 0 && <> · Differenzen <span className="num">{fmtEuro(d.state.differenceCents)}</span></>}
              {' · '}offen <span className={cn('num font-medium', d.state.overdue && 'text-red-700 dark:text-red-400')}>{fmtEuro(d.state.openCents)}</span>
              {d.state.paidCents > 0 && <> · darin USt <span className="num">{fmtEuro(d.state.paidVatCents)}</span></>}
              {d.state.blocked && ' · Mahnsperre'}
              {d.collectionSince && ` · Inkasso seit ${fmtDate(d.collectionSince)}${d.collectionNote ? ` (${d.collectionNote})` : ''}`}
            </p>
          )}
          {d.partialCancellations.length > 0 && (
            <p className="text-sm">
              Teilstornos:{' '}
              {d.partialCancellations.map((x, i) => (
                <span key={x.id}>
                  {i > 0 && ', '}
                  <Link to="/abrechnung/rechnungen/$invoiceId" params={{ invoiceId: x.id }} className="num text-primary hover:underline">{x.number}</Link> ({fmtEuro(x.grossCents)})
                </span>
              ))}
            </p>
          )}
          {d.writeOffs.length > 0 && (
            <Table>
              <thead><tr><Th>Zahlungsausfall am</Th><Th>Grund</Th><Th num>Betrag (brutto)</Th><Th /></tr></thead>
              <tbody>
                {d.writeOffs.map((w) => (
                  <Tr key={w.id}>
                    <Td className="num">{fmtDate(w.date)}</Td>
                    <Td>{w.reason}</Td>
                    <Td num>{fmtEuro(w.amountCents)}</Td>
                    <Td className="text-right">{d.access.canManagePayments && <Button size="icon-sm" variant="ghost" aria-label="Ausfall zurücknehmen" onClick={() => void run(() => api(`/invoice-write-offs/${w.id}`, { method: 'DELETE' }))}><Trash2Icon /></Button>}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
          {d.payments.length > 0 && (
            <Table>
              <thead><tr><Th>Datum</Th><Th>Beleg</Th><Th>Verwendungszweck / Bemerkung</Th><Th num>Betrag</Th><Th num>Differenz</Th></tr></thead>
              <tbody>
                {d.payments.map((p) => (
                  <Tr key={p.id}>
                    <Td className="num">{fmtDate(p.date)}</Td>
                    <Td className="num">{p.receiptNo ?? '—'}</Td>
                    <Td>{p.reference ?? '—'}{p.printNote && <span className="block text-xs text-muted-foreground">{p.printNote}</span>}{p.internalNote && <span className="block text-xs text-muted-foreground">intern: {p.internalNote}</span>}</Td>
                    <Td num>{fmtEuro(p.amountCents)}</Td>
                    <Td num>{p.differenceCents ? `${fmtEuro(p.differenceCents)} (${p.differenceLabel})` : ''}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
          {d.dunnings.length > 0 && (
            <Table>
              <thead><tr><Th>Datum</Th><Th>Mahnnummer</Th><Th>Stufe</Th><Th num>Gebühr</Th><Th num>Zinsen</Th><Th num>Pauschale</Th><Th /></tr></thead>
              <tbody>
                {d.dunnings.map((m) => (
                  <Tr key={m.id}>
                    <Td className="num">{fmtDate(m.date)}</Td>
                    <Td className="num">{m.number ?? '—'}</Td>
                    <Td>{m.label}</Td>
                    <Td num>{fmtEuro(m.feeCents)}</Td>
                    <Td num>{fmtEuro(m.interestCents)}</Td>
                    <Td num>{fmtEuro(m.flatFeeCents)}</Td>
                    <Td className="text-right">{dunningOn && <Link to="/abrechnung/mahnwesen/$dunningId/druck" params={{ dunningId: m.id }} className="text-sm text-primary hover:underline">Druckansicht</Link>}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Section>
      )}

      <FormDialog
        open={dialog === 'return' || dialog === 'cancel'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog === 'cancel' ? 'Rechnung stornieren' : 'Zur Überarbeitung zurückgeben'}
        description={dialog === 'cancel' ? 'Es entsteht eine eigene Stornorechnung mit Nummer und Gegenbuchung; die Rechnung bleibt sichtbar (GoBD).' : 'Der Ersteller kann den Entwurf ändern und erneut zur Freigabe geben.'}
        submitLabel={dialog === 'cancel' ? 'Stornieren' : 'Zurückgeben'}
        pending={busy}
        error={error}
        onSubmit={() =>
          void run(() =>
            dialog === 'cancel'
              ? api(`/invoices/${d.id}/cancel`, { method: 'POST', body: { reason: comment } })
              : api(`/invoices/${d.id}/return`, { method: 'POST', body: { comment: comment || null } }),
          ).then((ok) => ok && setDialog(null))
        }
      >
        <Field label={dialog === 'cancel' ? 'Grund' : 'Kommentar'}>{(id) => <Input id={id} required={dialog === 'cancel'} value={comment} onChange={(e) => setComment(e.target.value)} />}</Field>
      </FormDialog>
      {dialog === 'partial' && (
        <FormDialog
          open
          wide
          onOpenChange={(o) => !o && setDialog(null)}
          title={`Teilstorno zu ${d.number}`}
          description="Einzelne Positionen ganz oder teilweise zurücknehmen; es entsteht eine Teilstornorechnung mit eigener Nummer. Die Rechnung bleibt gültig, ihr offener Betrag und der Erlös sinken."
          submitLabel="Teilstorno erstellen"
          pending={busy}
          error={error}
          onSubmit={() =>
            void run(() => {
              const lines = Object.entries(partial)
                .map(([lineId, v]) => ({ lineId, netCents: parseEuro(v) ?? 0 }))
                .filter((x) => x.netCents > 0);
              if (!lines.length) throw new Error('Bitte mindestens einen Betrag angeben.');
              return api(`/invoices/${d.id}/partial-cancel`, { method: 'POST', body: { reason: comment, lines } });
            }).then((ok) => ok && setDialog(null))
          }
        >
          <Table>
            <thead><tr><Th>Position</Th><Th num>netto</Th><Th num className="w-36">stornieren (netto)</Th></tr></thead>
            <tbody>
              {revenueLines.map((l) => (
                <Tr key={l.id}>
                  <Td>{l.description}</Td>
                  <Td num>{fmtEuro(l.netCents)}</Td>
                  <Td><Input className="num h-8 text-right" inputMode="decimal" aria-label={`Storno ${l.description}`} value={partial[l.id] ?? ''} onChange={(e) => setPartial({ ...partial, [l.id]: e.target.value })} /></Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          <Field label="Grund">{(id) => <Input id={id} required value={comment} onChange={(e) => setComment(e.target.value)} />}</Field>
        </FormDialog>
      )}
      {dialog === 'writeoff' && (
        <FormDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title={`Zahlungsausfall zu ${d.number}`}
          description="Schließt den offenen Betrag (ganz oder teilweise) und mindert den Erlös der Phasen um den Nettoanteil."
          submitLabel="Ausfall buchen"
          pending={busy}
          error={error}
          onSubmit={() =>
            void run(() => {
              const amountCents = parseEuro(writeOff.amount);
              if (amountCents === null || amountCents <= 0) throw new Error('Betrag ungültig');
              return api(`/invoices/${d.id}/write-off`, { method: 'POST', body: { date: writeOff.date, amountCents, reason: comment } });
            }).then((ok) => ok && setDialog(null))
          }
        >
          <Field label="Datum">{(id) => <Input id={id} type="date" required value={writeOff.date} onChange={(e) => setWriteOff({ ...writeOff, date: e.target.value })} />}</Field>
          <Field label="Betrag brutto" hint={`offen ${fmtEuro(d.state?.openCents ?? 0)}`}>{(id) => <Input id={id} className="num" inputMode="decimal" required value={writeOff.amount} onChange={(e) => setWriteOff({ ...writeOff, amount: e.target.value })} />}</Field>
          <Field label="Grund">{(id) => <Input id={id} required value={comment} onChange={(e) => setComment(e.target.value)} />}</Field>
        </FormDialog>
      )}
      {dialog === 'collection' && (
        <FormDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title={d.collectionSince ? 'Inkasso' : 'An Inkasso übergeben'}
          description="Die Rechnung erhält den Status „Inkasso“ und erscheint nicht mehr im Mahnvorschlag."
          submitLabel={d.collectionSince ? 'Speichern' : 'Übergeben'}
          pending={busy}
          error={error}
          onSubmit={() => void run(() => api(`/invoices/${d.id}/collection`, { method: 'POST', body: { since: collection.since || null, note: comment || null } })).then((ok) => ok && setDialog(null))}
        >
          <Field label="übergeben am" hint="leer = Inkasso zurücknehmen">{(id) => <Input id={id} type="date" value={collection.since} onChange={(e) => setCollection({ since: e.target.value })} />}</Field>
          <Field label="Notiz">{(id) => <Input id={id} value={comment} onChange={(e) => setComment(e.target.value)} />}</Field>
        </FormDialog>
      )}
    </>
  );
}

function Kpi({ label, value, warn, hint }: { label: string; value: string; warn?: boolean; hint?: string }) {
  return (
    <div className={cn('rounded-md border bg-card px-3 py-2', warn && 'border-amber-500/60')} title={hint}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="num font-semibold">{value}</p>
      {hint && <p className="text-xs text-amber-700 dark:text-amber-400">{hint}</p>}
    </div>
  );
}

function Row({ label, value, strong }: { label: React.ReactNode; value: string; strong?: boolean }) {
  return (
    <div className={cn('flex items-center justify-between gap-3', strong && 'border-t pt-1 font-semibold')}>
      <span>{label}</span>
      <span className="num">{value}</span>
    </div>
  );
}

/** 7.1 Beschriftung des Einbehalts: Einbehalt dieser Rechnung oder Auflösung in der Schlussrechnung */
export function retentionLabel(d: Pick<InvoiceDetail, 'retentionCents' | 'retentionMode' | 'retentionPct'>): string {
  if ((d.retentionCents ?? 0) < 0) return 'zuzüglich aufgelöster Sicherheitseinbehalt';
  return d.retentionMode === 'cumulative' || d.retentionMode === 'invoice'
    ? `abzüglich Sicherheitseinbehalt ${Number(d.retentionPct).toLocaleString('de-DE')} %${d.retentionMode === 'cumulative' ? ' (kumuliert)' : ''}`
    : 'abzüglich Sicherheitseinbehalt';
}
