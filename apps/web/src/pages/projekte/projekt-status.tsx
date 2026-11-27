/** 4.3 Status mit Datum (Statushistorie, Beauftragung) und 5.5 Fortschritt als Historie. */
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Fragment, useMemo, useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, Field, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { fmtDate, fmtEuro, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { useMe } from '@/lib/session';
import { REJECTION_LABELS, STATUS_LABELS, type ProjectDetail, type ProjectStatus } from '@/lib/types';
import { ClosingChecks } from './projekt-controlling';
import { invalidateProject } from './projekt-detail';

const MODE_LABELS = {
  phase_fee_weighted: 'je Phase, gewichtet nach Honorar',
  phase_custom_weighted: 'je Phase, eigene Gewichtung',
  total: 'Gesamtwert',
} as const;

export function StatusTab({ p }: { p: ProjectDetail }) {
  const isOffer = p.status === 'offer_preparation' || p.status === 'offer_submitted';
  return (
    <div className="grid gap-8 xl:grid-cols-2">
      <StatusSection p={p} />
      <ProgressSection p={p} />
      {isOffer && <OfferSection p={p} />}
    </div>
  );
}

/** 4.2.3 Angebotsverfolgung: Wiedervorlage, Zuständiger, erwarteter Entscheidungsmonat, Auftragswahrscheinlichkeit. */
function OfferSection({ p }: { p: ProjectDetail }) {
  const offers = useQuery(q.offers);
  const lookups = useQuery(q.projectLookups);
  const o = offers.data?.offers.find((x) => x.projectId === p.id);
  const [d, setD] = useState<{ probabilityPct: string; followUpDate: string; responsibleEmployeeId: string; expectedDecisionMonth: string; note: string } | null>(null);
  const cur = d ?? (o ? {
    probabilityPct: o.probabilityIsProposal ? '' : Number(o.probabilityPct).toLocaleString('de-DE'),
    followUpDate: o.followUpDate ?? '',
    responsibleEmployeeId: o.responsibleEmployeeId ?? '',
    expectedDecisionMonth: o.expectedDecisionMonth?.slice(0, 7) ?? '',
    note: o.note ?? '',
  } : null);
  const save = useApiMutation(() => ({
    path: `/projects/${p.id}/offer-tracking`,
    method: 'PUT',
    body: {
      probabilityPct: cur!.probabilityPct.trim() === '' ? null : Number(cur!.probabilityPct.replace(',', '.')),
      followUpDate: cur!.followUpDate || null,
      responsibleEmployeeId: cur!.responsibleEmployeeId || null,
      expectedDecisionMonth: cur!.expectedDecisionMonth ? `${cur!.expectedDecisionMonth}-01` : null,
      note: cur!.note || null,
    },
  }), [['offers'], ['target-control'], ['dashboard']]);
  if (!o || !cur) return null;
  const edit = p.access.canEdit;
  return (
    <Section title="Angebotsverfolgung (4.2.3)">
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => setD(null) }); }}>
        <Field label="Auftragswahrscheinlichkeit in %" hint={o.probabilityIsProposal ? `Vorschlag je Status: ${Number(o.probabilityPct).toLocaleString('de-DE')} %` : undefined}>
          {(id) => <Input id={id} className="num" inputMode="decimal" disabled={!edit} placeholder={Number(o.probabilityPct).toLocaleString('de-DE')} value={cur.probabilityPct} onChange={(e) => setD({ ...cur, probabilityPct: e.target.value })} />}
        </Field>
        <Field label="Wiedervorlage">{(id) => <Input id={id} type="date" disabled={!edit} value={cur.followUpDate} onChange={(e) => setD({ ...cur, followUpDate: e.target.value })} />}</Field>
        <Field label="Zuständig" hint={!cur.responsibleEmployeeId ? 'ohne Angabe: Projektleiter' : undefined}>
          {(id) => (
            <Select id={id} disabled={!edit} value={cur.responsibleEmployeeId} onChange={(e) => setD({ ...cur, responsibleEmployeeId: e.target.value })}>
              <option value="">Projektleiter</option>
              {lookups.data?.employees.map((e) => <option key={e.id} value={e.id}>{e.shortcode} – {e.name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Erwartete Entscheidung (Monat)">{(id) => <Input id={id} type="month" disabled={!edit} value={cur.expectedDecisionMonth} onChange={(e) => setD({ ...cur, expectedDecisionMonth: e.target.value })} />}</Field>
        <Field label="Notiz" className="sm:col-span-2">{(id) => <Input id={id} disabled={!edit} value={cur.note} onChange={(e) => setD({ ...cur, note: e.target.value })} />}</Field>
        <div className="flex items-center gap-3 sm:col-span-2">
          {edit && <Button type="submit" size="sm" disabled={save.isPending || d === null}>Speichern</Button>}
          <span className="text-sm text-muted-foreground">
            Angebotssumme <span className="num">{fmtEuro(o.amountCents)}</span> · gewichtet <span className="num">{fmtEuro(o.weightedCents)}</span>
            {o.followUpDue && <Badge variant="outline" className="ml-2">Wiedervorlage fällig</Badge>}
          </span>
        </div>
        <FormError error={save.error} />
      </form>
    </Section>
  );
}

function StatusSection({ p }: { p: ProjectDetail }) {
  const [open, setOpen] = useState(false);
  const [d, setD] = useState({ status: '' as ProjectStatus | '', effectiveDate: today(), rejectionReason: '', comment: '' });
  const save = useApiMutation(
    () => ({ path: `/projects/${p.id}/status`, method: 'POST', body: { ...d, rejectionReason: d.rejectionReason || null, comment: d.comment || null } }),
    [...invalidateProject(p.id), ['project-lookups'], ['controlling']],
  );
  // 9.3 Nachkalkulation beim Projektabschluss: offene Punkte vorab zeigen
  const closing = useQuery({ ...q.closingCheck(p.id), enabled: open && d.status === 'completed' });
  const openPoints = closing.data?.checks.filter((c) => c.ok === false) ?? [];
  return (
    <Section title="Status (4.3)" actions={p.access.canEdit && <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Status ändern</Button>}>
      <Table>
        <thead><tr><Th>ab</Th><Th>Status</Th><Th>Bemerkung</Th></tr></thead>
        <tbody>
          {[...p.statusHistory].reverse().map((h) => (
            <Tr key={h.id}>
              <Td className="num">{fmtDate(h.effectiveDate)}</Td>
              <Td>{STATUS_LABELS[h.status]}</Td>
              <Td className="text-muted-foreground">
                {[h.rejectionReason && `Absagegrund: ${REJECTION_LABELS[h.rejectionReason as keyof typeof REJECTION_LABELS]}`, h.comment].filter(Boolean).join(' · ') || '—'}
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      <p className="text-xs text-muted-foreground">
        Mit „beauftragt“ zählt das vereinbarte Honorar als Auftragseingang zum gewählten Datum; ein Gemeinkostenkennzeichen entfällt.
        Kundenprojekte gehen erst nach der Beauftragung in Bearbeitung.
      </p>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title="Status ändern"
        description={`aktuell: ${STATUS_LABELS[p.status]}`}
        onSubmit={() => save.mutate(undefined, { onSuccess: () => setOpen(false) })}
        pending={save.isPending}
        error={save.error}
      >
        <Field label="Neuer Status">
          {(id) => (
            <Select id={id} required value={d.status} onChange={(e) => setD({ ...d, status: e.target.value as ProjectStatus })}>
              <option value="">bitte wählen</option>
              {Object.entries(STATUS_LABELS).filter(([k]) => k !== p.status).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          )}
        </Field>
        {d.status === 'rejected' && (
          <Field label="Absagegrund (4.2.3)">
            {(id) => (
              <Select id={id} required value={d.rejectionReason} onChange={(e) => setD({ ...d, rejectionReason: e.target.value })}>
                <option value="">bitte wählen</option>
                {Object.entries(REJECTION_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            )}
          </Field>
        )}
        <Field label={d.status === 'commissioned' ? 'Datum der Beauftragung' : 'Datum des Wechsels'}>
          {(id) => <Input id={id} type="date" required value={d.effectiveDate} onChange={(e) => setD({ ...d, effectiveDate: e.target.value })} />}
        </Field>
        {d.status === 'commissioned' && p.totals.agreedFeeCents !== null && (
          <p className="text-sm">Auftragseingang: <span className="num font-medium">{fmtEuro(p.totals.agreedFeeCents)}</span></p>
        )}
        {d.status === 'completed' && closing.data && (
          <div className="space-y-2 rounded-md border bg-muted/30 p-3">
            <p className="text-sm font-medium">Prüfung vor dem Abschluss (9.3)</p>
            <ClosingChecks checks={closing.data.checks} />
            {openPoints.length > 0 && <p className="text-xs text-muted-foreground">Es gibt offene Punkte. Der Abschluss ist trotzdem möglich – bitte begründen.</p>}
          </div>
        )}
        <Field label={d.status === 'completed' && openPoints.length > 0 ? 'Begründung (Pflicht bei offenen Punkten)' : 'Bemerkung'}>
          {(id) => <Input id={id} required={d.status === 'completed' && openPoints.length > 0} value={d.comment} onChange={(e) => setD({ ...d, comment: e.target.value })} />}
        </Field>
      </FormDialog>
    </Section>
  );
}

function ProgressSection({ p }: { p: ProjectDetail }) {
  const history = useQuery(q.projectProgress(p.id));
  const leaves = p.phases.filter((ph) => ph.isLeaf);
  const initial = useMemo(
    () => Object.fromEntries(leaves.map((ph) => [ph.id, ph.progressPct ? Number(ph.progressPct).toLocaleString('de-DE') : ''])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p],
  );
  const [values, setValues] = useState<Record<string, string>>(initial);
  // 5.5 Fortschritt je Teilleistung (aus der Honorarberechnung): Phase = gewichtet nach Teilleistungsbewertung
  const structure = useQuery({
    queryKey: ['projects', p.id, 'progress-structure'],
    queryFn: () => api<{ phases: { phaseId: string; items: { k: string; text: string; weight: number }[]; latest: Record<string, number> | null }[] }>(`/projects/${p.id}/progress-structure`),
  });
  const tl = useMemo(() => new Map((structure.data?.phases ?? []).map((x) => [x.phaseId, x])), [structure.data]);
  const [items, setItems] = useState<Record<string, Record<string, string>>>({});
  const [open, setOpen] = useState<string | null>(null);
  const itemValue = (phaseId: string, k: string) => items[phaseId]?.[k] ?? (tl.get(phaseId)?.latest?.[k] !== undefined ? String(tl.get(phaseId)!.latest![k]).replace('.', ',') : '');
  const weighted = (phaseId: string) => {
    const st = tl.get(phaseId)!;
    const w = st.items.reduce((x, i) => x + i.weight, 0);
    const v = st.items.reduce((x, i) => x + i.weight * (Number((itemValue(phaseId, i.k) || '0').replace(',', '.')) || 0), 0);
    return w === 0 ? 0 : Math.round((v / w) * 100) / 100;
  };
  const [total, setTotal] = useState(p.totals.totalProgress?.pct ? Number(p.totals.totalProgress.pct).toLocaleString('de-DE') : '');
  const [date, setDate] = useState(today());
  const keys = [...invalidateProject(p.id), ['projects', p.id, 'progress'], ['projects', p.id, 'progress-structure'], ['fees', p.id]];
  const save = useApiMutation(() => {
    const entries =
      p.progressMode === 'total'
        ? [{ phaseId: null, pct: total.replace(',', '.') }]
        : [
            ...leaves
              .filter((ph) => !items[ph.id] && (values[ph.id] ?? '') !== (initial[ph.id] ?? '') && (values[ph.id] ?? '').trim() !== '')
              .map((ph) => ({ phaseId: ph.id, pct: values[ph.id]!.replace(',', '.'), items: null as Record<string, number> | null })),
            ...Object.keys(items).map((phaseId) => ({
              phaseId,
              pct: String(weighted(phaseId)),
              items: Object.fromEntries(tl.get(phaseId)!.items.map((i) => [i.k, Math.min(100, Math.max(0, Number((itemValue(phaseId, i.k) || '0').replace(',', '.')) || 0))])),
            })),
          ];
    if (entries.length === 0) throw new Error('Keine Änderung am Leistungsstand.');
    return { path: `/projects/${p.id}/progress`, method: 'POST', body: { date, entries } };
  }, keys);
  const mode = useApiMutation((progressMode: string) => ({ path: `/projects/${p.id}`, method: 'PATCH', body: { progressMode } }), keys);
  const edit = p.access.canEdit;
  const name = (id: string | null) => (id ? (p.phases.find((ph) => ph.id === id)?.name ?? '—') : 'Gesamtwert');
  // Leistungsstand monatlich (Phase 8 / Punkt 2): bis zum 5. für den Vormonat erfassen
  const last = [...leaves.map((ph) => ph.progressDate), p.totals.totalProgress?.date ?? null].filter((x): x is string => !!x).sort().at(-1) ?? null;
  const t = today();
  const prevMonth = (() => {
    const m = Number(t.slice(5, 7));
    const y = Number(t.slice(0, 4));
    return `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}-01`;
  })();
  const currentOk = !!last && last >= prevMonth;
  const me = useMe();
  const navigate = useNavigate();
  const canInvoice = me.permissions.includes('invoice_out.create') && ['commissioned', 'in_progress', 'paused', 'warranty', 'completed'].includes(p.status) && !p.isOverheadProject;
  const createInvoice = useApiMutation(() => ({ path: '/invoices', method: 'POST', body: { projectId: p.id, kind: 'progress' } }), [['invoices']]);

  return (
    <Section
      title="Leistungsstand (monatlich, 5.5)"
      actions={
        canInvoice && (
          <Button
            size="sm"
            variant="outline"
            disabled={createInvoice.isPending}
            onClick={() => createInvoice.mutate(undefined, { onSuccess: (r) => void navigate({ to: '/abrechnung/rechnungen/$invoiceId', params: { invoiceId: (r as { id: string }).id } }) })}
          >
            Rechnung aus Leistungsstand erstellen
          </Button>
        )
      }
    >
      <p className={currentOk ? 'text-sm text-muted-foreground' : 'rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm'}>
        {currentOk
          ? `Leistungsstand aktuell (zuletzt erfasst am ${fmtDate(last)}).`
          : `Leistungsstand für ${prevMonth.slice(5, 7)}/${prevMonth.slice(0, 4)} fehlt${last ? ` (zuletzt am ${fmtDate(last)})` : ''}. Der Projektleiter erfasst ihn jeden Monat bis zum 5.; er ist Grundlage für erbrachte Leistung, Prognosen und die Rechnung.`}
      </p>
      <FormError error={createInvoice.error} />
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Ermittlung">
          {(id) => (
            <Select id={id} disabled={!edit} value={p.progressMode} onChange={(e) => mode.mutate(e.target.value)}>
              {Object.entries(MODE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          )}
        </Field>
        <p className="pb-2 text-sm">
          Projekt: <span className="num font-semibold">{p.totals.progressPct === null ? '—' : `${Number(p.totals.progressPct).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`}</span>
        </p>
      </div>
      {edit && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          {p.progressMode === 'total' ? (
            <Field label="Leistungsstand gesamt in %">{(id) => <Input id={id} className="num w-32" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} />}</Field>
          ) : leaves.length === 0 ? (
            <EmptyState>Keine Phasen.</EmptyState>
          ) : (
            <Table>
              <thead><tr><Th>Phase</Th><Th num className="hidden sm:table-cell">zuletzt</Th><Th num className="w-32">neu in %</Th></tr></thead>
              <tbody>
                {leaves.map((ph) => {
                  const st = tl.get(ph.id);
                  return (
                    <Fragment key={ph.id}>
                      <Tr>
                        <Td>
                          {ph.code && <span className="num mr-1.5 text-xs text-muted-foreground">{ph.code}</span>}
                          {ph.name}
                          {st && (
                            <button type="button" className="ml-2 text-xs text-primary hover:underline" aria-expanded={open === ph.id} onClick={() => setOpen(open === ph.id ? null : ph.id)}>
                              {st.items.length} Teilleistungen {open === ph.id ? '▴' : '▾'}
                            </button>
                          )}
                        </Td>
                        <Td num className="hidden text-xs text-muted-foreground sm:table-cell">{ph.progressDate ? fmtDate(ph.progressDate) : '—'}</Td>
                        <Td>
                          {items[ph.id] ? (
                            <span className="num block pr-3 text-right" title="aus den Teilleistungen gewichtet">{weighted(ph.id).toLocaleString('de-DE')} %</span>
                          ) : (
                            <Input className="num h-8 text-right" inputMode="decimal" aria-label={`Leistungsstand ${ph.name}`} value={values[ph.id] ?? ''} onChange={(e) => setValues({ ...values, [ph.id]: e.target.value })} />
                          )}
                        </Td>
                      </Tr>
                      {st && open === ph.id &&
                        st.items.map((i) => (
                          <Tr key={`${ph.id}-${i.k}`} className="bg-muted/30">
                            <Td className="pl-8 text-xs">
                              <span className="num mr-1.5 text-muted-foreground">{i.k})</span>
                              <span className="line-clamp-2" title={i.text}>{i.text}</span>
                            </Td>
                            <Td num className="hidden text-xs text-muted-foreground sm:table-cell">{i.weight.toLocaleString('de-DE')} %</Td>
                            <Td>
                              <Input
                                className="num h-7 text-right text-xs"
                                inputMode="decimal"
                                aria-label={`Teilleistung ${i.k} in %`}
                                value={itemValue(ph.id, i.k)}
                                onChange={(e) => setItems({ ...items, [ph.id]: { ...Object.fromEntries(st.items.map((x) => [x.k, itemValue(ph.id, x.k)])), [i.k]: e.target.value } })}
                              />
                            </Td>
                          </Tr>
                        ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </Table>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Stand vom">{(id) => <Input id={id} type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
            <Button type="submit" disabled={save.isPending}>Leistungsstand speichern</Button>
            <FormError error={save.error ?? mode.error} />
          </div>
        </form>
      )}
      <div className="space-y-1.5">
        <h4 className="text-xs font-medium text-muted-foreground">Verlauf</h4>
        {(history.data?.entries.length ?? 0) === 0 ? (
          <EmptyState>Noch kein Leistungsstand erfasst.</EmptyState>
        ) : (
          <ul className="max-h-64 divide-y overflow-y-auto rounded-md border text-sm">
            {[...history.data!.entries].reverse().map((e) => (
              <li key={e.id} className="flex items-center gap-3 px-3 py-1.5">
                <span className="num text-xs text-muted-foreground">{fmtDate(e.date)}</span>
                <span className="flex-1">{name(e.phaseId)}</span>
                <Badge variant="outline" className="num">{Number(e.pct).toLocaleString('de-DE')} %</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}
