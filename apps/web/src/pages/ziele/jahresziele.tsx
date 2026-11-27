/**
 * Kap. 3 Jahresziele: Ziele je FTE je Team und Kennzahl (3.2), hochgerechnet mit den Ziel-FTE (3.1.3);
 * Akquisebedarf als Vorschlag (3.3); Freigabe sperrt, Änderungen als neue Version mit Begründung (3.4);
 * Protokoll der automatischen Anpassungen.
 */
import { useQuery } from '@tanstack/react-query';
import { LockIcon } from 'lucide-react';
import { useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, Field, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { centsToInput, fmtDate, fmtEuro, parseEuro } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { TARGET_KPI_LABELS, type TargetKpi, type TargetsYear } from '@/lib/types';
import { PageBody } from '@/pages/page-body';
import { monthLabel, YearSelect } from './ziele-ui';

const KPIS: TargetKpi[] = ['revenue', 'payments', 'order_intake'];
const fte = (v: string | null) => (v === null ? '—' : Number(v).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

export function AnnualTargetsPage() {
  const [year, setYear] = useState(new Date().getFullYear());
  const data = useQuery(q.targets(year));
  const t = data.data;
  return (
    <PageBody className="max-w-7xl">
      <HeaderActions><YearSelect year={year} onChange={setYear} /></HeaderActions>
      <FormError error={data.error} />
      {t && <TargetsBody key={`${year}-${t.shownSetId ?? 'none'}-${t.sets.length}`} t={t} />}
    </PageBody>
  );
}

function TargetsBody({ t }: { t: TargetsYear }) {
  const draft = t.sets.find((s) => s.status === 'draft') ?? null;
  const released = t.sets.filter((s) => s.status === 'released');
  const keys = [['targets'], ['target-control'], ['dashboard']];
  const editing = !!draft && t.canEdit;
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(t.teams.flatMap((team) => KPIS.map((k) => [`${team.teamId}|${k}`, centsToInput(team.values[k].perFteCents)]))),
  );
  const [newOpen, setNewOpen] = useState(false);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [meta, setMeta] = useState({ validFrom: draft?.validFrom ?? (released.length ? t.currentMonth : `${t.year}-01-01`), reason: draft?.reason ?? '' });
  const [kpi, setKpi] = useState<TargetKpi>('revenue');
  const [inputError, setInputError] = useState<string | null>(null);

  const collect = () => {
    const out: { teamId: string; kpi: TargetKpi; amountPerFteCents: number }[] = [];
    for (const [key, text] of Object.entries(values)) {
      if (text.trim() === '') continue;
      const cents = parseEuro(text);
      if (cents === null) throw new Error(`Ungültiger Betrag: ${text}`);
      const [teamId, k] = key.split('|') as [string, TargetKpi];
      out.push({ teamId, kpi: k, amountPerFteCents: cents });
    }
    return out;
  };
  const saveDraft = useApiMutation(() => ({ path: `/targets/${t.year}/draft`, method: 'PUT', body: { values: collect() } }), keys);
  const createDraft = useApiMutation(
    () => ({ path: `/targets/${t.year}/draft`, method: 'PUT', body: { validFrom: meta.validFrom, reason: meta.reason || undefined, values: [] } }),
    keys,
  );
  const release = useApiMutation(() => ({ path: `/targets/${t.year}/release`, method: 'POST' }), keys);
  const saveReason = useApiMutation(() => ({ path: `/targets/${t.year}/draft`, method: 'PUT', body: { reason: meta.reason || undefined, values: collect() } }), keys);
  const discard = useApiMutation(() => ({ path: `/targets/${t.year}/draft`, method: 'DELETE' }), keys);

  const sumYear = (k: TargetKpi) => t.teams.reduce((s, team) => s + team.values[k].yearCents, 0);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {t.sets.length === 0 ? (
          <p className="text-sm text-muted-foreground">Für {t.year} sind noch keine Ziele festgelegt.</p>
        ) : (
          t.sets.map((s) => (
            <Badge key={s.id} variant={s.status === 'draft' ? 'outline' : s.id === released.at(-1)?.id ? 'default' : 'muted'}>
              Version {s.versionNo} · {s.status === 'draft' ? 'Entwurf' : `freigegeben ${fmtDate(s.releasedAt)}`} · gilt ab {monthLabel(s.validFrom)} {s.validFrom.slice(0, 4)}
              {s.reason && ` · ${s.reason}`}
            </Badge>
          ))
        )}
        <div className="ml-auto flex gap-2">
          {t.canEdit && !draft && (
            <Button size="sm" onClick={() => (released.length ? setNewOpen(true) : createDraft.mutate())}>
              {released.length ? 'Neue Version anlegen' : 'Ziele festlegen'}
            </Button>
          )}
          {editing && (
            <>
              <Button size="sm" variant="ghost" onClick={() => discard.mutate()} disabled={discard.isPending}>Entwurf verwerfen</Button>
              <Button size="sm" variant="outline" onClick={() => { setInputError(null); try { collect(); saveDraft.mutate(); } catch (e) { setInputError((e as Error).message); } }} disabled={saveDraft.isPending}>Entwurf speichern</Button>
              <Button size="sm" onClick={() => setReleaseOpen(true)}>Freigeben …</Button>
            </>
          )}
        </div>
      </div>
      <FormError error={inputError ?? saveDraft.error ?? createDraft.error ?? discard.error} />

      <Section title={`Ziele je FTE und Jahresziele der Teams (3.2)${draft ? ' – Entwurf' : ''}`}>
        {t.teams.length === 0 ? (
          <EmptyState>Keine Teams mit Zielen sichtbar.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Team</Th>
                <Th num title="Durchschnitt der Ziel-FTE im Jahr (3.1.3)">Ziel-FTE Ø</Th>
                {KPIS.map((k) => (
                  <Th key={k} num colSpan={2} className="text-center">{TARGET_KPI_LABELS[k]}</Th>
                ))}
                <Th num title="Umsatzziel − beauftragter, für das Jahr geplanter Honoraranteil (3.3)">Akquisebedarf</Th>
              </tr>
              <tr>
                <Th />
                <Th />
                {KPIS.map((k) => [<Th key={`${k}f`} num>je FTE</Th>, <Th key={`${k}y`} num>Jahr</Th>])}
                <Th num>Vorschlag je FTE</Th>
              </tr>
            </thead>
            <tbody>
              {t.teams.map((team) => (
                <Tr key={team.teamId}>
                  <Td className="font-medium">{team.teamName}</Td>
                  <Td num>{fte(team.avgTargetFte)}</Td>
                  {KPIS.map((k) => [
                    <Td key={`${k}f`} num>
                      {editing ? (
                        <Input
                          className="num h-8 w-28 text-right"
                          inputMode="decimal"
                          aria-label={`${TARGET_KPI_LABELS[k]} je FTE ${team.teamName}`}
                          value={values[`${team.teamId}|${k}`] ?? ''}
                          onChange={(e) => setValues({ ...values, [`${team.teamId}|${k}`]: e.target.value })}
                        />
                      ) : (
                        fmtEuro(team.values[k].perFteCents)
                      )}
                    </Td>,
                    <Td key={`${k}y`} num className="text-muted-foreground">{fmtEuro(team.values[k].yearCents)}</Td>,
                  ])}
                  <Td num>
                    <span title={`Umsatzziel ${fmtEuro(team.acquisition.revenueTargetCents)} − geplant ${fmtEuro(team.acquisition.plannedFeeCents)} = ${fmtEuro(team.acquisition.needCents)}`}>
                      {fmtEuro(team.acquisition.proposalPerFteCents)}
                    </span>
                    {editing && team.acquisition.proposalPerFteCents !== null && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="ml-1 h-7 px-2 text-xs"
                        onClick={() => setValues({ ...values, [`${team.teamId}|order_intake`]: centsToInput(team.acquisition.proposalPerFteCents) })}
                      >
                        übernehmen
                      </Button>
                    )}
                  </Td>
                </Tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-muted/40 font-semibold">
                <Td>Summe (3.2 Nr. 4)</Td>
                <Td />
                {KPIS.map((k) => [<Td key={`${k}f`} />, <Td key={`${k}y`} num>{fmtEuro(sumYear(k))}</Td>])}
                <Td />
              </tr>
            </tfoot>
          </Table>
        )}
        <p className="text-xs text-muted-foreground">
          Monatsziel = Ziel je FTE ÷ 12 × Ziel-FTE des Teams im Monat; Jahresziel = Summe der Monatsziele. Ändern sich die FTE, rechnet das Programm laufende und
          künftige Monate neu; abgelaufene Monate bleiben fest. Akquisebedarf: Auftragsreserve beauftragter Projekte zeitanteilig bis Projektende, Forecast-Monate
          gehen vor (Entscheidung Phase 6); Auftragsreserve = vereinbartes − abgerechnetes Honorar.
        </p>
      </Section>

      <Section
        title="Monatsziele und Ziel-FTE"
        actions={
          <Select className="h-8 w-auto" value={kpi} onChange={(e) => setKpi(e.target.value as TargetKpi)} aria-label="Kennzahl">
            {KPIS.map((k) => <option key={k} value={k}>{TARGET_KPI_LABELS[k]}</option>)}
          </Select>
        }
      >
        <Table>
          <thead>
            <tr>
              <Th>Team</Th>
              {t.teams[0]?.fteMonths.map((m) => <Th key={m.month} num>{monthLabel(m.month)}</Th>)}
            </tr>
          </thead>
          <tbody>
            {t.teams.map((team) => (
              <Tr key={team.teamId}>
                <Td className="whitespace-nowrap">
                  <span className="font-medium">{team.teamName}</span>
                  <span className="block text-xs text-muted-foreground">Ziel-FTE</span>
                </Td>
                {team.fteMonths.map((m, i) => (
                  <Td key={m.month} num className="text-xs">
                    <span className="block text-sm">{fmtEuro(team.values[kpi].monthly[i]!).replace(/\s*€/, '')}</span>
                    <span className="text-muted-foreground" title={`operativ ${fte(m.operativeFte)} + Overhead-Anteil ${fte(m.overheadShare)}`}>
                      {m.frozen && <LockIcon className="mr-0.5 inline size-3" aria-label="festgehalten" />}
                      {fte(m.frozen ? m.storedFte : m.targetFte)}
                    </span>
                  </Td>
                ))}
              </Tr>
            ))}
          </tbody>
        </Table>
        <p className="text-xs text-muted-foreground">Beträge in €. Schloss = abgelaufener Monat, festgehalten. Ziel-FTE = operative FTE + Overhead-Anteil der Organisationseinheit (3.1.3).</p>
      </Section>

      <Section title="Protokoll automatischer Anpassungen (3.4)">
        {t.log.length === 0 ? (
          <EmptyState>Noch keine Anpassungen.</EmptyState>
        ) : (
          <Table>
            <thead><tr><Th>am</Th><Th>Monat</Th><Th>Team</Th><Th>Ursache</Th><Th num>Ziel-FTE</Th><Th num>Umsatzziel</Th></tr></thead>
            <tbody>
              {t.log.map((l, i) => (
                <Tr key={i}>
                  <Td className="num">{fmtDate(l.at)}</Td>
                  <Td className="num">{monthLabel(l.month)} {l.month.slice(0, 4)}</Td>
                  <Td>{l.teamName}</Td>
                  <Td>{l.causeLabel}{l.employee && ` (${l.employee})`}</Td>
                  <Td num>{fte(l.oldFte)} → {fte(l.newFte)}</Td>
                  <Td num>{fmtEuro(l.oldAmountCents)} → {fmtEuro(l.newAmountCents)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Section>

      <FormDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        title="Neue Zielversion (3.4)"
        description="Die freigegebene Fassung bleibt sichtbar; die neue gilt ab dem gewählten Monat. Abgelaufene Monate bleiben unverändert."
        onSubmit={() => createDraft.mutate(undefined, { onSuccess: () => setNewOpen(false) })}
        pending={createDraft.isPending}
        error={createDraft.error}
      >
        <Field label="gilt ab Monat">
          {(id) => (
            <Select id={id} value={meta.validFrom} onChange={(e) => setMeta({ ...meta, validFrom: e.target.value })}>
              {Array.from({ length: 12 }, (_, i) => `${t.year}-${String(i + 1).padStart(2, '0')}-01`)
                .filter((m) => m >= t.currentMonth)
                .map((m) => <option key={m} value={m}>{monthLabel(m)} {t.year}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Begründung">{(id) => <Input id={id} required value={meta.reason} onChange={(e) => setMeta({ ...meta, reason: e.target.value })} />}</Field>
      </FormDialog>

      <FormDialog
        open={releaseOpen}
        onOpenChange={setReleaseOpen}
        title={`Ziele ${t.year} freigeben`}
        description="Nach der Freigabe sind die Ziele gesperrt; Änderungen gehen nur als neue Version mit Begründung."
        submitLabel="Freigeben"
        onSubmit={() => {
          setInputError(null);
          try {
            collect();
          } catch (e) {
            setInputError((e as Error).message);
            return;
          }
          saveReason.mutate(undefined, { onSuccess: () => release.mutate(undefined, { onSuccess: () => setReleaseOpen(false) }) });
        }}
        pending={saveReason.isPending || release.isPending}
        error={saveReason.error ?? release.error}
      >
        {draft && draft.versionNo > 1 && (
          <Field label="Begründung (Pflicht ab Version 2)">{(id) => <Input id={id} required value={meta.reason} onChange={(e) => setMeta({ ...meta, reason: e.target.value })} />}</Field>
        )}
        <p className="text-sm">
          Version {draft?.versionNo}, gilt ab {draft && `${monthLabel(draft.validFrom)} ${t.year}`}. Die eingegebenen Werte werden vorher gespeichert.
        </p>
      </FormDialog>
    </>
  );
}
