/**
 * 9.2 Zielkontrolle je Team: Soll-Ist je Kennzahl monatlich und kumuliert, absolut und je FTE, Abweichung in € und %
 * mit Ampel, Hochrechnung bis Jahresende aus Ist und Forecast (8.5); Akquise mit Frühindikatoren.
 * Übersicht aller Teams nebeneinander, Detail je Team bis auf Projektebene.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Button } from '@/components/ui/button';
import { EmptyState, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { fmtDate, fmtEuro, fmtPct } from '@/lib/format';
import { q } from '@/lib/queries';
import { TARGET_KPI_LABELS, type Acquisition, type KpiControl, type TargetControl, type TargetKpi } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';
import { BulletBar, DeviationText, monthLabel, StatusLight, YearSelect } from './ziele-ui';

const KPIS: TargetKpi[] = ['order_intake', 'revenue', 'payments'];

export function TargetControlPage() {
  const [year, setYear] = useState(new Date().getFullYear());
  const data = useQuery(q.targetControl(year));
  const [teamId, setTeamId] = useState<string | null>(null);
  const d = data.data;
  const selected = d?.teams.find((t) => t.teamId === teamId) ?? null;
  return (
    <PageBody className="max-w-7xl">
      <HeaderActions><YearSelect year={year} onChange={(y) => { setYear(y); setTeamId(null); }} /></HeaderActions>
      <FormError error={data.error} />
      {d && (
        <>
          <p className="text-sm text-muted-foreground">
            Stichtag {fmtDate(d.stichtag)} · {d.version ? `Zielversion ${d.version.versionNo}` : 'noch keine freigegebenen Ziele'} · Ampel grün ab {d.options.greenPct} %, rot unter {d.options.redPct} % Abweichung.
            Umsatz = Rechnungen der App netto nach Rechnungsdatum, Zahlungseingang nach Zahlungsdatum; Hochrechnung aus Ist und Forecast (8.5).
          </p>
          {d.teams.length === 0 ? (
            <EmptyState>Keine Teams sichtbar.</EmptyState>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {d.teams.map((t) => (
                <TeamCard key={t.teamId} name={t.teamName} fte={t.avgTargetFteYtd} kpis={t.kpis} acquisition={t.acquisition} selected={t.teamId === teamId} onSelect={() => setTeamId(t.teamId === teamId ? null : t.teamId)} />
              ))}
              {d.totals.map((x) => (
                <TeamCard key={x.id} name={x.name} kpis={x.kpis as Record<TargetKpi, KpiControl>} total />
              ))}
            </div>
          )}
          {selected && <TeamDetail d={d} team={selected} />}
        </>
      )}
    </PageBody>
  );
}

function TeamCard({
  name,
  fte,
  kpis,
  acquisition,
  selected,
  onSelect,
  total,
}: {
  name: string;
  fte?: string | null;
  kpis: Record<TargetKpi, KpiControl>;
  acquisition?: Acquisition;
  selected?: boolean;
  onSelect?: () => void;
  total?: boolean;
}) {
  return (
    <section className={cn('space-y-3 rounded-lg border bg-card p-4', selected && 'ring-2 ring-primary', total && 'bg-muted/30')}>
      <header className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">{name}</h3>
        {fte && <span className="num text-xs text-muted-foreground">Ziel-FTE Ø {Number(fte).toLocaleString('de-DE')}</span>}
      </header>
      {KPIS.map((k) => {
        const x = kpis[k];
        return (
          <div key={k} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="font-medium">{TARGET_KPI_LABELS[k]}</span>
              {x.actualAvailable ? <StatusLight light={x.light} /> : <span className="text-xs text-muted-foreground">Ist ab Phase 7</span>}
            </div>
            {x.actualAvailable ? (
              <>
                <BulletBar actual={x.actualToDate} target={x.targetToDate} label={TARGET_KPI_LABELS[k]} />
                <p className="flex flex-wrap justify-between gap-x-3 text-xs">
                  <span>Ist <span className="num">{fmtEuro(x.actualToDate)}</span> / Ziel <span className="num">{fmtEuro(x.targetToDate)}</span></span>
                  <DeviationText d={x.targetDeviation} />
                </p>
                {x.targetPerFte !== undefined && x.targetPerFte !== null && (
                  <p className="text-xs text-muted-foreground">
                    je FTE: Ist <span className="num">{fmtEuro(x.actualPerFte)}</span> / Ziel <span className="num">{fmtEuro(x.targetPerFte)}</span>
                  </p>
                )}
                <p className="flex flex-wrap items-center justify-between gap-x-3 text-xs text-muted-foreground">
                  <span>Hochrechnung <span className="num">{fmtEuro(x.projection)}</span> · Jahresziel <span className="num">{fmtEuro(x.yearTarget)}</span></span>
                  <StatusLight light={x.expectationLight} compact label={`Zielerwartung ${x.expectation.pct ?? '—'} %`} />
                </p>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                Ziel kumuliert <span className="num">{fmtEuro(x.targetToDate)}</span> · Jahresziel <span className="num">{fmtEuro(x.yearTarget)}</span>
                {x.forecastToDate !== null && <> · Forecast bisher <span className="num">{fmtEuro(x.forecastToDate)}</span></>}
              </p>
            )}
          </div>
        );
      })}
      {acquisition && (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 border-t pt-2 text-xs">
          <dt className="text-muted-foreground">offene Angebote</dt>
          <dd className="num text-right">{fmtEuro(acquisition.openOffersCents)} ({acquisition.offers})</dd>
          <dt className="text-muted-foreground">gewichtet</dt>
          <dd className="num text-right">{fmtEuro(acquisition.weightedOffersCents)}</dd>
          <dt className="text-muted-foreground">fällige Wiedervorlagen</dt>
          <dd className="num text-right">{acquisition.dueFollowUps}</dd>
          <dt className="text-muted-foreground">Trefferquote</dt>
          <dd className="num text-right">{fmtPct(acquisition.hitRatePct)} <span className="text-muted-foreground">({acquisition.won}/{acquisition.decided})</span></dd>
        </dl>
      )}
      {onSelect && (
        <Button size="sm" variant="ghost" className="w-full" onClick={onSelect} aria-expanded={selected}>
          {selected ? 'Detail schließen' : 'Detail je Monat und Projekt'}
        </Button>
      )}
    </section>
  );
}

function TeamDetail({ d, team }: { d: TargetControl; team: TargetControl['teams'][number] }) {
  const [kpi, setKpi] = useState<TargetKpi>('order_intake');
  const detail = useQuery(q.targetControlTeam(d.year, team.teamId));
  const k = team.kpis[kpi];
  let cumT = 0;
  let cumA = 0;
  const offers = d.offers.filter((o) => o.teamId === team.teamId);
  return (
    <Section
      title={`${team.teamName}: Monate und Projekte`}
      actions={
        <Select className="h-8 w-auto" value={kpi} onChange={(e) => setKpi(e.target.value as TargetKpi)} aria-label="Kennzahl">
          {KPIS.map((x) => <option key={x} value={x}>{TARGET_KPI_LABELS[x]}</option>)}
        </Select>
      }
    >
      <Table>
        <thead>
          <tr>
            <Th>Monat</Th>
            <Th num>Ziel-FTE</Th>
            <Th num>Ziel</Th>
            <Th num>Ist</Th>
            {kpi !== 'order_intake' && <Th num>Forecast</Th>}
            {kpi !== 'order_intake' && <Th num title="Fassung zum Quartalsbeginn (8.5)">Forecast zum Quartalsbeginn</Th>}
            <Th num>Ziel kumuliert</Th>
            <Th num>Ist kumuliert</Th>
          </tr>
        </thead>
        <tbody>
          {k.months.map((m) => {
            cumT += m.targetCents;
            cumA += m.actualCents;
            const past = m.month <= d.stichtag;
            return (
              <Tr key={m.month} className={cn(!past && 'text-muted-foreground')}>
                <Td>{monthLabel(m.month)}</Td>
                <Td num>{m.targetFte ? Number(m.targetFte).toLocaleString('de-DE', { maximumFractionDigits: 2 }) : '—'}</Td>
                <Td num>{fmtEuro(m.targetCents)}</Td>
                <Td num>{k.actualAvailable ? (past ? fmtEuro(m.actualCents) : '') : '—'}</Td>
                {kpi !== 'order_intake' && <Td num>{m.forecastCents === null ? '' : fmtEuro(m.forecastCents)}</Td>}
                {kpi !== 'order_intake' && <Td num>{m.forecastAtQuarterStartCents === null ? '' : fmtEuro(m.forecastAtQuarterStartCents)}</Td>}
                <Td num>{fmtEuro(cumT)}</Td>
                <Td num>{k.actualAvailable && past ? fmtEuro(cumA) : ''}</Td>
              </Tr>
            );
          })}
        </tbody>
      </Table>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-2">
          <h4 className="text-sm font-medium">Projekte des Teams (Auftragseingang und Forecast {d.year})</h4>
          {!detail.data || detail.data.rows.length === 0 ? (
            <EmptyState>Keine Projekte mit Auftragseingang oder Forecast.</EmptyState>
          ) : (
            <Table>
              <thead><tr><Th>Projekt</Th><Th num>Auftragseingang</Th><Th num>Forecast</Th></tr></thead>
              <tbody>
                {detail.data.rows.map((r) => (
                  <Tr key={r.projectId}>
                    <Td>
                      <Link to="/projekte/$projectId" params={{ projectId: r.projectId }} search={{ tab: 'controlling' }} className="hover:underline">
                        <span className="num mr-1.5 text-muted-foreground">{r.number}</span>{r.name}
                      </Link>
                    </Td>
                    <Td num>{fmtEuro(r.orderIntakeSum)}</Td>
                    <Td num>{fmtEuro(r.forecastSum)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
        <div className="space-y-2">
          <h4 className="text-sm font-medium">Offene Angebote (Frühindikator, 4.2.3)</h4>
          {offers.length === 0 ? (
            <EmptyState>Keine offenen Angebote.</EmptyState>
          ) : (
            <Table>
              <thead><tr><Th>Projekt</Th><Th num>Summe</Th><Th num>Wahrsch.</Th><Th>Wiedervorlage</Th></tr></thead>
              <tbody>
                {offers.map((o) => (
                  <Tr key={o.projectId}>
                    <Td>
                      <Link to="/projekte/$projectId" params={{ projectId: o.projectId }} search={{ tab: 'status' }} className="hover:underline">
                        <span className="num mr-1.5 text-muted-foreground">{o.number}</span>{o.name}
                      </Link>
                    </Td>
                    <Td num>{fmtEuro(o.amountCents)}</Td>
                    <Td num>{fmtPct(o.probabilityPct, 0)}</Td>
                    <Td className={cn('num', o.followUpDue && 'font-medium text-amber-700 dark:text-amber-400')}>{fmtDate(o.followUpDate)}{o.followUpDue && ' (fällig)'}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      </div>
    </Section>
  );
}
