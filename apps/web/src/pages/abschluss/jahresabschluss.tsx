/**
 * 10.3 Jahresabschluss (Phase 8 / Punkt 7b): Urlaubsabrechnung (Resturlaub übertragen / verfallen / vergütet, Verfall des
 * Übertrags zum einstellbaren Datum), Zielfreigabe für das Folgejahr als Schritt, Wirtschaftsjahr sperren (offene Punkte
 * als Hinweise, sperren mit Begründung; entsperren nur Geschäftsführung mit Begründung).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CheckIcon, LockIcon, LockOpenIcon } from 'lucide-react';
import { useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, Field, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { api } from '@/lib/api';
import { fmtDate, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';

interface VacRow {
  employeeId: string;
  name: string;
  shortcode: string;
  entitlement: number;
  carriedIn: number;
  expiredCarry: number;
  taken: number;
  requested: number;
  specialDays: number;
  remaining: number;
  proposal: { carriedOut: number; expired: number; paid: number };
  settlement: { carriedOut: number; expired: number; paid: number; remaining: number; closedAt: string; note: string | null; changed: boolean } | null;
}
interface YearData {
  year: number;
  yearEnded: boolean;
  carryExpiry: string | null;
  carriedExpiresOn: string | null;
  vacation: VacRow[];
  targets: { year: number; status: 'released' | 'draft' | 'none'; releasedAt: string | null };
  fiscal: {
    locked: boolean;
    lockedAt: string | null;
    lockReason: string | null;
    unlockedAt: string | null;
    unlockReason: string | null;
    previousLocked: boolean;
    lastLocked: number | null;
    canLock: boolean;
    canUnlock: boolean;
    checks: { key: string; label: string; count: number }[];
  };
}

const num = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 2 });
const parse = (v: string) => Number(v.replace(',', '.'));

export function YearClosingPage() {
  const qc = useQueryClient();
  const current = Number(today().slice(0, 4));
  const [year, setYear] = useState(current - 1);
  const [edit, setEdit] = useState<VacRow | null>(null);
  const [lock, setLock] = useState<'lock' | 'unlock' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const key = ['closing-year', year];
  const data = useQuery({ queryKey: key, queryFn: () => api<YearData>(`/closing/year?year=${year}`) });
  const d = data.data;
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['closing-year'] });
    } catch (e) {
      setError(e);
    }
  };
  const open = d ? d.vacation.filter((v) => !v.settlement || v.settlement.changed).length : 0;
  return (
    <PageBody className="max-w-7xl">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Wirtschaftsjahr">
          {(id) => (
            <Select id={id} className="w-auto" value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {Array.from({ length: 6 }, (_, i) => current - i).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {d?.fiscal.locked && (
          <Badge variant="muted" className="mb-2">
            <LockIcon className="mr-1 inline size-3" /> gesperrt seit {fmtDate(d.fiscal.lockedAt!.slice(0, 10))}
          </Badge>
        )}
      </div>
      <FormError error={error ?? data.error} />

      {d && (
        <>
          <Section
            title={`1. Urlaubsabrechnung ${d.year}`}
            actions={
              <Button size="sm" disabled={!d.yearEnded || d.fiscal.locked || open === 0} onClick={() => void run(() => api('/closing/year/vacation', { method: 'POST', body: { year: d.year } }))}>
                <CheckIcon /> Alle mit Vorschlag festschreiben ({open})
              </Button>
            }
          >
            <ExpirySetting value={d.carryExpiry} disabled={d.fiscal.locked} />
            {!d.yearEnded && <p className="text-sm text-muted-foreground">Die Urlaubsabrechnung folgt nach Jahresende; bis dahin sind die Werte vorläufig.</p>}
            {d.vacation.length === 0 ? (
              <EmptyState>Keine Mitarbeiter mit Urlaubsanspruch.</EmptyState>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Mitarbeiter</Th>
                    <Th num>Anspruch</Th>
                    <Th num title="aus der Urlaubsabrechnung des Vorjahres">Übertrag</Th>
                    <Th num>verfallen</Th>
                    <Th num>genommen</Th>
                    <Th num className="hidden lg:table-cell">Sonderurlaub</Th>
                    <Th num>Rest</Th>
                    <Th num>übertragen</Th>
                    <Th num>verfallen</Th>
                    <Th num>vergütet</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {d.vacation.map((v) => {
                    const s = v.settlement ?? { ...v.proposal, changed: false };
                    return (
                      <Tr key={v.employeeId} className={cn(!v.settlement && 'text-muted-foreground')}>
                        <Td className="text-foreground">
                          {v.name} <span className="text-xs text-muted-foreground">{v.shortcode}</span>
                          {v.requested > 0 && <span className="block text-xs text-amber-600 dark:text-amber-400">{num(v.requested)} Tage noch beantragt</span>}
                        </Td>
                        <Td num>{num(v.entitlement)}</Td>
                        <Td num>{num(v.carriedIn)}</Td>
                        <Td num>{v.expiredCarry ? num(v.expiredCarry) : '—'}</Td>
                        <Td num>{num(v.taken)}</Td>
                        <Td num className="hidden lg:table-cell">{v.specialDays ? num(v.specialDays) : '—'}</Td>
                        <Td num className="font-medium text-foreground">{num(v.remaining)}</Td>
                        <Td num>{num(s.carriedOut)}</Td>
                        <Td num>{s.expired ? num(s.expired) : '—'}</Td>
                        <Td num>{s.paid ? num(s.paid) : '—'}</Td>
                        <Td className="whitespace-nowrap text-right">
                          {v.settlement ? (
                            <Badge variant={v.settlement.changed ? 'default' : 'muted'}>{v.settlement.changed ? 'geändert seit Abrechnung' : 'festgeschrieben'}</Badge>
                          ) : (
                            <span className="text-xs">Vorschlag</span>
                          )}
                          {d.yearEnded && !d.fiscal.locked && (
                            <Button size="sm" variant="ghost" onClick={() => setEdit(v)}>
                              bearbeiten
                            </Button>
                          )}
                        </Td>
                      </Tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
            <p className="text-xs text-muted-foreground">
              Urlaub bis zum Verfallsdatum verbraucht zuerst den Übertrag; nicht genutzter Übertrag verfällt danach. Vorschlag: Rest vollständig übertragen
              {d.carriedExpiresOn ? `, verfällt am ${fmtDate(d.carriedExpiresOn)}` : ' (ohne Verfall)'}. Sonderurlaub mindert den Anspruch nicht.
            </p>
          </Section>

          <Section title={`2. Zielfreigabe ${d.targets.year}`}>
            <p className="text-sm">
              {d.targets.status === 'released'
                ? `Die Ziele für ${d.targets.year} sind freigegeben${d.targets.releasedAt ? ` (${fmtDate(d.targets.releasedAt.slice(0, 10))})` : ''}.`
                : d.targets.status === 'draft'
                  ? `Für ${d.targets.year} gibt es einen Entwurf, der noch nicht freigegeben ist.`
                  : `Für ${d.targets.year} sind noch keine Ziele angelegt.`}{' '}
              <Link to="/ziele/jahresziele" className="text-primary hover:underline">
                Jahresziele öffnen
              </Link>{' '}
              (Ziele je FTE festlegen und freigeben, Akquisebedarf als Vorschlag; 3.2–3.4).
            </p>
          </Section>

          <Section
            title={`3. Wirtschaftsjahr ${d.year} sperren`}
            actions={
              d.fiscal.locked ? (
                d.fiscal.canUnlock && (
                  <Button size="sm" variant="outline" onClick={() => setLock('unlock')}>
                    <LockOpenIcon /> Entsperren …
                  </Button>
                )
              ) : (
                <Button size="sm" disabled={!d.fiscal.canLock} onClick={() => setLock('lock')}>
                  <LockIcon /> Sperren …
                </Button>
              )
            }
          >
            {d.fiscal.locked ? (
              <p className="text-sm">
                Gesperrt am {fmtDate(d.fiscal.lockedAt!.slice(0, 10))}
                {d.fiscal.lockReason && ` – Begründung: ${d.fiscal.lockReason}`}. Buchungen, Zeiten und Belege mit Datum in {d.year} sind nicht mehr änderbar.
              </p>
            ) : (
              <>
                {!d.fiscal.previousLocked && <p className="text-sm text-amber-600 dark:text-amber-400">Zuerst das Wirtschaftsjahr {d.year - 1} sperren.</p>}
                {!d.yearEnded && <p className="text-sm text-muted-foreground">Gesperrt wird erst nach Ende des Wirtschaftsjahres.</p>}
              </>
            )}
            {d.fiscal.unlockedAt && !d.fiscal.locked && (
              <p className="text-xs text-muted-foreground">
                Zuletzt entsperrt am {fmtDate(d.fiscal.unlockedAt.slice(0, 10))}: {d.fiscal.unlockReason}
              </p>
            )}
            <ul className="divide-y rounded-md border text-sm">
              {d.fiscal.checks.map((c) => (
                <li key={c.key} className="flex items-center justify-between px-3 py-1.5">
                  <span>{c.label}</span>
                  {c.count ? <span className="num text-amber-600 dark:text-amber-400">{c.count}</span> : <CheckIcon className="size-4 text-emerald-600" aria-label="erledigt" />}
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Offene Punkte sind Hinweise; sperren ist trotzdem möglich, dann mit Begründung. Entsperren kann nur die Geschäftsführung, mit Begründung.</p>
          </Section>
        </>
      )}
      {edit && d && <SettlementDialog year={d.year} row={edit} onClose={() => setEdit(null)} />}
      {lock && d && <LockDialog year={d.year} mode={lock} openChecks={d.fiscal.checks.filter((c) => c.count > 0).length} onClose={() => setLock(null)} />}
    </PageBody>
  );
}

function ExpirySetting({ value, disabled }: { value: string | null; disabled: boolean }) {
  const [text, setText] = useState(value ? `${value.slice(3, 5)}.${value.slice(0, 2)}.` : '');
  const save = useApiMutation((expiry: string | null) => ({ path: '/closing/vacation-expiry', method: 'PUT', body: { expiry } }), [['closing-year']]);
  const m = /^(\d{1,2})\.(\d{1,2})\.?$/.exec(text.trim());
  const parsed = text.trim() === '' ? null : m ? `${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : undefined;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label="Verfall des Übertrags (TT.MM. im Folgejahr)" hint={parsed === undefined ? 'Format TT.MM., z. B. 31.03.' : 'leer = kein Verfall'}>
        {(id) => <Input id={id} className="w-28" disabled={disabled} placeholder="31.03." value={text} onChange={(e) => setText(e.target.value)} />}
      </Field>
      <Button size="sm" variant="outline" disabled={disabled || parsed === undefined || parsed === value} onClick={() => save.mutate(parsed ?? null)}>
        Übernehmen
      </Button>
      <FormError error={save.error} />
    </div>
  );
}

function SettlementDialog({ year, row, onClose }: { year: number; row: VacRow; onClose: () => void }) {
  const s = row.settlement ?? { ...row.proposal, note: null };
  const [d, setD] = useState({ carriedOut: num(s.carriedOut), expired: num(s.expired), paid: num(s.paid), note: row.settlement?.note ?? '' });
  const save = useApiMutation(
    () => ({ path: '/closing/year/vacation', method: 'POST', body: { year, rows: [{ employeeId: row.employeeId, carriedOut: parse(d.carriedOut), expired: parse(d.expired), paid: parse(d.paid), note: d.note || null }] } }),
    [['closing-year']],
  );
  const sum = parse(d.carriedOut) + parse(d.expired) + parse(d.paid);
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Urlaubsabrechnung ${year}: ${row.name}`}
      description={`Rest ${num(row.remaining)} Tage aufteilen (Summe muss stimmen).`}
      submitLabel="Festschreiben"
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      pending={save.isPending}
      error={save.error}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="übertragen">{(id) => <Input id={id} className="num" inputMode="decimal" value={d.carriedOut} onChange={(e) => setD({ ...d, carriedOut: e.target.value })} />}</Field>
        <Field label="verfallen">{(id) => <Input id={id} className="num" inputMode="decimal" value={d.expired} onChange={(e) => setD({ ...d, expired: e.target.value })} />}</Field>
        <Field label="vergütet">{(id) => <Input id={id} className="num" inputMode="decimal" value={d.paid} onChange={(e) => setD({ ...d, paid: e.target.value })} />}</Field>
        <Field label="Bemerkung" className="sm:col-span-3">{(id) => <Input id={id} maxLength={500} value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} />}</Field>
      </div>
      <p className={cn('text-xs', Math.round(sum * 100) === Math.round(row.remaining * 100) ? 'text-muted-foreground' : 'text-amber-600 dark:text-amber-400')}>
        Summe {Number.isFinite(sum) ? num(sum) : '?'} von {num(row.remaining)} Tagen
      </p>
    </FormDialog>
  );
}

function LockDialog({ year, mode, openChecks, onClose }: { year: number; mode: 'lock' | 'unlock'; openChecks: number; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const save = useApiMutation(() => ({ path: `/closing/year/${mode}`, method: 'POST', body: { year, ...(reason.trim() ? { reason: reason.trim() } : {}) } }), [['closing-year']]);
  const needReason = mode === 'unlock' || openChecks > 0;
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={mode === 'lock' ? `Wirtschaftsjahr ${year} sperren` : `Wirtschaftsjahr ${year} entsperren`}
      description={
        mode === 'lock'
          ? `Danach sind Buchungen, Zeiten und Belege mit Datum in ${year} nicht mehr änderbar.${openChecks ? ` Es gibt ${openChecks} offene Punkt(e); bitte begründen.` : ''}`
          : 'Das Jahr wird wieder änderbar. Die Begründung wird festgehalten.'
      }
      submitLabel={mode === 'lock' ? 'Sperren' : 'Entsperren'}
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      pending={save.isPending}
      error={save.error}
    >
      <Field label={needReason ? 'Begründung' : 'Begründung (optional)'}>{(id) => <Input id={id} required={needReason} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
    </FormDialog>
  );
}
