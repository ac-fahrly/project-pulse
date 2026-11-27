/**
 * 6.4 Reise- und Nebenkosten (Phase 8 / Punkt 5a): eigene Reisen und Monatsabrechnungen, Erfassung aller Arten mit
 * automatischer Verpflegungspauschale, Belege (Foto oder PDF, auch vom Smartphone), Einreichen; Freigabe durch den
 * Teamleiter auf derselben Seite.
 */
import {
  TRAVEL_ITEM_KIND_LABELS,
  TRAVEL_STATUS_LABELS,
  type TravelItemKind,
  type TravelStatus,
} from '@pulse/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ArrowLeftIcon, CheckIcon, PaperclipIcon, PencilIcon, PlusIcon, PrinterIcon, SendIcon, Trash2Icon, Undo2Icon } from 'lucide-react';
import { Fragment, useState } from 'react';
import { Documents } from '@/components/documents';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, Field, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { fmtDate, fmtEuro, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import type { DocumentMeta } from '@/lib/subcontracts';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';

interface ReportRow {
  id: string;
  kind: 'trip' | 'month';
  title: string;
  month: string | null;
  departureAt: string | null;
  returnAt: string | null;
  country: string;
  destination: string | null;
  status: TravelStatus;
  statusLabel: string;
  returnComment: string | null;
  submittedAt: string | null;
  employee: string;
  itemCount: number;
  reimburseCents: number;
  netCents: number;
}

interface ItemRow {
  id: string;
  date: string;
  kind: TravelItemKind;
  description: string;
  projectId: string | null;
  phaseId: string | null;
  orgUnitId: string | null;
  vehicleId: string | null;
  kmStart: number | null;
  kmEnd: number | null;
  km: number | null;
  quantity: string | null;
  unitPriceCents: number | null;
  amountCents: number;
  vatRatePct: string;
  breakfast: boolean;
  lunch: boolean;
  dinner: boolean;
  overnightFlat: boolean;
  billable: boolean;
  grossCents: number;
  netCents: number;
  reimburseCents: number;
  vehicleName: string | null;
  vehicleKind: 'private' | 'company' | null;
  center: string | null;
  errors: string[];
  documents: DocumentMeta[];
}

interface Detail {
  report: ReportRow & { projectId: string | null; phaseId: string | null; orgUnitId: string | null; center: string | null; approvedAt: string | null; approvedByName: string | null; reimbursedAt: string | null; receiptNo: string };
  employee: { id: string; name: string; shortcode: string };
  items: ItemRow[];
  totals: { reimburseCents: number; grossCents: number; netCents: number };
  missingRate: boolean;
  canEdit: boolean;
  canApprove: boolean;
  canReimburse: boolean;
}

interface Vehicle {
  id: string;
  name: string;
  plate: string | null;
  kind: 'private' | 'company';
  kmRateCents: number;
  active: boolean;
}

const STATUS_VARIANT: Record<TravelStatus, 'default' | 'muted' | 'outline'> = { draft: 'outline', submitted: 'default', approved: 'muted', reimbursed: 'muted' };
const fmtLocal = (v: string | null) => (v ? `${fmtDate(v.slice(0, 10))} ${v.slice(11, 16)}` : '—');
const period = (r: Pick<ReportRow, 'kind' | 'month' | 'departureAt' | 'returnAt'>) =>
  r.kind === 'month' ? `Monat ${r.month!.slice(5, 7)}/${r.month!.slice(0, 4)}` : `${fmtLocal(r.departureAt)} – ${fmtLocal(r.returnAt)}`;
const COUNTRY_NAMES = new Intl.DisplayNames(['de'], { type: 'region' });
const countryName = (c: string) => {
  try {
    return COUNTRY_NAMES.of(c) ?? c;
  } catch {
    return c;
  }
};

const useRates = () => useQuery({ queryKey: ['travel-rates'], queryFn: () => api<{ id: string; country: string; validFrom: string; checked: boolean }[]>('/travel/rates') });
const useVehicles = () => useQuery({ queryKey: ['travel-vehicles'], queryFn: () => api<Vehicle[]>('/travel/vehicles') });

/* Liste ------------------------------------------------------------------------------------------------ */

export function TravelPage() {
  const list = useQuery({ queryKey: ['travel-reports', 'own'], queryFn: () => api<ReportRow[]>('/travel/reports') });
  const [create, setCreate] = useState<'trip' | 'month' | null>(null);
  return (
    <PageBody className="max-w-6xl">
      <HeaderActions>
        <Button size="sm" variant="outline" onClick={() => setCreate('month')}>
          <PlusIcon /> Monatsabrechnung
        </Button>
        <Button size="sm" onClick={() => setCreate('trip')}>
          <PlusIcon /> Neue Reise
        </Button>
      </HeaderActions>
      <FormError error={list.error} />
      {list.data && list.data.length === 0 ? (
        <EmptyState>Noch keine Reisekosten. Eine Reise erfasst Abreise, Rückkehr und Ziel (die Verpflegungspauschale ergibt sich daraus); eine Monatsabrechnung sammelt z. B. Kilometer eines Monats.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Reise</Th>
              <Th className="hidden md:table-cell">Zeitraum</Th>
              <Th>Status</Th>
              <Th num className="hidden sm:table-cell">Positionen</Th>
              <Th num>Erstattung</Th>
            </tr>
          </thead>
          <tbody>
            {list.data?.map((r) => (
              <Tr key={r.id}>
                <Td>
                  <Link to="/erfassung/reisekosten/$reportId" params={{ reportId: r.id }} className="font-medium hover:underline">
                    {r.title}
                  </Link>
                  <span className="block text-xs text-muted-foreground">{[r.destination, r.kind === 'trip' && r.country !== 'DE' ? countryName(r.country) : null].filter(Boolean).join(' · ')}</span>
                  {r.returnComment && <span className="block text-xs text-amber-600 dark:text-amber-400">zurückgegeben: {r.returnComment}</span>}
                </Td>
                <Td className="hidden text-sm md:table-cell">{period(r)}</Td>
                <Td>
                  <Badge variant={STATUS_VARIANT[r.status]}>{r.statusLabel}</Badge>
                </Td>
                <Td num className="hidden sm:table-cell">
                  {r.itemCount}
                </Td>
                <Td num>
                  <span className="num">{fmtEuro(r.reimburseCents)}</span>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      {create && <ReportDialog kind={create} onClose={() => setCreate(null)} />}
    </PageBody>
  );
}

/** Kostenstelle: Projekt (optional Phase) oder leer = OE des Mitarbeiters */
function CenterFields({ projectId, phaseId, onChange, disabled, emptyLabel = '— eigene OE —' }: { projectId: string | null; phaseId: string | null; onChange: (c: { projectId: string | null; phaseId: string | null }) => void; disabled?: boolean; emptyLabel?: string }) {
  const projects = useQuery(q.timeProjects);
  const list = (projects.data ?? []).filter((p) => !p.systemKind);
  const phases = list.find((p) => p.id === projectId)?.phases ?? [];
  return (
    <>
      <Field label="Projekt (Kostenstelle)">
        {(id) => (
          <Select id={id} disabled={disabled} value={projectId ?? ''} onChange={(e) => onChange({ projectId: e.target.value || null, phaseId: null })}>
            <option value="">{emptyLabel}</option>
            {list.map((p) => (
              <option key={p.id} value={p.id}>
                {p.number} {p.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Phase">
        {(id) => (
          <Select id={id} disabled={disabled || !projectId} value={phaseId ?? ''} onChange={(e) => onChange({ projectId, phaseId: e.target.value || null })}>
            <option value="">—</option>
            {phases.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
    </>
  );
}

function CountrySelect({ id, value, onChange, disabled }: { id: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const rates = useRates();
  const countries = [...new Set(['DE', ...(rates.data ?? []).map((r) => r.country), value])].sort((a, b) => countryName(a).localeCompare(countryName(b), 'de'));
  return (
    <Select id={id} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
      {countries.map((c) => (
        <option key={c} value={c}>
          {countryName(c)} ({c})
        </option>
      ))}
    </Select>
  );
}

type ReportDraft = { title: string; month: string; departureAt: string; returnAt: string; country: string; destination: string; projectId: string | null; phaseId: string | null };

function ReportDialog({ kind, initial, reportId, onClose }: { kind: 'trip' | 'month'; initial?: ReportDraft; reportId?: string; onClose: () => void }) {
  const navigate = useNavigate();
  const [d, setD] = useState<ReportDraft>(
    initial ?? { title: '', month: `${today().slice(0, 7)}-01`, departureAt: `${today()}T07:00`, returnAt: `${today()}T18:00`, country: 'DE', destination: '', projectId: null, phaseId: null },
  );
  const save = useApiMutation(
    () => {
      const body = {
        title: d.title,
        destination: d.destination,
        projectId: d.projectId,
        phaseId: d.phaseId,
        ...(kind === 'trip' ? { departureAt: d.departureAt, returnAt: d.returnAt, country: d.country } : { month: d.month }),
      };
      return reportId ? { path: `/travel/reports/${reportId}`, method: 'PATCH' as const, body } : { path: '/travel/reports', method: 'POST' as const, body: { kind, ...body } };
    },
    [['travel-reports']],
  );
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={reportId ? 'Angaben ändern' : kind === 'trip' ? 'Neue Reise' : 'Neue Monatsabrechnung'}
      description={kind === 'trip' ? 'Aus Abreise, Rückkehr und Zielland ergibt sich die Verpflegungspauschale je Tag.' : undefined}
      onSubmit={() =>
        save.mutate(undefined, {
          onSuccess: (r) => {
            onClose();
            if (!reportId) void navigate({ to: '/erfassung/reisekosten/$reportId', params: { reportId: (r as { id: string }).id } });
          },
        })
      }
      pending={save.isPending}
      error={save.error}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Anlass" className="sm:col-span-2">
          {(id) => <Input id={id} required maxLength={200} value={d.title} placeholder={kind === 'trip' ? 'z. B. Baubesprechung Freising' : 'z. B. Fahrten März'} onChange={(e) => setD({ ...d, title: e.target.value })} />}
        </Field>
        {kind === 'trip' ? (
          <>
            <Field label="Abreise">{(id) => <Input id={id} type="datetime-local" required value={d.departureAt} onChange={(e) => setD({ ...d, departureAt: e.target.value })} />}</Field>
            <Field label="Rückkehr">{(id) => <Input id={id} type="datetime-local" required value={d.returnAt} onChange={(e) => setD({ ...d, returnAt: e.target.value })} />}</Field>
            <Field label="Zielland">{(id) => <CountrySelect id={id} value={d.country} onChange={(v) => setD({ ...d, country: v })} />}</Field>
            <Field label="Reiseziel">{(id) => <Input id={id} maxLength={200} value={d.destination} onChange={(e) => setD({ ...d, destination: e.target.value })} />}</Field>
          </>
        ) : (
          <Field label="Monat">{(id) => <Input id={id} type="month" required value={d.month.slice(0, 7)} onChange={(e) => setD({ ...d, month: `${e.target.value}-01` })} />}</Field>
        )}
        <CenterFields projectId={d.projectId} phaseId={d.phaseId} onChange={(c) => setD({ ...d, ...c })} />
      </div>
    </FormDialog>
  );
}

/* Abrechnung --------------------------------------------------------------------------------------------- */

export function TravelReportPage() {
  const { reportId } = useParams({ strict: false }) as { reportId: string };
  const key = ['travel-reports', reportId];
  const qc = useQueryClient();
  const data = useQuery({ queryKey: key, queryFn: () => api<Detail>(`/travel/reports/${reportId}`) });
  const navigate = useNavigate();
  const [item, setItem] = useState<Partial<ItemRow> | null>(null);
  const [editHead, setEditHead] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<unknown>(null);
  const run = async (path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown, after?: () => void) => {
    setError(null);
    try {
      await api(path, { method, body });
      await Promise.all([qc.invalidateQueries({ queryKey: ['travel-reports'] }), qc.invalidateQueries({ queryKey: ['counters'] })]);
      after?.();
    } catch (e) {
      setError(e);
    }
  };
  const d = data.data;
  if (!d) return <PageBody><FormError error={data.error} /></PageBody>;
  const r = d.report;
  return (
    <PageBody className="max-w-6xl">
      <Link to="/erfassung/reisekosten" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground print:hidden">
        <ArrowLeftIcon className="size-4" /> Reisekosten
      </Link>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">{r.title}</h2>
          <p className="text-sm text-muted-foreground">
            {d.employee.name} · {period(r)}
            {r.kind === 'trip' && ` · ${[r.destination, countryName(r.country)].filter(Boolean).join(', ')}`}
            {r.center && ` · ${r.center}`}
          </p>
        </div>
        <Badge variant={STATUS_VARIANT[r.status]}>{TRAVEL_STATUS_LABELS[r.status]}</Badge>
        {d.canEdit && (
          <Button size="sm" variant="outline" onClick={() => setEditHead(true)}>
            <PencilIcon /> Angaben
          </Button>
        )}
      </div>
      {r.returnComment && r.status === 'draft' && <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Zurückgegeben: {r.returnComment}</p>}
      {d.missingRate && (
        <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
          Für {countryName(r.country)} sind in der Länderliste keine Verpflegungspauschalen hinterlegt; die Pauschale steht auf 0 €. Bitte die Verwaltung bitten, die Sätze zu pflegen (Stammdaten → Vorlagen → Länderliste).
        </p>
      )}
      <FormError error={error} />

      <Section
        title="Positionen"
        actions={
          d.canEdit && (
            <Button size="sm" onClick={() => setItem({ date: r.kind === 'month' ? r.month! : (r.departureAt ?? today()).slice(0, 10), kind: 'km', vatRatePct: '0' })}>
              <PlusIcon /> Position
            </Button>
          )
        }
      >
        {d.items.length === 0 ? (
          <EmptyState>Noch keine Positionen.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Datum</Th>
                <Th>Art</Th>
                <Th>Beschreibung</Th>
                <Th className="hidden lg:table-cell">Kostenstelle</Th>
                <Th num>Betrag</Th>
                <Th num>Erstattung</Th>
                <Th className="w-28" />
              </tr>
            </thead>
            <tbody>
              {d.items.map((i) => (
                <Fragment key={i.id}>
                  <Tr className={cn(i.errors.length > 0 && 'bg-destructive/5')}>
                    <Td className="num whitespace-nowrap">{fmtDate(i.date)}</Td>
                    <Td className="whitespace-nowrap">{TRAVEL_ITEM_KIND_LABELS[i.kind]}</Td>
                    <Td className="text-sm">
                      {i.kind === 'per_diem' ? (
                        <span className="flex flex-wrap items-center gap-3">
                          <span className="text-muted-foreground">{i.description}</span>
                          {(['breakfast', 'lunch', 'dinner'] as const).map((m) => (
                            <Checkbox
                              key={m}
                              label={{ breakfast: 'Frühstück', lunch: 'Mittag', dinner: 'Abend' }[m]}
                              disabled={!d.canEdit}
                              checked={i[m]}
                              onChange={(e) => void run(`/travel/items/${i.id}`, 'PATCH', { [m]: e.target.checked })}
                            />
                          ))}
                          <span className="text-xs text-muted-foreground">gestellt</span>
                        </span>
                      ) : (
                        <>
                          {i.description || <span className="text-muted-foreground">—</span>}
                          <span className="block text-xs text-muted-foreground">
                            {i.kind === 'km' && `${i.km ?? 0} km · ${i.vehicleName ?? '?'}${i.vehicleKind === 'company' ? ' (Firmenwagen, keine Erstattung)' : ''}`}
                            {i.kind === 'quantity' && `${Number(i.quantity).toLocaleString('de-DE')} × ${fmtEuro(i.unitPriceCents ?? 0)}`}
                            {i.kind === 'hotel' && i.overnightFlat && 'Übernachtungspauschale'}
                            {Number(i.vatRatePct) > 0 && ` · USt ${Number(i.vatRatePct).toLocaleString('de-DE')} % (netto ${fmtEuro(i.netCents)})`}
                            {i.billable && ' · weiterberechenbar'}
                          </span>
                        </>
                      )}
                      {i.errors.map((e) => (
                        <span key={e} className="block text-xs text-destructive">
                          {e}
                        </span>
                      ))}
                    </Td>
                    <Td className="hidden text-xs lg:table-cell">{i.center ?? <span className="text-muted-foreground">wie Reise</span>}</Td>
                    <Td num>
                      <span className="num">{fmtEuro(i.grossCents)}</span>
                    </Td>
                    <Td num>
                      <span className="num">{fmtEuro(i.reimburseCents)}</span>
                    </Td>
                    <Td className="whitespace-nowrap text-right">
                      {i.kind !== 'per_diem' && (
                        <Button size="icon-sm" variant="ghost" aria-label="Belege" aria-expanded={open === i.id} onClick={() => setOpen(open === i.id ? null : i.id)} title="Belege">
                          <PaperclipIcon />
                          {i.documents.length > 0 && <span className="num text-[11px]">{i.documents.length}</span>}
                        </Button>
                      )}
                      {d.canEdit && i.kind !== 'per_diem' && (
                        <>
                          <Button size="icon-sm" variant="ghost" aria-label="Position bearbeiten" onClick={() => setItem(i)}>
                            <PencilIcon />
                          </Button>
                          <Button size="icon-sm" variant="ghost" aria-label="Position löschen" onClick={() => void run(`/travel/items/${i.id}`, 'DELETE')}>
                            <Trash2Icon />
                          </Button>
                        </>
                      )}
                    </Td>
                  </Tr>
                  {open === i.id && (
                    <tr>
                      <td colSpan={7} className="bg-muted/20 px-3 py-2">
                        <Documents ownerType="travel_item" ownerId={i.id} docs={i.documents} canEdit={d.canEdit} invalidate={[key]} label="Beleg anhängen (Foto oder PDF)" empty="Kein Beleg." />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-muted/40 font-semibold">
                <Td colSpan={3}>Summe</Td>
                <Td className="hidden lg:table-cell" />
                <Td num>
                  <span className="num">{fmtEuro(d.totals.grossCents)}</span>
                </Td>
                <Td num>
                  <span className="num">{fmtEuro(d.totals.reimburseCents)}</span>
                </Td>
                <Td />
              </tr>
            </tfoot>
          </Table>
        )}
        <p className="text-xs text-muted-foreground">
          Betrag brutto; aufs Projekt gebucht wird der Nettobetrag bei der Freigabe. Verpflegungspauschalen ergeben sich aus Abreise und Rückkehr; gestellte Mahlzeiten kürzen um 20 %
          (Frühstück) bzw. 40 % (Mittag-/Abendessen) der Tagespauschale. Firmenwagen-Kilometer werden nicht erstattet.
        </p>
      </Section>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {(r.status === 'approved' || r.status === 'reimbursed') && (
          <span className="mr-auto text-sm text-muted-foreground">
            {r.receiptNo} · freigegeben {r.approvedAt ? `am ${fmtDate(r.approvedAt.slice(0, 10))}` : ''} {r.approvedByName ? `von ${r.approvedByName}` : ''}; gebucht
            {r.reimbursedAt ? `; erstattet am ${fmtDate(r.reimbursedAt.slice(0, 10))}` : ''}.
          </span>
        )}
        {r.status !== 'draft' && (
          <Button variant="outline" asChild>
            <Link to="/erfassung/reisekosten/belege" search={{ ids: reportId }}><PrinterIcon /> Abrechnungsbeleg</Link>
          </Button>
        )}
        {d.canReimburse && (
          <Button onClick={() => void run('/travel/reimburse', 'POST', { reportIds: [reportId], date: today() })}>
            <CheckIcon /> heute erstattet
          </Button>
        )}
        {d.canEdit && (
          <>
            <Button variant="ghost" onClick={() => void run(`/travel/reports/${reportId}`, 'DELETE', undefined, () => void navigate({ to: '/erfassung/reisekosten' }))}>
              <Trash2Icon /> Löschen
            </Button>
            <Button onClick={() => void run(`/travel/reports/${reportId}/submit`, 'POST')} disabled={d.items.length === 0}>
              <SendIcon /> Einreichen
            </Button>
          </>
        )}
        {d.canApprove && (
          <>
            <Input className="h-9 max-w-xs" placeholder="Grund für die Rückgabe" value={comment} onChange={(e) => setComment(e.target.value)} aria-label="Grund für die Rückgabe" />
            <Button variant="outline" onClick={() => void run(`/travel/reports/${reportId}/return`, 'POST', { comment })}>
              <Undo2Icon /> Zurückgeben
            </Button>
            <Button onClick={() => void run(`/travel/reports/${reportId}/approve`, 'POST')}>
              <CheckIcon /> Freigeben und buchen
            </Button>
          </>
        )}
      </div>

      {item && <ItemDialog reportId={reportId} kind={r.kind} month={r.month} draft={item} onClose={() => setItem(null)} />}
      {editHead && (
        <ReportDialog
          kind={r.kind}
          reportId={reportId}
          initial={{ title: r.title, month: r.month ?? '', departureAt: r.departureAt ?? '', returnAt: r.returnAt ?? '', country: r.country, destination: r.destination ?? '', projectId: r.projectId, phaseId: r.phaseId }}
          onClose={() => setEditHead(false)}
        />
      )}
    </PageBody>
  );
}

const centsInput = (c: number | null | undefined) => (c === null || c === undefined ? '' : (c / 100).toFixed(2).replace('.', ','));
const parseCents = (v: string) => {
  const t = v.trim().replace(/\./g, '').replace(',', '.');
  return t === '' ? null : /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : NaN;
};

function ItemDialog({ reportId, kind: reportKind, month, draft, onClose }: { reportId: string; kind: 'trip' | 'month'; month: string | null; draft: Partial<ItemRow>; onClose: () => void }) {
  const vehicles = useVehicles();
  const [d, setD] = useState(draft);
  const [amount, setAmount] = useState(centsInput(draft.amountCents));
  const [price, setPrice] = useState(centsInput(draft.unitPriceCents));
  const kind = d.kind ?? 'km';
  const save = useApiMutation(
    () => {
      const body = {
        date: d.date,
        kind,
        description: d.description ?? '',
        projectId: d.projectId ?? null,
        phaseId: d.phaseId ?? null,
        vehicleId: kind === 'km' ? (d.vehicleId ?? null) : null,
        kmStart: kind === 'km' ? (d.kmStart ?? null) : null,
        kmEnd: kind === 'km' ? (d.kmEnd ?? null) : null,
        km: kind === 'km' ? (d.km ?? null) : null,
        quantity: kind === 'quantity' ? (d.quantity ?? null) : null,
        unitPriceCents: kind === 'quantity' ? parseCents(price) : null,
        amountCents: ['ticket', 'flat'].includes(kind) || (kind === 'hotel' && !d.overnightFlat) ? parseCents(amount) : null,
        vatRatePct: ['km'].includes(kind) || (kind === 'hotel' && d.overnightFlat) ? '0' : (d.vatRatePct ?? '0'),
        overnightFlat: kind === 'hotel' ? !!d.overnightFlat : false,
        billable: !!d.billable,
      };
      return d.id ? { path: `/travel/items/${d.id}`, method: 'PATCH' as const, body } : { path: `/travel/reports/${reportId}/items`, method: 'POST' as const, body };
    },
    [['travel-reports', reportId]],
  );
  const active = (vehicles.data ?? []).filter((v) => v.active || v.id === d.vehicleId);
  const num = (v: string) => (v === '' ? null : Number(v));
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={d.id ? 'Position bearbeiten' : 'Position erfassen'} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })} pending={save.isPending} error={save.error}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Art">
          {(id) => (
            <Select id={id} disabled={!!d.id} value={kind} onChange={(e) => setD({ ...d, kind: e.target.value as TravelItemKind })}>
              {(Object.keys(TRAVEL_ITEM_KIND_LABELS) as TravelItemKind[])
                .filter((k) => k !== 'per_diem')
                .map((k) => (
                  <option key={k} value={k}>
                    {TRAVEL_ITEM_KIND_LABELS[k]}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <Field label="Datum">
          {(id) => (
            <Input
              id={id}
              type="date"
              required
              min={reportKind === 'month' && month ? month : undefined}
              max={reportKind === 'month' && month ? new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10) : undefined}
              value={d.date ?? ''}
              onChange={(e) => setD({ ...d, date: e.target.value })}
            />
          )}
        </Field>
        <Field label="Beschreibung" className="sm:col-span-2">
          {(id) => <Input id={id} maxLength={500} value={d.description ?? ''} placeholder={kind === 'km' ? 'z. B. Büro – Baustelle und zurück' : ''} onChange={(e) => setD({ ...d, description: e.target.value })} />}
        </Field>
        {kind === 'km' && (
          <>
            <Field label="Fahrzeug" className="sm:col-span-2" hint={vehicles.data?.length === 0 ? 'Noch keine Fahrzeuge im Fahrzeugstamm (Stammdaten → Vorlagen).' : undefined}>
              {(id) => (
                <Select id={id} required value={d.vehicleId ?? ''} onChange={(e) => setD({ ...d, vehicleId: e.target.value || null })}>
                  <option value="">— bitte wählen —</option>
                  {active.map((v) => (
                    <option key={v.id} value={v.id}>
                      {[v.name, v.plate].filter(Boolean).join(' · ')} ({v.kind === 'company' ? 'Firmenwagen' : 'privat'}, {fmtEuro(v.kmRateCents)}/km)
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Kilometerstand Beginn" hint="optional">{(id) => <Input id={id} className="num" type="number" min={0} value={d.kmStart ?? ''} onChange={(e) => setD({ ...d, kmStart: num(e.target.value) })} />}</Field>
            <Field label="Kilometerstand Ende">{(id) => <Input id={id} className="num" type="number" min={0} value={d.kmEnd ?? ''} onChange={(e) => setD({ ...d, kmEnd: num(e.target.value) })} />}</Field>
            <Field label="oder Kilometer" hint="ohne Kilometerstand">
              {(id) => <Input id={id} className="num" type="number" min={0} disabled={d.kmStart != null && d.kmEnd != null} value={d.kmStart != null && d.kmEnd != null ? d.kmEnd - d.kmStart : (d.km ?? '')} onChange={(e) => setD({ ...d, km: num(e.target.value) })} />}
            </Field>
          </>
        )}
        {kind === 'quantity' && (
          <>
            <Field label="Menge">{(id) => <Input id={id} className="num" inputMode="decimal" required value={d.quantity ?? ''} onChange={(e) => setD({ ...d, quantity: e.target.value })} />}</Field>
            <Field label="Einzelpreis €">{(id) => <Input id={id} className="num" inputMode="decimal" required value={price} onChange={(e) => setPrice(e.target.value)} />}</Field>
          </>
        )}
        {kind === 'hotel' && <Checkbox className="sm:col-span-2" label="Übernachtungspauschale statt Beleg" checked={!!d.overnightFlat} onChange={(e) => setD({ ...d, overnightFlat: e.target.checked })} />}
        {(['ticket', 'flat'].includes(kind) || (kind === 'hotel' && !d.overnightFlat)) && (
          <Field label="Betrag brutto €">{(id) => <Input id={id} className="num" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
        )}
        {!(kind === 'km' || (kind === 'hotel' && d.overnightFlat)) && (
          <Field label="USt %" hint="für den Nettoanteil der Kosten">
            {(id) => (
              <Select id={id} value={String(Number(d.vatRatePct ?? 0))} onChange={(e) => setD({ ...d, vatRatePct: e.target.value })}>
                {['0', '7', '19'].map((v) => (
                  <option key={v} value={v}>
                    {v} %
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <CenterFields projectId={d.projectId ?? null} phaseId={d.phaseId ?? null} onChange={(c) => setD({ ...d, ...c })} emptyLabel="— wie Reise —" />
        <Checkbox className="sm:col-span-2" label="an den Auftraggeber weiterberechenbar" checked={!!d.billable} onChange={(e) => setD({ ...d, billable: e.target.checked })} />
      </div>
      <p className="text-xs text-muted-foreground">Ohne Projekt gilt die Kostenstelle der Reise. Belege hängst du nach dem Speichern an der Position an.</p>
    </FormDialog>
  );
}
