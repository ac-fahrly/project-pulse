/**
 * 7.3 Offene Posten und Zahlungseingang: offene Forderungen mit Fälligkeit und Mahnstand, Zahlung erfassen und zuordnen
 * (Teilzahlung, Skonto, Sicherheitseinbehalt), Zahlungen des Jahres, Kontostände je Bankkonto (Startwert 9.4).
 * Bankimport CAMT.053 mit automatischem Abgleich folgt in Phase 8. Spec-Update 3b: Rechnungsstatus (Mahnstufe, Inkasso,
 * Zahlungsausfall), Statusfilter, Spaltenauswahl, Gruppierung, Export; Zahlung mit Belegnummer und Bemerkungen.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { DownloadIcon, Trash2Icon } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { centsToInput, fmtDate, fmtEuro, parseEuro, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import type { OpenItem } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';

const KEYS = [['open-items'], ['payments'], ['invoices'], ['dunning'], ['controlling'], ['target-control'], ['dashboard'], ['liquidity'], ['bank-balances']];

type Col = 'client' | 'gross' | 'paid' | 'dunning' | 'status';
const COL_LABELS: Record<Col, string> = { client: 'Auftraggeber', gross: 'Brutto', paid: 'bezahlt', dunning: 'Mahnstand', status: 'Status' };
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

function loadCols(): Col[] {
  try {
    const v = JSON.parse(localStorage.getItem('open-items-cols') ?? 'null') as Col[] | null;
    if (Array.isArray(v)) return v;
  } catch {
    /* Ansicht ohne gespeicherte Spalten */
  }
  return ['client', 'gross', 'paid', 'dunning', 'status'];
}

export function OpenItemsPage() {
  const data = useQuery(q.openItems);
  const [payFor, setPayFor] = useState<OpenItem | null>(null);
  const [status, setStatus] = useState('');
  const [group, setGroup] = useState<'none' | 'client' | 'project'>('none');
  const [cols, setColsState] = useState<Col[]>(loadCols);
  const setCols = (c: Col[]) => {
    setColsState(c);
    try {
      localStorage.setItem('open-items-cols', JSON.stringify(c));
    } catch {
      /* ohne Speicher */
    }
  };
  const all = useMemo(() => data.data?.items ?? [], [data.data]);
  const statuses = useMemo(() => [...new Map(all.filter((i) => i.docStatus).map((i) => [i.docStatus!, i.docStatusLabel!])).entries()], [all]);
  const items = all.filter((i) => !status || i.docStatus === status);
  const groups: (readonly [string, OpenItem[]])[] = (() => {
    if (group === 'none') return [['', items] as const];
    const m = new Map<string, OpenItem[]>();
    for (const i of items) {
      const k = group === 'client' ? (i.client ?? '—') : i.project;
      m.set(k, [...(m.get(k) ?? []), i]);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  })();
  const show = (c: Col) => cols.includes(c);
  const exportCsv = () => {
    const header = ['Rechnung', 'Rechnungsdatum', 'fällig', 'Tage überfällig', 'Projekt', 'Auftraggeber', 'Brutto', 'Zahlbetrag', 'bezahlt', 'darin USt', 'Ausfall', 'offen', 'Mahnstufe', 'Status'];
    const lines = items.map((i) => [i.number, i.invoiceDate, i.dueDate ?? '', i.daysOverdue, i.project, i.client ?? '', (i.grossCents / 100).toFixed(2).replace('.', ','), (i.payableCents / 100).toFixed(2).replace('.', ','), ((i.paidCents + i.differenceCents) / 100).toFixed(2).replace('.', ','), (i.paidVatCents / 100).toFixed(2).replace('.', ','), (i.writeOffCents / 100).toFixed(2).replace('.', ','), (i.openCents / 100).toFixed(2).replace('.', ','), i.dunningLevel, i.docStatusLabel ?? '']);
    const blob = new Blob(['\ufeff' + [header, ...lines].map((l) => l.map(csvCell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `offene-posten-${today()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const total = items.reduce((s, i) => s + i.openCents, 0);
  const overdue = items.filter((i) => i.overdue).reduce((s, i) => s + i.openCents, 0);
  return (
    <PageBody className="max-w-7xl">
      <FormError error={data.error} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Offene Posten" value={fmtEuro(total)} />
        <Tile label="davon überfällig" value={fmtEuro(overdue)} warn={overdue > 0} />
        <Tile label="Rechnungen offen" value={String(items.length)} />
        <Tile label="Zahlungsstand (letzter Kontostand)" value={fmtDate(data.data?.lastBalanceDate)} />
      </div>
      <Section
        title="Offene Posten (7.3)"
        actions={
          <Button size="sm" variant="outline" disabled={!items.length} onClick={exportCsv}>
            <DownloadIcon /> Export (CSV)
          </Button>
        }
      >
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Status">
            {(id) => (
              <Select id={id} className="h-8" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">alle</option>
                {statuses.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Gruppierung">
            {(id) => (
              <Select id={id} className="h-8" value={group} onChange={(e) => setGroup(e.target.value as typeof group)}>
                <option value="none">keine</option>
                <option value="client">nach Auftraggeber</option>
                <option value="project">nach Projekt</option>
              </Select>
            )}
          </Field>
          <div className="flex flex-wrap gap-3 pb-1" role="group" aria-label="Spalten">
            {(Object.keys(COL_LABELS) as Col[]).map((c) => (
              <Checkbox key={c} className="text-xs" label={COL_LABELS[c]} checked={show(c)} onChange={(e) => setCols(e.target.checked ? [...cols, c] : cols.filter((x) => x !== c))} />
            ))}
          </div>
        </div>
        {items.length === 0 ? (
          <EmptyState>Keine offenen Posten.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Rechnung</Th>
                <Th>fällig</Th>
                <Th>Projekt</Th>
                {show('client') && <Th className="hidden lg:table-cell">Auftraggeber</Th>}
                {show('gross') && <Th num className="hidden xl:table-cell">Brutto</Th>}
                {show('paid') && <Th num className="hidden xl:table-cell">bezahlt</Th>}
                <Th num>offen</Th>
                {show('dunning') && <Th>Mahnstand</Th>}
                {show('status') && <Th>Status</Th>}
                <Th className="w-36" />
              </tr>
            </thead>
            <tbody>
              {groups.map(([g, rows]) => (
                <Fragment key={g || 'all'}>
                  {group !== 'none' && (
                    <tr className="bg-muted/40">
                      <Td colSpan={3} className="font-medium">{g}</Td>
                      {show('client') && <Td className="hidden lg:table-cell" />}
                      {show('gross') && <Td className="hidden xl:table-cell" />}
                      {show('paid') && <Td className="hidden xl:table-cell" />}
                      <Td num className="font-medium">{fmtEuro(rows.reduce((s, i) => s + i.openCents, 0))}</Td>
                      {show('dunning') && <Td />}
                      {show('status') && <Td />}
                      <Td />
                    </tr>
                  )}
              {rows.map((i) => (
                <Tr key={i.id}>
                  <Td className="num whitespace-nowrap"><Link to="/abrechnung/rechnungen/$invoiceId" params={{ invoiceId: i.id }} className="hover:underline">{i.number}</Link></Td>
                  <Td className={cn('num whitespace-nowrap', i.overdue && 'font-medium text-red-700 dark:text-red-400')}>{fmtDate(i.dueDate)}{i.overdue && ` (${i.daysOverdue} T.)`}</Td>
                  <Td className="max-w-56 truncate" title={`${i.project} · ${i.client ?? ''}`}>{i.project}</Td>
                  {show('client') && <Td className="hidden max-w-48 truncate lg:table-cell">{i.client ?? '—'}</Td>}
                  {show('gross') && <Td num className="hidden xl:table-cell">{fmtEuro(i.grossCents)}</Td>}
                  {show('paid') && <Td num className="hidden xl:table-cell" title={i.paidVatCents ? `darin USt ${fmtEuro(i.paidVatCents)}` : undefined}>{fmtEuro(i.paidCents + i.differenceCents)}</Td>}
                  <Td num className="font-medium">{fmtEuro(i.openCents)}</Td>
                  {show('dunning') && <Td className="text-xs">{i.blocked ? 'Mahnsperre' : i.dunningLevel ? `Stufe ${i.dunningLevel}` : '—'}</Td>}
                  {show('status') && <Td className="text-xs">{i.docStatusLabel}</Td>}
                  <Td className="text-right">{data.data?.canManage && <Button size="sm" variant="outline" onClick={() => setPayFor(i)}>Zahlung erfassen</Button>}</Td>
                </Tr>
              ))}
                </Fragment>
              ))}
            </tbody>
          </Table>
        )}
      </Section>
      {data.data?.canManage && (
        <>
          <Payments />
          <Balances />
        </>
      )}
      {payFor && <PaymentDialog item={payFor} onClose={() => setPayFor(null)} />}
    </PageBody>
  );
}

function Tile({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className={cn('rounded-md border bg-card px-3 py-2', warn && 'border-red-500/50')}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="num text-lg font-semibold">{value}</p>
    </div>
  );
}

function PaymentDialog({ item, onClose }: { item: OpenItem; onClose: () => void }) {
  const balances = useQuery(q.bankBalances);
  const [d, setD] = useState({ date: today(), amount: centsToInput(item.openCents), difference: '', reason: '', reference: item.number, bankAccountId: '', receiptNo: '', internalNote: '', printNote: '' });
  const [error, setError] = useState<string | null>(null);
  const save = useApiMutation(() => {
    const amount = parseEuro(d.amount) ?? 0;
    const diff = d.difference.trim() ? (parseEuro(d.difference) ?? 0) : 0;
    return {
      path: '/payments',
      method: 'POST',
      body: {
        date: d.date,
        amountCents: amount,
        bankAccountId: d.bankAccountId || (balances.data?.accounts.find((a) => a.isDefault)?.id ?? null),
        payerAddressId: item.clientAddressId,
        reference: d.reference || null,
        receiptNo: d.receiptNo || null,
        internalNote: d.internalNote || null,
        printNote: d.printNote || null,
        allocations: [{ invoiceId: item.id, amountCents: amount, differenceCents: diff, differenceReason: diff ? d.reason || null : null }],
      },
    };
  }, KEYS);
  const amount = parseEuro(d.amount) ?? 0;
  const diff = d.difference.trim() ? (parseEuro(d.difference) ?? 0) : 0;
  const rest = item.openCents - amount - diff;
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Zahlung zu ${item.number}`}
      description={`offen ${fmtEuro(item.openCents)} · ${item.client ?? ''}`}
      pending={save.isPending}
      error={error ?? save.error}
      onSubmit={() => {
        setError(null);
        if (parseEuro(d.amount) === null) return setError('Ungültiger Betrag.');
        if (diff && !d.reason) return setError('Bitte einen Grund für die Differenz wählen.');
        save.mutate(undefined, { onSuccess: onClose });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Zahlungsdatum">{(id) => <Input id={id} type="date" required value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} />}</Field>
        <Field label="Betrag">{(id) => <Input id={id} className="num" inputMode="decimal" required value={d.amount} onChange={(e) => setD({ ...d, amount: e.target.value })} />}</Field>
        <Field label="Differenz ausbuchen" hint="z. B. Skonto oder Sicherheitseinbehalt; leer = Rest bleibt offen">
          {(id) => <Input id={id} className="num" inputMode="decimal" value={d.difference} onChange={(e) => setD({ ...d, difference: e.target.value })} />}
        </Field>
        <Field label="Grund der Differenz">
          {(id) => (
            <Select id={id} value={d.reason} onChange={(e) => setD({ ...d, reason: e.target.value })}>
              <option value="">—</option>
              <option value="skonto">Skonto</option>
              <option value="retention">Sicherheitseinbehalt</option>
              <option value="other">sonstige Differenz</option>
            </Select>
          )}
        </Field>
        <Field label="Bankkonto">
          {(id) => (
            <Select id={id} value={d.bankAccountId} onChange={(e) => setD({ ...d, bankAccountId: e.target.value })}>
              <option value="">Standardkonto</option>
              {balances.data?.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Verwendungszweck">{(id) => <Input id={id} value={d.reference} onChange={(e) => setD({ ...d, reference: e.target.value })} />}</Field>
        <Field label="Belegnummer" hint="z. B. Kontoauszug">{(id) => <Input id={id} value={d.receiptNo} onChange={(e) => setD({ ...d, receiptNo: e.target.value })} />}</Field>
        <Field label="Bemerkung (druckbar)">{(id) => <Input id={id} value={d.printNote} onChange={(e) => setD({ ...d, printNote: e.target.value })} />}</Field>
        <Field label="Bemerkung (intern)" className="sm:col-span-2">{(id) => <Input id={id} value={d.internalNote} onChange={(e) => setD({ ...d, internalNote: e.target.value })} />}</Field>
      </div>
      <p className="text-sm">danach offen: <span className={cn('num font-medium', rest < 0 && 'text-destructive')}>{fmtEuro(rest)}</span>{rest > 0 && ' (Teilzahlung)'}</p>
    </FormDialog>
  );
}

function Payments() {
  const [year, setYear] = useState(new Date().getFullYear());
  const data = useQuery(q.payments(year));
  const del = useApiMutation((id: string) => ({ path: `/payments/${id}`, method: 'DELETE' }), KEYS);
  return (
    <Section
      title="Zahlungseingänge"
      actions={
        <Select className="h-8 w-auto" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Jahr">
          {[year - 1, year, year + 1].map((y) => <option key={y} value={y}>{y}</option>)}
        </Select>
      }
    >
      <FormError error={del.error} />
      {(data.data ?? []).length === 0 ? (
        <EmptyState>Keine Zahlungen im Jahr.</EmptyState>
      ) : (
        <Table>
          <thead><tr><Th>Datum</Th><Th>Beleg</Th><Th>Zahler</Th><Th>Zuordnung</Th><Th className="hidden md:table-cell">Verwendungszweck</Th><Th num>Betrag</Th><Th className="w-10" /></tr></thead>
          <tbody>
            {data.data!.map((p) => (
              <Tr key={p.id}>
                <Td className="num">{fmtDate(p.date)}</Td>
                <Td className="num">{p.receiptNo ?? '—'}</Td>
                <Td>{p.payer ?? '—'}</Td>
                <Td className="text-xs">{p.allocations.map((a) => `${a.number}: ${fmtEuro(a.amountCents)}${a.differenceCents ? ` + ${fmtEuro(a.differenceCents)} ${a.differenceLabel}` : ''}`).join('; ') || 'nicht zugeordnet'}</Td>
                <Td className="hidden text-muted-foreground md:table-cell">{p.reference ?? '—'}</Td>
                <Td num>{fmtEuro(p.amountCents)}</Td>
                <Td>{p.source === 'manual' && <Button size="icon-sm" variant="ghost" aria-label="Zahlung löschen" onClick={() => del.mutate(p.id)}><Trash2Icon /></Button>}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </Section>
  );
}

function Balances() {
  const data = useQuery(q.bankBalances);
  const [d, setD] = useState<{ accountId: string; date: string; balance: string } | null>(null);
  const save = useApiMutation(() => ({ path: '/bank-balances', method: 'POST', body: { bankAccountId: d!.accountId, date: d!.date, balanceCents: parseEuro(d!.balance.replace('-', '')) === null ? 0 : (d!.balance.trim().startsWith('-') ? -1 : 1) * (parseEuro(d!.balance.replace('-', '')) ?? 0) } }), KEYS);
  return (
    <Section title="Kontostände (Startwert des Liquiditätsplans, 9.4)">
      <Table>
        <thead><tr><Th>Konto</Th><Th>IBAN</Th><Th>Stand vom</Th><Th num>Kontostand</Th><Th className="w-40" /></tr></thead>
        <tbody>
          {data.data?.accounts.map((a) => (
            <Tr key={a.id}>
              <Td>{a.name}</Td>
              <Td className="num text-xs">{a.iban}</Td>
              <Td className="num">{fmtDate(a.latest?.date)}</Td>
              <Td num>{fmtEuro(a.latest?.balanceCents ?? null)}</Td>
              <Td className="text-right"><Button size="sm" variant="outline" onClick={() => setD({ accountId: a.id, date: today(), balance: '' })}>Kontostand erfassen</Button></Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      <p className="text-xs text-muted-foreground">Vor dem Mahnen muss der Zahlungsstand aktuell sein (Kontostand der letzten 7 Tage), damit keine bezahlten Rechnungen gemahnt werden. Mit dem CAMT-Import (Phase 8) kommt der Stand aus dem Kontoauszug.</p>
      {d && (
        <FormDialog open onOpenChange={(o) => !o && setD(null)} title="Kontostand erfassen" pending={save.isPending} error={save.error} onSubmit={() => save.mutate(undefined, { onSuccess: () => setD(null) })}>
          <Field label="Datum">{(id) => <Input id={id} type="date" required value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} />}</Field>
          <Field label="Kontostand">{(id) => <Input id={id} className="num" inputMode="decimal" required value={d.balance} onChange={(e) => setD({ ...d, balance: e.target.value })} />}</Field>
        </FormDialog>
      )}
    </Section>
  );
}
