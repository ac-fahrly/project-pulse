/**
 * 6.4 Reisekosten verwalten (Phase 8 / Punkt 5b): alle Einträge mit Filtern, Export der Erstattungen (Lohn-CSV oder
 * DATEV-Buchungsstapel, markiert „exportiert“), „erstattet“ mit Datum, Abrechnungsbelege je Mitarbeiter (Druck/PDF),
 * Liste drucken und als CSV; Exporteinstellungen (Konten und Lohnarten pflegt das Büro).
 */
import { TRAVEL_COST_KEY_LABELS, TRAVEL_COST_KEYS, TRAVEL_ITEM_KIND_LABELS, type TravelCostKey, type TravelExportSettings, type TravelItemKind, type TravelStatus } from '@pulse/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import { CheckIcon, DownloadIcon, PrinterIcon, SettingsIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, Field, FormError, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api, ApiError } from '@/lib/api';
import { fmtDate, fmtEuro, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { PageBody } from '@/pages/page-body';

interface AdminRow {
  id: string;
  kind: 'trip' | 'month';
  title: string;
  month: string | null;
  departureAt: string | null;
  returnAt: string | null;
  status: TravelStatus;
  statusLabel: string;
  employeeId: string;
  employee: string;
  shortcode: string;
  personnelNo: string | null;
  receiptNo: string;
  reimburseCents: number;
  taxableCents: number;
  netCents: number;
  approvedAt: string | null;
  exportedAt: string | null;
  exportKind: 'datev' | 'payroll' | null;
  reimbursedAt: string | null;
}

const period = (r: Pick<AdminRow, 'kind' | 'month' | 'departureAt' | 'returnAt'>) =>
  r.kind === 'month' ? `${r.month!.slice(5, 7)}/${r.month!.slice(0, 4)}` : `${fmtDate(r.departureAt!.slice(0, 10))} – ${fmtDate(r.returnAt!.slice(0, 10))}`;
const EXPORT_LABEL = { datev: 'DATEV', payroll: 'Lohn' } as const;

/** Datei-Download per POST (Export markiert die Reisen serverseitig als „exportiert“). */
async function download(path: string, body: unknown) {
  const res = await fetch(`/api/v1${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) {
    const e = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new ApiError(res.status, e.error ?? 'error', e.message ?? 'Export fehlgeschlagen.');
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'export.csv';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function TravelAdminPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<'open' | 'submitted' | 'approved' | 'reimbursed' | 'all'>('approved');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<unknown>(null);
  const [again, setAgain] = useState<{ kind: 'datev' | 'payroll'; message: string } | null>(null);
  const [reimburse, setReimburse] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const params = new URLSearchParams({ status, ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const list = useQuery({ queryKey: ['travel-admin', params.toString()], queryFn: () => api<AdminRow[]>(`/travel/admin?${params}`) });
  const rows = useMemo(() => (list.data ?? []).filter((r) => !employeeId || r.employeeId === employeeId), [list.data, employeeId]);
  const employees = useMemo(() => [...new Map((list.data ?? []).map((r) => [r.employeeId, r.employee])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'de')), [list.data]);
  const chosen = rows.filter((r) => selected.has(r.id));
  const refresh = () => qc.invalidateQueries({ queryKey: ['travel-admin'] });

  const runExport = async (kind: 'datev' | 'payroll', repeat = false) => {
    setError(null);
    try {
      await download('/travel/export', { kind, reportIds: chosen.map((r) => r.id), again: repeat });
      setAgain(null);
      await refresh();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'already_exported') setAgain({ kind, message: e.message });
      else setError(e);
    }
  };

  const listCsv = () => {
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const euro = (c: number) => (c / 100).toFixed(2).replace('.', ',');
    const lines = [
      ['Beleg', 'Mitarbeiter', 'Personalnummer', 'Reise', 'Zeitraum', 'Status', 'Erstattung', 'davon steuerpflichtig', 'Kosten netto', 'exportiert', 'erstattet'],
      ...rows.map((r) => [r.receiptNo, r.employee, r.personnelNo ?? '', r.title, period(r), r.statusLabel, euro(r.reimburseCents), euro(r.taxableCents), euro(r.netCents), r.exportedAt ? `${EXPORT_LABEL[r.exportKind!]} ${r.exportedAt.slice(0, 10)}` : '', r.reimbursedAt?.slice(0, 10) ?? '']),
    ];
    const blob = new Blob(['﻿' + lines.map((l) => l.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `reisekosten-${today()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const sum = (pick: (r: AdminRow) => number, list: AdminRow[]) => list.reduce((s, r) => s + pick(r), 0);
  return (
    <PageBody className="max-w-7xl">
      <HeaderActions>
        <Button size="sm" variant="outline" className="print:hidden" onClick={() => setSettingsOpen(true)}>
          <SettingsIcon /> Exporteinstellungen
        </Button>
        <Button size="sm" variant="outline" className="print:hidden" onClick={listCsv} disabled={rows.length === 0}>
          <DownloadIcon /> Liste (CSV)
        </Button>
        <Button size="sm" variant="outline" className="print:hidden" onClick={() => window.print()}>
          <PrinterIcon /> Drucken
        </Button>
      </HeaderActions>
      <div className="flex flex-wrap items-end gap-2 print:hidden">
        <Select className="w-auto" aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value as typeof status); setSelected(new Set()); }}>
          <option value="approved">freigegeben (zu erstatten)</option>
          <option value="open">eingereicht und freigegeben</option>
          <option value="submitted">eingereicht</option>
          <option value="reimbursed">erstattet</option>
          <option value="all">alle (ohne Entwürfe)</option>
        </Select>
        <Field label="Beginn von">{(id) => <Input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
        <Field label="bis">{(id) => <Input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
        <Select className="w-auto" aria-label="Mitarbeiter" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
          <option value="">alle Mitarbeiter</option>
          {employees.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </Select>
      </div>
      <FormError error={error ?? list.error} />
      {again && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm print:hidden">
          <span className="flex-1">{again.message}</span>
          <Button size="sm" variant="outline" onClick={() => setAgain(null)}>Abbrechen</Button>
          <Button size="sm" onClick={() => void runExport(again.kind, true)}>Trotzdem erneut exportieren</Button>
        </div>
      )}
      {chosen.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 p-2 text-sm print:hidden">
          <span className="mr-auto"><span className="num">{chosen.length}</span> ausgewählt · Erstattung <span className="num">{fmtEuro(sum((r) => r.reimburseCents, chosen))}</span></span>
          <Button size="sm" variant="outline" onClick={() => void runExport('payroll')}><DownloadIcon /> Lohn-CSV</Button>
          <Button size="sm" variant="outline" onClick={() => void runExport('datev')}><DownloadIcon /> DATEV</Button>
          <Button size="sm" variant="outline" asChild>
            <Link to="/erfassung/reisekosten/belege" search={{ ids: chosen.map((r) => r.id).join(',') }}><PrinterIcon /> Abrechnungsbelege</Link>
          </Button>
          <Button size="sm" disabled={chosen.some((r) => r.status !== 'approved')} title={chosen.some((r) => r.status !== 'approved') ? 'nur freigegebene Reisen' : undefined} onClick={() => setReimburse(true)}>
            <CheckIcon /> erstattet …
          </Button>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyState>Keine Reisekosten für diese Auswahl.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th className="w-8 print:hidden">
                <input type="checkbox" aria-label="alle auswählen" className="size-4" checked={rows.length > 0 && rows.every((r) => selected.has(r.id))} onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} />
              </Th>
              <Th>Mitarbeiter</Th>
              <Th>Reise</Th>
              <Th className="hidden md:table-cell">Zeitraum</Th>
              <Th>Status</Th>
              <Th num>Erstattung</Th>
              <Th num className="hidden lg:table-cell" title="Kilometersatz über 0,30 €">davon steuerpfl.</Th>
              <Th className="hidden lg:table-cell">exportiert</Th>
              <Th className="hidden lg:table-cell">erstattet</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Tr key={r.id}>
                <Td className="print:hidden">
                  <input type="checkbox" aria-label={`${r.title} auswählen`} className="size-4" checked={selected.has(r.id)} onChange={(e) => { const s = new Set(selected); if (e.target.checked) s.add(r.id); else s.delete(r.id); setSelected(s); }} />
                </Td>
                <Td>
                  {r.employee}
                  <span className="block text-xs text-muted-foreground">{r.personnelNo ? `Pers.-Nr. ${r.personnelNo}` : 'ohne Personalnummer'}</span>
                </Td>
                <Td>
                  <Link to="/erfassung/reisekosten/$reportId" params={{ reportId: r.id }} className="hover:underline">{r.title}</Link>
                  <span className="block text-xs text-muted-foreground">{r.receiptNo}</span>
                </Td>
                <Td className="hidden md:table-cell">{period(r)}</Td>
                <Td><Badge variant={r.status === 'approved' ? 'default' : 'muted'}>{r.statusLabel}</Badge></Td>
                <Td num><span className="num">{fmtEuro(r.reimburseCents)}</span></Td>
                <Td num className="hidden lg:table-cell">{r.taxableCents ? <span className="num">{fmtEuro(r.taxableCents)}</span> : <span className="text-muted-foreground">—</span>}</Td>
                <Td className="hidden text-xs lg:table-cell">{r.exportedAt ? `${EXPORT_LABEL[r.exportKind!]} ${fmtDate(r.exportedAt.slice(0, 10))}` : '—'}</Td>
                <Td className="hidden text-xs lg:table-cell">{r.reimbursedAt ? fmtDate(r.reimbursedAt.slice(0, 10)) : '—'}</Td>
              </Tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-muted/40 font-semibold">
              <Td className="print:hidden" />
              <Td colSpan={4}>Summe ({rows.length})</Td>
              <Td num><span className="num">{fmtEuro(sum((r) => r.reimburseCents, rows))}</span></Td>
              <Td num className="hidden lg:table-cell"><span className="num">{fmtEuro(sum((r) => r.taxableCents, rows))}</span></Td>
              <Td className="hidden lg:table-cell" />
              <Td className="hidden lg:table-cell" />
            </tr>
          </tfoot>
        </Table>
      )}
      <p className="text-xs text-muted-foreground print:hidden">
        Der Export markiert die Reisen als „exportiert“ (Schutz vor Doppelexport). „Erstattet“ setzt du, wenn ausgezahlt bzw. mit der Lohnabrechnung erledigt. Das DATEV-Format bitte vor dem ersten
        produktiven Import mit dem Steuerberater testen.
      </p>
      {reimburse && <ReimburseDialog ids={chosen.map((r) => r.id)} onClose={() => setReimburse(false)} onDone={() => { setSelected(new Set()); void refresh(); }} />}
      {settingsOpen && <ExportSettingsDialog onClose={() => setSettingsOpen(false)} />}
    </PageBody>
  );
}

function ReimburseDialog({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const [date, setDate] = useState(today());
  const save = useApiMutation(() => ({ path: '/travel/reimburse', method: 'POST', body: { reportIds: ids, date } }), [['travel-reports']]);
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Als erstattet markieren" description={`${ids.length} Reise(n): ausgezahlt bzw. mit der Lohnabrechnung erledigt.`} submitLabel="Erstattet" onSubmit={() => save.mutate(undefined, { onSuccess: () => { onDone(); onClose(); } })} pending={save.isPending} error={save.error}>
      <Field label="Datum der Erstattung">{(id) => <Input id={id} type="date" required value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
    </FormDialog>
  );
}

function ExportSettingsDialog({ onClose }: { onClose: () => void }) {
  const data = useQuery({ queryKey: ['travel-export-settings'], queryFn: () => api<{ settings: TravelExportSettings; datevErrors: string[]; payrollErrors: string[] }>('/travel/export-settings') });
  if (!data.data) return null;
  return <ExportSettingsForm initial={data.data.settings} datevErrors={data.data.datevErrors} payrollErrors={data.data.payrollErrors} onClose={onClose} />;
}

function ExportSettingsForm({ initial, datevErrors, payrollErrors, onClose }: { initial: TravelExportSettings; datevErrors: string[]; payrollErrors: string[]; onClose: () => void }) {
  const [d, setD] = useState({
    consultantNo: initial.consultantNo ?? '',
    clientNo: initial.clientNo ?? '',
    accountLength: initial.accountLength ? String(initial.accountLength) : '',
    fiscalYearStart: initial.fiscalYearStart ?? '01-01',
    offsetAccount: initial.offsetAccount ?? '',
    payrollTaxFree: initial.payrollTaxFree ?? '',
    payrollTaxable: initial.payrollTaxable ?? '',
    accounts: { ...(initial.accounts ?? {}) } as Partial<Record<TravelCostKey, string>>,
  });
  const save = useApiMutation(
    () => ({
      path: '/travel/export-settings',
      method: 'PUT',
      body: {
        consultantNo: d.consultantNo || null,
        clientNo: d.clientNo || null,
        accountLength: d.accountLength ? Number(d.accountLength) : null,
        fiscalYearStart: d.fiscalYearStart || null,
        offsetAccount: d.offsetAccount || null,
        payrollTaxFree: d.payrollTaxFree || null,
        payrollTaxable: d.payrollTaxable || null,
        accounts: Object.fromEntries(Object.entries(d.accounts).filter(([, v]) => !!v)),
      },
    }),
    [['travel-export-settings']],
  );
  const text = (k: 'consultantNo' | 'clientNo' | 'accountLength' | 'fiscalYearStart' | 'offsetAccount' | 'payrollTaxFree' | 'payrollTaxable', label: string, hint?: string) => (
    <Field label={label} hint={hint}>{(id) => <Input id={id} className="num" value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} />}</Field>
  );
  return (
    <FormDialog open wide onOpenChange={(o) => !o && onClose()} title="Exporteinstellungen Reisekosten" description="Konten und Lohnarten bitte mit Steuerberater bzw. Lohnbüro abstimmen; es gibt keine Vorbelegung." onSubmit={() => save.mutate(undefined, { onSuccess: onClose })} pending={save.isPending} error={save.error}>
      <h4 className="text-sm font-semibold">Lohnabrechnung (CSV)</h4>
      <div className="grid gap-4 sm:grid-cols-2">
        {text('payrollTaxFree', 'Lohnart steuerfrei')}
        {text('payrollTaxable', 'Lohnart steuerpflichtig', 'Kilometersatz über 0,30 €')}
      </div>
      {payrollErrors.length > 0 && <p className="text-xs text-amber-600 dark:text-amber-400">{payrollErrors.join(' ')}</p>}
      <h4 className="pt-2 text-sm font-semibold">DATEV-Buchungsstapel</h4>
      <div className="grid gap-4 sm:grid-cols-4">
        {text('consultantNo', 'Beraternummer')}
        {text('clientNo', 'Mandantennummer')}
        {text('accountLength', 'Sachkontenlänge', '4–8')}
        {text('fiscalYearStart', 'WJ-Beginn (MM-TT)')}
        {text('offsetAccount', 'Gegenkonto', 'z. B. Verrechnung Mitarbeiter')}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {TRAVEL_COST_KEYS.map((k) => (
          <Field key={k} label={`Aufwand: ${TRAVEL_COST_KEY_LABELS[k]}`}>
            {(id) => <Input id={id} className="num" value={d.accounts[k] ?? ''} onChange={(e) => setD({ ...d, accounts: { ...d.accounts, [k]: e.target.value } })} />}
          </Field>
        ))}
      </div>
      {datevErrors.length > 0 && <p className="text-xs text-amber-600 dark:text-amber-400">Noch offen: {datevErrors.join(' ')}</p>}
    </FormDialog>
  );
}

/* Abrechnungsbelege (Druckansicht, „als PDF speichern“) --------------------------------------------------------- */

interface ReceiptReport {
  report: { id: string; kind: 'trip' | 'month'; title: string; month: string | null; departureAt: string | null; returnAt: string | null; country: string; destination: string | null; statusLabel: string; center: string | null; receiptNo: string; approvedAt: string | null; approvedByName: string | null; reimbursedAt: string | null };
  employee: { name: string; shortcode: string; personnelNo: string | null };
  items: { id: string; date: string; kind: TravelItemKind; description: string; km: number | null; vehicleName: string | null; vehicleKind: string | null; grossCents: number; reimburseCents: number; vatRatePct: string; breakfast: boolean; lunch: boolean; dinner: boolean; documents: { id: string }[] }[];
  totals: { reimburseCents: number; grossCents: number; netCents: number };
}

export function TravelReceiptsPage() {
  const { ids } = useSearch({ strict: false }) as { ids?: string };
  const data = useQuery({ queryKey: ['travel-receipts', ids], queryFn: () => api<{ tenant: string; today: string; reports: ReceiptReport[] }>(`/travel/receipts?ids=${ids ?? ''}`), enabled: !!ids });
  const d = data.data;
  // je Mitarbeiter ein Abrechnungsbeleg (mehrere Reisen untereinander)
  const groups = useMemo(() => {
    const m = new Map<string, ReceiptReport[]>();
    for (const r of d?.reports ?? []) m.set(r.employee.shortcode, [...(m.get(r.employee.shortcode) ?? []), r]);
    return [...m.values()];
  }, [d]);
  return (
    <PageBody className="max-w-4xl">
      <div className="flex justify-end print:hidden">
        <Button size="sm" variant="outline" onClick={() => window.print()}><PrinterIcon /> Drucken / als PDF speichern</Button>
      </div>
      <FormError error={data.error} />
      {groups.map((g) => {
        const e = g[0]!.employee;
        const total = g.reduce((s, r) => s + r.totals.reimburseCents, 0);
        return (
          <article key={e.shortcode} className="space-y-4 rounded-md border bg-card p-6 text-sm print:break-after-page print:border-0 print:p-0">
            <header className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold">Reisekostenabrechnung</h2>
                <p>{e.name}{e.personnelNo ? ` · Personalnummer ${e.personnelNo}` : ''}</p>
              </div>
              <p className="text-right text-muted-foreground">{d!.tenant}<br />erstellt am {fmtDate(d!.today)}</p>
            </header>
            {g.map((r) => (
              <section key={r.report.id} className="space-y-2 break-inside-avoid">
                <h3 className="font-semibold">
                  {r.report.title} <span className="font-normal text-muted-foreground">· {r.report.receiptNo}</span>
                </h3>
                <p className="text-muted-foreground">
                  {r.report.kind === 'month' ? `Monat ${r.report.month!.slice(5, 7)}/${r.report.month!.slice(0, 4)}` : `${fmtDate(r.report.departureAt!.slice(0, 10))} ${r.report.departureAt!.slice(11, 16)} – ${fmtDate(r.report.returnAt!.slice(0, 10))} ${r.report.returnAt!.slice(11, 16)}`}
                  {r.report.destination && ` · ${r.report.destination}`}
                  {r.report.kind === 'trip' && ` (${r.report.country})`}
                  {r.report.center && ` · ${r.report.center}`}
                  {` · ${r.report.statusLabel}`}
                  {r.report.approvedByName && ` (${r.report.approvedByName}${r.report.approvedAt ? `, ${fmtDate(r.report.approvedAt.slice(0, 10))}` : ''})`}
                </p>
                <Table>
                  <thead><tr><Th>Datum</Th><Th>Art</Th><Th>Beschreibung</Th><Th num>Beleg</Th><Th num>Betrag</Th><Th num>Erstattung</Th></tr></thead>
                  <tbody>
                    {r.items.map((i) => (
                      <Tr key={i.id}>
                        <Td className="num">{fmtDate(i.date)}</Td>
                        <Td>{TRAVEL_ITEM_KIND_LABELS[i.kind]}</Td>
                        <Td>
                          {i.kind === 'per_diem'
                            ? [i.description, (i.breakfast || i.lunch || i.dinner) && `gestellt: ${[i.breakfast && 'Frühstück', i.lunch && 'Mittag', i.dinner && 'Abend'].filter(Boolean).join(', ')}`].filter(Boolean).join(' · ')
                            : [i.description, i.kind === 'km' && `${i.km ?? 0} km, ${i.vehicleName ?? ''}${i.vehicleKind === 'company' ? ' (Firmenwagen)' : ''}`, Number(i.vatRatePct) > 0 && `USt ${Number(i.vatRatePct).toLocaleString('de-DE')} %`].filter(Boolean).join(' · ')}
                        </Td>
                        <Td num>{i.documents.length || '—'}</Td>
                        <Td num><span className="num">{fmtEuro(i.grossCents)}</span></Td>
                        <Td num><span className="num">{fmtEuro(i.reimburseCents)}</span></Td>
                      </Tr>
                    ))}
                  </tbody>
                  <tfoot><tr className="font-semibold"><Td colSpan={5}>Summe {r.report.receiptNo}</Td><Td num><span className="num">{fmtEuro(r.totals.reimburseCents)}</span></Td></tr></tfoot>
                </Table>
              </section>
            ))}
            <p className="flex justify-between border-t pt-2 text-base font-semibold"><span>Erstattungsbetrag gesamt</span><span className="num">{fmtEuro(total)}</span></p>
            <div className="grid grid-cols-2 gap-8 pt-10 text-xs text-muted-foreground">
              <p className="border-t pt-1">Datum, Unterschrift Mitarbeiter</p>
              <p className="border-t pt-1">Datum, Unterschrift sachlich/rechnerisch geprüft</p>
            </div>
          </article>
        );
      })}
    </PageBody>
  );
}
