/**
 * 4.2.3 Angebotsbeleg (Spec-Update 25.11.2026, Stufe 3a): Kopf bearbeiten (Entwurf), versenden (Nummer, festgehaltener
 * Stand, GoBD), Ergebnis erfassen (beauftragt / abgelehnt / Korrekturauftrag → neue Version), abschließen; Druckansicht
 * („Drucken / als PDF speichern“) mit Datenfeldern in Anrede- und Abschlusstext.
 */
import { OFFER_TEXT_FIELDS } from '@pulse/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ArrowLeftIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, FormError, Select, Textarea } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { fmtDate, fmtEuro, today } from '@/lib/format';
import { q } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Sheet } from '@/pages/abrechnung/druck';
import { OfferDocument, type Offer } from './angebot-druck';

export interface OfferDoc {
  id: string;
  projectId: string;
  calculationId: string;
  version: number;
  number: string | null;
  status: 'draft' | 'sent' | 'done' | 'closed';
  statusLabel: string;
  outcome: 'commissioned' | 'rejected' | 'correction' | null;
  outcomeLabel: string | null;
  offerDate: string;
  validUntil: string;
  title: string;
  reference: string | null;
  contactEmployeeId: string | null;
  intro: string | null;
  closing: string | null;
  attachments: string | null;
  extraFields: { label: string; value: string }[] | null;
  printCosts: boolean;
  printCalcPath: boolean;
  printZone: boolean;
  netCents: number;
  decidedOn: string | null;
  decisionNote: string | null;
  correctionOfId: string | null;
  expired?: boolean;
}

interface DocResponse {
  offer: OfferDoc;
  content: Offer;
  recipient: Offer['client'];
  issuer: Offer['issuer'] & { contact: { name: string; email: string | null; phone: string | null } | null };
  versions: { id: string; version: number; number: string | null; status: string; outcome: string | null }[];
  canEdit: boolean;
}

export const OFFER_BADGE: Record<OfferDoc['status'], string> = {
  draft: 'border-dashed text-muted-foreground',
  sent: 'border-primary/50 text-primary',
  done: 'text-foreground',
  closed: 'text-muted-foreground',
};

export function offerStatusText(o: Pick<OfferDoc, 'statusLabel' | 'outcomeLabel' | 'expired'>) {
  return `${o.statusLabel}${o.outcomeLabel ? ` (${o.outcomeLabel})` : ''}${o.expired ? ' – Bindefrist abgelaufen' : ''}`;
}

export function OfferDocumentPage() {
  const { projectId, offerId } = useParams({ strict: false }) as { projectId: string; offerId: string };
  const qc = useQueryClient();
  const navigate = useNavigate();
  const data = useQuery({ queryKey: ['offer-document', offerId], queryFn: () => api<DocResponse>(`/offer-documents/${offerId}`) });
  const lookups = useQuery(q.projectLookups);
  const [error, setError] = useState<unknown>(null);
  const [dialog, setDialog] = useState<null | { kind: 'send'; date: string } | { kind: 'decide'; outcome: 'commissioned' | 'rejected' | 'correction'; date: string; note: string }>(null);
  const d = data.data;
  const refresh = () => Promise.all([['offer-document', offerId], ['offer-documents'], ['projects', projectId], ['projects'], ['fees', projectId], ['offers']].map((k) => qc.invalidateQueries({ queryKey: k })));
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      const r = await fn();
      await refresh();
      return r;
    } catch (e) {
      setError(e);
      return null;
    }
  };
  const back = (
    <Link to="/projekte/$projectId" params={{ projectId }} search={{ tab: 'honorar' }} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeftIcon className="size-4" /> zur Honorarberechnung
    </Link>
  );
  if (data.error) return <div className="p-6"><FormError error={data.error} /></div>;
  if (!d) return null;
  const o = d.offer;
  const edit = d.canEdit;
  return (
    <div>
      <div className="mx-auto max-w-[210mm] space-y-3 px-4 pt-4 md:px-6 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">{o.number ? `Angebot ${o.number}` : 'Angebotsentwurf'}</h2>
          <Badge variant="outline" className={cn(OFFER_BADGE[o.status])}>{offerStatusText(o)}</Badge>
          <span className="text-xs text-muted-foreground">Version {o.version}{o.decidedOn && ` · erledigt am ${fmtDate(o.decidedOn)}`}</span>
          <div className="ml-auto flex flex-wrap gap-1">
            {edit && o.status === 'draft' && (
              <>
                <Button size="sm" onClick={() => setDialog({ kind: 'send', date: today() })}>Versenden …</Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Entwurf löschen"
                  onClick={() => void run(() => api(`/offer-documents/${o.id}`, { method: 'DELETE' })).then((r) => r && navigate({ to: '/projekte/$projectId', params: { projectId }, search: { tab: 'honorar' } }))}
                >
                  <Trash2Icon />
                </Button>
              </>
            )}
            {edit && o.status === 'sent' && <Button size="sm" onClick={() => setDialog({ kind: 'decide', outcome: 'commissioned', date: today(), note: '' })}>Ergebnis erfassen …</Button>}
            {edit && o.status === 'done' && <Button size="sm" variant="outline" onClick={() => void run(() => api(`/offer-documents/${o.id}/close`, { method: 'POST', body: {} }))}>Abschließen</Button>}
          </div>
        </div>
        {d.versions.length > 1 && (
          <p className="flex flex-wrap gap-2 text-xs">
            Versionen:
            {d.versions.map((v) => (
              <Link key={v.id} to="/projekte/$projectId/angebote/$offerId" params={{ projectId, offerId: v.id }} className={cn('hover:underline', v.id === o.id ? 'font-semibold' : 'text-primary')}>
                {v.version} {v.number ?? 'Entwurf'}
              </Link>
            ))}
          </p>
        )}
        {o.decisionNote && <p className="text-xs text-muted-foreground">Notiz zum Ergebnis: {o.decisionNote}</p>}
        <FormError error={error} />
        {edit && o.status === 'draft' && <HeaderForm key={`${o.id}-${data.dataUpdatedAt}`} o={o} employees={lookups.data?.employees ?? []} save={(body) => run(() => api(`/offer-documents/${o.id}`, { method: 'PATCH', body }))} />}
        {o.status !== 'draft' && <p className="text-xs text-muted-foreground">Versendete Angebote sind gesperrt (GoBD, 7.5): Inhalt, Empfänger und Kopf zeigen den Stand vom Versand. Änderungen über „Korrekturauftrag“ als neue Version.</p>}
      </div>
      <Sheet back={back}>
        <OfferDocument
          d={d.content}
          head={{
            number: o.number,
            date: o.offerDate,
            validUntil: o.validUntil,
            title: o.title,
            reference: o.reference,
            attachments: o.attachments,
            extraFields: o.extraFields,
            intro: o.intro,
            closing: o.closing,
            contact: d.issuer.contact,
            recipient: d.recipient,
            printCosts: o.printCosts,
            printCalcPath: o.printCalcPath,
            printZone: o.printZone,
            draft: o.status === 'draft',
          }}
        />
      </Sheet>

      {dialog?.kind === 'send' && (
        <FormDialog
          open
          onOpenChange={(x) => !x && setDialog(null)}
          title="Angebot versenden"
          description={`Mit dem Versand erhält das Angebot seine Nummer; Berechnung (${fmtEuro(d.content.result.agreedNetCents)} netto), Empfänger und Kopf werden festgehalten und sind danach nicht mehr änderbar (GoBD).`}
          submitLabel="Versenden"
          onSubmit={() => void run(() => api(`/offer-documents/${o.id}/send`, { method: 'POST', body: { date: dialog.date } })).then((r) => r && setDialog(null))}
        >
          <Field label="Angebotsdatum">{(id) => <Input id={id} type="date" required max={today()} value={dialog.date} onChange={(e) => setDialog({ ...dialog, date: e.target.value })} />}</Field>
          <p className="text-xs text-muted-foreground">Den Beleg danach über „Drucken / als PDF speichern“ ausgeben; Mailversand folgt später.</p>
        </FormDialog>
      )}
      {dialog?.kind === 'decide' && (
        <FormDialog
          open
          onOpenChange={(x) => !x && setDialog(null)}
          title={`Ergebnis zu Angebot ${o.number}`}
          description={
            dialog.outcome === 'commissioned'
              ? d.content.calc.kind === 'addendum'
                ? 'Der Nachtrag wird beauftragt: Phasen und Auftragseingang zum Datum (4.3).'
                : 'Ist das Projekt noch nicht beauftragt, setzt das den Projektstatus „beauftragt“ mit diesem Beauftragungsdatum (Auftragseingang).'
              : dialog.outcome === 'correction'
                ? 'Es entsteht eine neue Version als Entwurf mit demselben Kopf; die Berechnung lässt sich vorher im Ansatz ändern.'
                : 'Das Angebot ist damit erledigt.'
          }
          submitLabel="Speichern"
          onSubmit={() =>
            void run(() => api<{ newId: string | null }>(`/offer-documents/${o.id}/decide`, { method: 'POST', body: { outcome: dialog.outcome, date: dialog.date, note: dialog.note || null } })).then((r) => {
              if (!r) return;
              setDialog(null);
              const newId = (r as { newId: string | null }).newId;
              if (newId) void navigate({ to: '/projekte/$projectId/angebote/$offerId', params: { projectId, offerId: newId } });
            })
          }
        >
          <Field label="Ergebnis">
            {(id) => (
              <Select id={id} value={dialog.outcome} onChange={(e) => setDialog({ ...dialog, outcome: e.target.value as typeof dialog.outcome })}>
                <option value="commissioned">beauftragt</option>
                <option value="rejected">abgelehnt</option>
                <option value="correction">Korrekturauftrag (neue Version)</option>
              </Select>
            )}
          </Field>
          <Field label="Datum">{(id) => <Input id={id} type="date" required max={today()} min={o.offerDate} value={dialog.date} onChange={(e) => setDialog({ ...dialog, date: e.target.value })} />}</Field>
          <Field label="Notiz">{(id) => <Textarea id={id} value={dialog.note} onChange={(e) => setDialog({ ...dialog, note: e.target.value })} />}</Field>
        </FormDialog>
      )}
    </div>
  );
}

function HeaderForm({ o, employees, save }: { o: OfferDoc; employees: { id: string; shortcode: string; name: string }[]; save: (body: Record<string, unknown>) => Promise<unknown> }) {
  const init = {
    offerDate: o.offerDate,
    validUntil: o.validUntil,
    title: o.title,
    reference: o.reference ?? '',
    contactEmployeeId: o.contactEmployeeId ?? '',
    intro: o.intro ?? '',
    closing: o.closing ?? '',
    attachments: o.attachments ?? '',
    extraFields: o.extraFields ?? [],
    printCosts: o.printCosts,
    printCalcPath: o.printCalcPath,
    printZone: o.printZone,
  };
  const [f, setF] = useState(init);
  const dirty = JSON.stringify(f) !== JSON.stringify(init);
  return (
    <details className="rounded-md border bg-card p-3" open>
      <summary className="cursor-pointer text-sm font-medium">Angebotskopf und Texte</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-4">
        <Field label="Überschrift" className="sm:col-span-2">{(id) => <Input id={id} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field>
        <Field label="Angebotsdatum">{(id) => <Input id={id} type="date" value={f.offerDate} onChange={(e) => setF({ ...f, offerDate: e.target.value })} />}</Field>
        <Field label="Bindefrist bis">{(id) => <Input id={id} type="date" min={f.offerDate} value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} />}</Field>
        <Field label="Bezug" className="sm:col-span-2">{(id) => <Input id={id} placeholder="z. B. Ihre Anfrage vom …" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />}</Field>
        <Field label="Ansprechpartner" className="sm:col-span-2">
          {(id) => (
            <Select id={id} value={f.contactEmployeeId} onChange={(e) => setF({ ...f, contactEmployeeId: e.target.value })}>
              <option value="">—</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.shortcode})</option>)}
            </Select>
          )}
        </Field>
        <div className="space-y-1 sm:col-span-4">
          <p className="text-xs text-muted-foreground">Zusatzfelder im Kopf (z. B. „Ihr Zeichen“)</p>
          {f.extraFields.map((x, i) => (
            <div key={i} className="flex gap-2">
              <Input aria-label="Feldname" className="h-8 w-48" value={x.label} onChange={(e) => setF({ ...f, extraFields: f.extraFields.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)) })} />
              <Input aria-label="Wert" className="h-8 flex-1" value={x.value} onChange={(e) => setF({ ...f, extraFields: f.extraFields.map((y, j) => (j === i ? { ...y, value: e.target.value } : y)) })} />
              <Button size="icon-sm" variant="ghost" aria-label="Zusatzfeld entfernen" onClick={() => setF({ ...f, extraFields: f.extraFields.filter((_, j) => j !== i) })}><Trash2Icon /></Button>
            </div>
          ))}
          {f.extraFields.length < 10 && <Button size="sm" variant="ghost" onClick={() => setF({ ...f, extraFields: [...f.extraFields, { label: 'Ihr Zeichen', value: '' }] })}><PlusIcon /> Zusatzfeld</Button>}
        </div>
        <Field label="Anrede und Einleitung" className="sm:col-span-2" hint={`Datenfelder: ${OFFER_TEXT_FIELDS.map((x) => `{${x}}`).join(' ')}`}>
          {(id) => <Textarea id={id} rows={4} value={f.intro} onChange={(e) => setF({ ...f, intro: e.target.value })} />}
        </Field>
        <Field label="Abschluss" className="sm:col-span-2">{(id) => <Textarea id={id} rows={4} value={f.closing} onChange={(e) => setF({ ...f, closing: e.target.value })} />}</Field>
        <Field label="Anlagen" className="sm:col-span-2">{(id) => <Input id={id} placeholder="z. B. Leistungsbeschreibung, AGB" value={f.attachments} onChange={(e) => setF({ ...f, attachments: e.target.value })} />}</Field>
        <div className="flex flex-wrap items-end gap-4 sm:col-span-2">
          <Checkbox label="Rechenweg" checked={f.printCalcPath} onChange={(e) => setF({ ...f, printCalcPath: e.target.checked })} />
          <Checkbox label="Honorarzonenermittlung" checked={f.printZone} onChange={(e) => setF({ ...f, printZone: e.target.checked })} />
          <Checkbox label="Kostenermittlung" checked={f.printCosts} onChange={(e) => setF({ ...f, printCosts: e.target.checked })} />
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        <Button
          size="sm"
          disabled={!dirty || !f.title.trim()}
          onClick={() =>
            void save({
              ...f,
              reference: f.reference || null,
              contactEmployeeId: f.contactEmployeeId || null,
              intro: f.intro || null,
              closing: f.closing || null,
              attachments: f.attachments || null,
              extraFields: f.extraFields.filter((x) => x.label.trim()).length ? f.extraFields.filter((x) => x.label.trim()) : null,
            })
          }
        >
          Kopf speichern
        </Button>
        {dirty && <Button size="sm" variant="ghost" onClick={() => setF(init)}>Verwerfen</Button>}
      </div>
    </details>
  );
}
