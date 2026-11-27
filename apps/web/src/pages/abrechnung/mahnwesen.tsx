/**
 * 7.4 Mahnwesen: Mahnvorschlag (fällige offene Posten nach Zahlungsziel und Stufenabstand), gesammelt erzeugen;
 * Gebühren, Verzugszinsen nach § 288 BGB und Pauschale; Mahnsperren mit Grund und Ablauf; Historie mit Druckansicht.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { fmtDate, fmtEuro } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { PageBody } from '@/pages/page-body';

const KEYS = [['dunning'], ['open-items'], ['invoices'], ['controlling']];

export function DunningPage() {
  const qc = useQueryClient();
  const proposal = useQuery(q.dunningProposal);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // 7.4 offene Rechnungen eines Ansatzes (Projekt + Rechnungsfolge) gemeinsam mahnen: eine Mahnnummer, ein Schreiben
  const [joint, setJoint] = useState(true);
  const rows = proposal.data?.rows ?? [];
  const due = rows.filter((r) => r.next && !r.blocked);
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/dunning', { method: 'POST', body: { invoiceIds: [...selected], joint } });
      setSelected(new Set());
      await Promise.all(KEYS.map((k) => qc.invalidateQueries({ queryKey: k })));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <PageBody className="max-w-7xl">
      <FormError error={proposal.error} />
      <Section
        title="Mahnvorschlag (7.4)"
        actions={
          <div className="flex items-center gap-3">
            <Checkbox className="text-xs" label="je Ansatz gemeinsam mahnen" checked={joint} onChange={(e) => setJoint(e.target.checked)} />
            <Button size="sm" disabled={selected.size === 0 || busy || !proposal.data?.paymentsCurrent} onClick={() => void create()}>Mahnungen erzeugen ({selected.size})</Button>
          </div>
        }
      >
        {proposal.data?.baseRateMissing && (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            Der Basiszinssatz ab {fmtDate(proposal.data.halfYear)} fehlt. Regel: Die Verwaltung pflegt ihn jedes Halbjahr (Abschnitt „Basiszinssatz“ unten).
            Ohne ihn sind nur Zahlungserinnerungen möglich, keine Mahnungen mit Verzugszinsen.
          </p>
        )}
        {proposal.data && !proposal.data.paymentsCurrent && (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            Zahlungsstand vom {fmtDate(proposal.data.lastBalanceDate)}: Bitte zuerst die Zahlungseingänge erfassen und den aktuellen Kontostand eintragen (<Link to="/abrechnung/offene-posten" className="underline">Offene Posten</Link>),
            damit keine bezahlten Rechnungen gemahnt werden.
          </p>
        )}
        <FormError error={error} />
        {rows.length === 0 ? (
          <EmptyState>Keine überfälligen Rechnungen.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th className="w-8">
                  <input type="checkbox" aria-label="alle fälligen wählen" className="size-4 accent-[var(--primary)]" checked={due.length > 0 && due.every((r) => selected.has(r.invoiceId))} onChange={(e) => setSelected(e.target.checked ? new Set(due.map((r) => r.invoiceId)) : new Set())} />
                </Th>
                <Th>Rechnung</Th>
                <Th>Auftraggeber</Th>
                <Th>fällig seit</Th>
                <Th num>offen</Th>
                <Th>bisher</Th>
                <Th>nächste Stufe</Th>
                <Th num>Gebühr</Th>
                <Th num>Zinsen</Th>
                <Th num>Pauschale</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <Tr key={r.invoiceId} className={!r.next || r.blocked ? 'text-muted-foreground' : ''}>
                  <Td>
                    {r.next && !r.blocked && (
                      <input
                        type="checkbox"
                        aria-label={`${r.number} mahnen`}
                        className="size-4 accent-[var(--primary)]"
                        checked={selected.has(r.invoiceId)}
                        onChange={(e) => {
                          const n = new Set(selected);
                          if (e.target.checked) n.add(r.invoiceId);
                          else n.delete(r.invoiceId);
                          setSelected(n);
                        }}
                      />
                    )}
                  </Td>
                  <Td className="num"><Link to="/abrechnung/rechnungen/$invoiceId" params={{ invoiceId: r.invoiceId }} className="hover:underline">{r.number}</Link></Td>
                  <Td className="max-w-48 truncate">{r.client ?? '—'}{r.consumer && <span className="ml-1 text-xs">(Verbraucher)</span>}</Td>
                  <Td className="num whitespace-nowrap">{fmtDate(r.dueDate)} ({r.daysOverdue} T.)</Td>
                  <Td num>{fmtEuro(r.openCents)}</Td>
                  <Td className="text-xs">{r.currentLevel ? `Stufe ${r.currentLevel}, ${fmtDate(r.lastDunningDate)}` : '—'}</Td>
                  <Td className="text-xs">{r.blocked ? 'Mahnsperre' : (r.next?.label ?? 'noch nicht fällig')}</Td>
                  <Td num>{r.next ? fmtEuro(r.next.feeCents) : ''}</Td>
                  <Td num>{r.next ? fmtEuro(r.next.interestCents) : ''}</Td>
                  <Td num>{r.next ? fmtEuro(r.next.flatFeeCents) : ''}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
        <p className="text-xs text-muted-foreground">
          Stufen: Zahlungserinnerung (ohne Gebühr und Zinsen, Vorschlag 5 Tage nach Fälligkeit), 1. Mahnung, 2. Mahnung, letzte Mahnung; Abstände und Gebühren unter Einstellungen → Einrichtung.
          Ab der 1. Mahnung Verzugszinsen nach § 288 BGB (Unternehmen 9, Verbraucher 5 Prozentpunkte über dem Basiszinssatz) und bei Unternehmen einmalig 40 € Pauschale.
          Mahnungen sind wie Rechnungen gesperrt (GoBD). Versand per Mail folgt später.
        </p>
      </Section>
      <History />
      <Blocks />
      <BaseRates />
    </PageBody>
  );
}

function History() {
  const data = useQuery(q.dunnings);
  return (
    <Section title="Mahnhistorie">
      {(data.data ?? []).length === 0 ? (
        <EmptyState>Noch keine Mahnungen.</EmptyState>
      ) : (
        <Table>
          <thead><tr><Th>Datum</Th><Th>Mahnnummer</Th><Th>Stufe</Th><Th>Rechnung</Th><Th className="hidden md:table-cell">Projekt</Th><Th num>offen</Th><Th num>Gebühr + Zinsen</Th><Th /></tr></thead>
          <tbody>
            {data.data!.map((d) => (
              <Tr key={d.id}>
                <Td className="num">{fmtDate(d.date)}</Td>
                <Td className="num">{d.number ?? '—'}</Td>
                <Td>{d.label}</Td>
                <Td className="num"><Link to="/abrechnung/rechnungen/$invoiceId" params={{ invoiceId: d.invoiceId }} className="hover:underline">{d.invoiceNumber}</Link></Td>
                <Td className="hidden max-w-56 truncate md:table-cell">{d.project}</Td>
                <Td num>{fmtEuro(d.openCents)}</Td>
                <Td num>{fmtEuro(d.feeCents + d.interestCents + d.flatFeeCents)}</Td>
                <Td className="text-right"><Link to="/abrechnung/mahnwesen/$dunningId/druck" params={{ dunningId: d.id }} className="text-sm text-primary hover:underline">Druckansicht</Link></Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </Section>
  );
}

function Blocks() {
  const blocks = useQuery(q.dunningBlocks);
  const open = useQuery(q.openItems);
  const addresses = useQuery(q.addresses);
  const [d, setD] = useState<{ target: string; reason: string; until: string } | null>(null);
  const save = useApiMutation(() => {
    const [kind, id] = d!.target.split(':');
    return { path: '/dunning-blocks', method: 'POST', body: { invoiceId: kind === 'i' ? id : null, addressId: kind === 'a' ? id : null, reason: d!.reason, until: d!.until || null } };
  }, KEYS);
  const del = useApiMutation((id: string) => ({ path: `/dunning-blocks/${id}`, method: 'DELETE' }), KEYS);
  return (
    <Section title="Mahnsperren" actions={<Button size="sm" variant="outline" onClick={() => setD({ target: '', reason: '', until: '' })}>Mahnsperre anlegen</Button>}>
      <FormError error={del.error} />
      {(blocks.data ?? []).length === 0 ? (
        <EmptyState>Keine Mahnsperren.</EmptyState>
      ) : (
        <Table>
          <thead><tr><Th>gilt für</Th><Th>Grund</Th><Th>bis</Th><Th className="w-10" /></tr></thead>
          <tbody>
            {blocks.data!.map((b) => (
              <Tr key={b.id}>
                <Td>{b.number ? `Rechnung ${b.number}` : `Auftraggeber ${b.client}`}</Td>
                <Td>{b.reason}</Td>
                <Td className="num">{b.until ? fmtDate(b.until) : 'unbefristet'}</Td>
                <Td><Button size="icon-sm" variant="ghost" aria-label="Mahnsperre aufheben" onClick={() => del.mutate(b.id)}><Trash2Icon /></Button></Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {d && (
        <FormDialog open onOpenChange={(o) => !o && setD(null)} title="Mahnsperre" description="z. B. bei Klärung oder öffentlichem Auftraggeber mit eigenem Prüfverfahren." pending={save.isPending} error={save.error} onSubmit={() => save.mutate(undefined, { onSuccess: () => setD(null) })}>
          <Field label="gilt für">
            {(id) => (
              <Select id={id} required value={d.target} onChange={(e) => setD({ ...d, target: e.target.value })}>
                <option value="">bitte wählen</option>
                <optgroup label="Rechnung">
                  {open.data?.items.map((i) => <option key={i.id} value={`i:${i.id}`}>{i.number} · {i.client}</option>)}
                </optgroup>
                <optgroup label="Auftraggeber">
                  {addresses.data?.filter((a) => a.roles.includes('client')).map((a) => <option key={a.id} value={`a:${a.id}`}>{a.name}</option>)}
                </optgroup>
              </Select>
            )}
          </Field>
          <Field label="Grund">{(id) => <Input id={id} required value={d.reason} onChange={(e) => setD({ ...d, reason: e.target.value })} />}</Field>
          <Field label="bis (leer = unbefristet)">{(id) => <Input id={id} type="date" value={d.until} onChange={(e) => setD({ ...d, until: e.target.value })} />}</Field>
        </FormDialog>
      )}
    </Section>
  );
}

/** 7.4 Basiszinssatz (§ 247 BGB) je Mandant – Regel: die Verwaltung pflegt ihn jedes Halbjahr (1.1. und 1.7.). */
function BaseRates() {
  const data = useQuery(q.interestRates);
  const d = data.data;
  const [form, setForm] = useState<{ validFrom: string; ratePct: string } | null>(null);
  const save = useApiMutation(() => ({ path: '/interest-rates', method: 'PUT', body: form! }), KEYS);
  if (!d) return null;
  const year = Number(d.halfYear.slice(0, 4));
  const options = [`${year}-01-01`, `${year}-07-01`, `${year + 1}-01-01`];
  return (
    <Section
      title="Basiszinssatz (§ 247 BGB)"
      actions={d.canEdit && <Button size="sm" variant="outline" onClick={() => setForm({ validFrom: d.halfYear, ratePct: '' })}>Satz eintragen</Button>}
    >
      <p className="text-sm text-muted-foreground">
        Regel: Die Verwaltung trägt den von der Deutschen Bundesbank veröffentlichten Satz jedes Halbjahr ein (gilt ab 1.1. bzw. 1.7.).
        {d.missing ? ` Für das laufende Halbjahr (ab ${fmtDate(d.halfYear)}) fehlt er noch.` : ` Das laufende Halbjahr (ab ${fmtDate(d.halfYear)}) ist gepflegt.`}
      </p>
      <Table>
        <thead><tr><Th>gilt ab</Th><Th num>Basiszinssatz</Th><Th num>Unternehmen (+ 9 Punkte)</Th><Th num>Verbraucher (+ 5 Punkte)</Th><Th>gepflegt am</Th></tr></thead>
        <tbody>
          {d.rates.map((r) => (
            <Tr key={r.validFrom}>
              <Td className="num">{fmtDate(r.validFrom)}</Td>
              <Td num>{Number(r.ratePct).toLocaleString('de-DE', { minimumFractionDigits: 2 })} %</Td>
              <Td num>{(Number(r.ratePct) + 9).toLocaleString('de-DE', { minimumFractionDigits: 2 })} %</Td>
              <Td num>{(Number(r.ratePct) + 5).toLocaleString('de-DE', { minimumFractionDigits: 2 })} %</Td>
              <Td className="num text-muted-foreground">{fmtDate(r.updatedAt)}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      {form && (
        <FormDialog open onOpenChange={(o) => !o && setForm(null)} title="Basiszinssatz eintragen" description="Bekanntgabe der Deutschen Bundesbank zum 1.1. bzw. 1.7." pending={save.isPending} error={save.error} onSubmit={() => save.mutate(undefined, { onSuccess: () => setForm(null) })}>
          <Field label="gilt ab">
            {(id) => (
              <Select id={id} value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })}>
                {options.map((o) => <option key={o} value={o}>{fmtDate(o)}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Basiszinssatz in %" hint="z. B. 1,27 oder −0,88">{(id) => <Input id={id} className="num" inputMode="decimal" required value={form.ratePct} onChange={(e) => setForm({ ...form, ratePct: e.target.value.replace('−', '-') })} />}</Field>
        </FormDialog>
      )}
    </Section>
  );
}
