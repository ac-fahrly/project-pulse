/**
 * 9.3 Kostenstellendetails eines Projekts: Soll/Ist für Stunden, Kosten und Honorar je Phase, Einzelbuchungen im
 * gewählten Zeitraum (mit Sprung zur Korrektur in der Zeiterfassung), Prognosen (8.3), Budget nach Nachunternehmern
 * und Marge, kalkulierte vs. geleistete Stunden je Mitarbeiter und Phase, Nachkalkulation mit Abschlussprüfung.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AlertTriangleIcon, CheckCircle2Icon, CircleDashedIcon, XCircleIcon } from 'lucide-react';
import { useState } from 'react';
import { Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, Field, FormError, Section, Table, Td, Th, Tr } from '@/components/ui/form';
import { fmtDate, fmtEuro, fmtPct, today } from '@/lib/format';
import { q } from '@/lib/queries';
import type { ClosingCheck, PhaseFigures, ProjectControlling, ProjectDetail } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Hours, Money, RATE_SOURCE_LABELS, TrafficDot } from './controlling-ui';

const yearStart = () => `${today().slice(0, 4)}-01-01`;
const lastMonth = () => {
  const d = new Date(`${today().slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  const from = d.toISOString().slice(0, 10);
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  return { from, to: end };
};

export function ControllingTab({ p }: { p: ProjectDetail }) {
  const [period, setPeriod] = useState({ from: '', to: '' });
  const data = useQuery(q.projectControlling(p.id, period.from, period.to));
  const d = data.data;
  if (data.error) return <FormError error={data.error} />;
  if (!d) return null;
  return (
    <div className="space-y-8">
      <KpiGrid d={d} />
      {d.warnings.length > 0 && <WarningList d={d} />}
      {d.invoices.length > 0 && (
        <Section title="Offene Rechnungen (7.3, 7.4)">
          <Table>
            <thead><tr><Th>Rechnung</Th><Th>Datum</Th><Th>fällig</Th><Th num>Brutto</Th><Th num>offen</Th><Th>Mahnstand</Th></tr></thead>
            <tbody>
              {d.invoices.map((i) => (
                <Tr key={i.id}>
                  <Td className="num"><Link to="/abrechnung/rechnungen/$invoiceId" params={{ invoiceId: i.id }} className="hover:underline">{i.number}</Link></Td>
                  <Td className="num">{fmtDate(i.invoiceDate)}</Td>
                  <Td className={cn('num', i.overdue && 'font-medium text-red-700 dark:text-red-400')}>{fmtDate(i.dueDate)}</Td>
                  <Td num><Money cents={i.grossCents} /></Td>
                  <Td num><Money cents={i.openCents} /></Td>
                  <Td className="text-xs">{i.dunningLevel ? `Stufe ${i.dunningLevel}` : '—'}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </Section>
      )}
      <PhaseTable d={d} />
      <HoursMatrix d={d} />
      <Section
        title="Einzelbuchungen (9.3)"
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <Field label="von" className="w-36">{(id) => <Input id={id} type="date" value={period.from} onChange={(e) => setPeriod({ ...period, from: e.target.value })} />}</Field>
            <Field label="bis" className="w-36">{(id) => <Input id={id} type="date" value={period.to} onChange={(e) => setPeriod({ ...period, to: e.target.value })} />}</Field>
            <Button size="sm" variant="ghost" onClick={() => setPeriod(lastMonth())}>Vormonat</Button>
            <Button size="sm" variant="ghost" onClick={() => setPeriod({ from: yearStart(), to: '' })}>lfd. Jahr</Button>
            <Button size="sm" variant="ghost" onClick={() => setPeriod({ from: '', to: '' })}>gesamt</Button>
          </div>
        }
      >
        <Bookings d={d} />
      </Section>
      <PostCalculation d={d} />
    </div>
  );
}

function Tile({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="rounded-md border bg-card px-3 py-2" title={hint}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold">{children}</p>
    </div>
  );
}

function KpiGrid({ d }: { d: ProjectControlling }) {
  const t = d.totals;
  const k = t.kpis;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
      <Tile label="Kostensumme" hint="Personalkosten + direkte Kosten (8.3)"><Money cents={k.costSumCents} signed /></Tile>
      <Tile label="Kostenprognose" hint="Kostensumme / Fortschritt"><Money cents={k.costForecastCents} signed /></Tile>
      <Tile label="Ergebnis Prognose" hint="vereinbartes Honorar − Kostenprognose"><Money cents={k.resultForecastCents} signed /></Tile>
      <Tile label="Rentabilität Prognose" hint="Ergebnis Prognose ÷ vereinbartes Honorar">{fmtPct(k.profitabilityForecastPct)}</Tile>
      <Tile label="Stundenprognose" hint="Ist-Stunden / Fortschritt"><Hours minutes={k.hoursForecastMinutes} /> h</Tile>
      <Tile label="Stundenreserve" hint="Planstunden − Stundenprognose"><Hours minutes={k.hoursReserveMinutes} signed /> h</Tile>
      <Tile label="Kostenreserve" hint="vereinbartes Honorar − Kostensumme"><Money cents={k.costReserveCents} signed /></Tile>
      <Tile label="Fortschrittsergebnis" hint="erbrachte Leistung − Kostensumme"><Money cents={k.progressResultCents} signed /></Tile>
      <Tile label="Fortschritt − Stunden %">{k.progressResultPct === null ? '—' : `${Number(k.progressResultPct).toLocaleString('de-DE')} Pkt.`}</Tile>
      <Tile label="Abgerechnet / Stand" hint="Rechnungen der App netto / vereinbartes Honorar"><Money cents={k.billedCents} /> <span className="text-sm font-normal text-muted-foreground">{fmtPct(k.billingPct)}</span></Tile>
      <Tile label="Abrechenbar" hint="erbrachte Leistung − abgerechnetes Honorar"><Money cents={k.billableCents} /></Tile>
      <Tile label="Offene Forderungen" hint="offene Posten der Rechnungen des Projekts (7.3)"><Money cents={d.openReceivablesCents} /></Tile>
    </div>
  );
}

function WarningList({ d }: { d: ProjectControlling }) {
  const phaseName = (id: string | null) => (id ? (d.phases.find((p) => p.id === id)?.name ?? '') : 'Projekt');
  return (
    <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      {d.warnings.map((w) => (
        <p key={w.id} className="flex items-start gap-2">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <span>
            <span className="font-medium">{w.label}</span> · {phaseName(w.phaseId)}: {w.detail} <span className="text-muted-foreground">(seit {fmtDate(w.detectedOn)})</span>
          </span>
        </p>
      ))}
    </div>
  );
}

function PhaseTable({ d }: { d: ProjectControlling }) {
  const total = { ...d.totals, id: 'total', parentId: null, code: null, name: 'Projekt gesamt', depth: 0, isLeaf: false } as PhaseFigures & { id: string };
  const rows = [...d.phases, total];
  return (
    <Section title="Soll/Ist je Phase (Stunden, Kosten, Honorar)">
      <Table>
        <thead>
          <tr>
            <Th>Phase</Th>
            <Th num>Honorar</Th>
            <Th num>Plan h</Th>
            <Th num>Ist h</Th>
            <Th num>Std. %</Th>
            <Th num>Fortschritt</Th>
            <Th num className="hidden md:table-cell">Erbrachte Leistung</Th>
            <Th num className="hidden lg:table-cell">Personal­kosten</Th>
            <Th num className="hidden lg:table-cell">direkte Kosten</Th>
            <Th num>Kosten­summe</Th>
            <Th num className="hidden xl:table-cell">Stunden­prognose</Th>
            <Th num className="hidden xl:table-cell">Kosten­prognose</Th>
            <Th num>Ergebnis Prognose</Th>
            <Th num className="hidden xl:table-cell" title="Budget Nachunternehmer und sonstige Fremdleistungen (5.2)">NU-Budget</Th>
            <Th num className="hidden xl:table-cell" title="Marge aus der Budgetierung (5.2)">Marge</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const isTotal = r.id === 'total';
            return (
              <Tr key={r.id ?? 'none'} className={cn(isTotal && 'bg-muted/40 font-semibold', !r.isLeaf && !isTotal && 'font-medium')}>
                <Td>
                  <span style={{ paddingLeft: `${r.depth}rem` }} className="inline-block">
                    {r.code && <span className="num mr-1.5 text-muted-foreground">{r.code}</span>}
                    {r.name}
                  </span>
                </Td>
                <Td num><Money cents={r.agreedFeeCents} /></Td>
                <Td num><Hours minutes={r.planMinutes} /></Td>
                <Td num><Hours minutes={r.actualMinutes} /></Td>
                <Td num><span className="inline-flex items-center gap-1.5"><TrafficDot light={r.light} />{fmtPct(r.kpis.hoursPct, 0)}</span></Td>
                <Td num>{fmtPct(r.progressPct)}</Td>
                <Td num className="hidden md:table-cell"><Money cents={r.kpis.earnedValueCents} /></Td>
                <Td num className="hidden lg:table-cell"><Money cents={r.personnelCents} signed /></Td>
                <Td num className="hidden lg:table-cell"><Money cents={r.directCents} signed /></Td>
                <Td num><Money cents={r.kpis.costSumCents} signed /></Td>
                <Td num className="hidden xl:table-cell"><Hours minutes={r.kpis.hoursForecastMinutes} /></Td>
                <Td num className="hidden xl:table-cell"><Money cents={r.kpis.costForecastCents} signed /></Td>
                <Td num><Money cents={r.kpis.resultForecastCents} signed /></Td>
                <Td num className="hidden xl:table-cell"><Money cents={r.subcontractorCents === null ? null : r.subcontractorCents + (r.otherExternalCents ?? 0)} /></Td>
                <Td num className="hidden xl:table-cell"><Money cents={r.marginCents} /></Td>
              </Tr>
            );
          })}
        </tbody>
      </Table>
      {d.totals.unratedMinutes > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {(d.totals.unratedMinutes / 60).toLocaleString('de-DE')} h ohne Satz: Für den ersten Monat mit erfassten Zeiten lässt sich noch kein Satz aus den Vormonaten berechnen (8.1).
          Diese Stunden sind in den Personalkosten nicht bewertet; bei Bedarf einen Satz von Hand hinterlegen.
        </p>
      )}
      {!d.canSeeCosts && <p className="text-xs text-muted-foreground">Kosten und Ergebnisse nur mit dem Recht „Auswertungen sehen“.</p>}
    </Section>
  );
}

function HoursMatrix({ d }: { d: ProjectControlling }) {
  const leaves = d.phases.filter((p) => p.isLeaf);
  if (d.hoursMatrix.length === 0) return null;
  const key = (id: string | null) => id ?? '';
  return (
    <Section title={`Kalkulierte vs. geleistete Stunden je Mitarbeiter und Phase (Ampel ab ${d.options.trafficYellowPct} / ${d.options.trafficRedPct} %)`}>
      <Table>
        <thead>
          <tr>
            <Th>Mitarbeiter</Th>
            {leaves.map((p) => <Th key={key(p.id)} num title={p.name}>{p.code ?? p.name}</Th>)}
            <Th num>Summe</Th>
          </tr>
        </thead>
        <tbody>
          {d.hoursMatrix.map((e) => (
            <Tr key={e.employeeId}>
              <Td className="whitespace-nowrap">{e.employee}</Td>
              {leaves.map((p) => <Td key={key(p.id)} num>{e.byPhase[key(p.id)] ? <Hours minutes={e.byPhase[key(p.id)]!} /> : <span className="text-muted-foreground">·</span>}</Td>)}
              <Td num className="font-medium"><Hours minutes={e.total} /></Td>
            </Tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="bg-muted/40 font-semibold">
            <Td>geleistet</Td>
            {leaves.map((p) => <Td key={key(p.id)} num><span className="inline-flex items-center gap-1.5"><TrafficDot light={p.light} /><Hours minutes={p.actualMinutes} /></span></Td>)}
            <Td num><Hours minutes={d.totals.actualMinutes} /></Td>
          </tr>
          <tr className="text-muted-foreground">
            <Td>kalkuliert</Td>
            {leaves.map((p) => <Td key={key(p.id)} num><Hours minutes={p.planMinutes} /></Td>)}
            <Td num><Hours minutes={d.totals.planMinutes} /></Td>
          </tr>
        </tfoot>
      </Table>
      <p className="text-xs text-muted-foreground">
        Kalkuliert sind die Planstunden der Phase aus der Budgetierung (5.2). Planstunden je Mitarbeiter gibt es erst mit der Ressourcenplanung (spätere Ausbaustufe).
      </p>
    </Section>
  );
}

function Bookings({ d }: { d: ProjectControlling }) {
  const phase = (id: string | null) => {
    const p = id ? d.phases.find((x) => x.id === id) : null;
    return p ? [p.code, p.name].filter(Boolean).join(' ') : 'ohne Phase';
  };
  const h = d.period;
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Stunden (bewertet je Mitarbeiter, Monat und Phase, 8.2)</h4>
        {h.hours.length === 0 ? (
          <EmptyState>Keine Stunden im Zeitraum.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Monat</Th>
                <Th>Mitarbeiter</Th>
                <Th>Phase</Th>
                <Th num>Stunden</Th>
                <Th num className="hidden md:table-cell">Satz</Th>
                <Th className="hidden md:table-cell">Satzart</Th>
                <Th num>Betrag</Th>
                <Th className="w-24" />
              </tr>
            </thead>
            <tbody>
              {h.hours.map((r, i) => (
                <Tr key={i}>
                  <Td className="num">{r.month.slice(5, 7)}/{r.month.slice(0, 4)}</Td>
                  <Td className="whitespace-nowrap">{r.employee}</Td>
                  <Td className="text-muted-foreground">{phase(r.phaseId)}</Td>
                  <Td num><Hours minutes={r.minutes} /></Td>
                  <Td num className="hidden md:table-cell">{r.rateCents ? fmtEuro(r.rateCents) : '—'}</Td>
                  <Td className={cn('hidden text-xs md:table-cell', r.rateSource === 'missing' ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>
                    {r.rateKind === 'project' ? 'Projektstundensatz' : r.rateKind === 'employee_cost' ? 'Mitarbeiterkostensatz' : r.rateKind === 'freelancer' ? 'vereinbarter Satz' : 'nicht bewertet'}
                    {r.rateSource !== 'none' && ` · ${RATE_SOURCE_LABELS[r.rateSource]}`}
                  </Td>
                  <Td num><Money cents={r.amountCents} signed /></Td>
                  <Td className="text-right">
                    <Button size="sm" variant="ghost" asChild>
                      <Link to="/erfassung/zeiten" search={{ employeeId: r.employeeId, month: r.month.slice(0, 7) }}>Zeiten</Link>
                    </Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-muted/40 font-semibold">
                <Td colSpan={3}>Summe</Td>
                <Td num><Hours minutes={h.totals.minutes} /></Td>
                <Td className="hidden md:table-cell" />
                <Td className="hidden md:table-cell" />
                <Td num><Money cents={h.totals.personnelCents} signed /></Td>
                <Td />
              </tr>
            </tfoot>
          </Table>
        )}
      </div>
      {d.canSeeCosts && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Kosten (direkt auf das Projekt gebucht, 6.3)</h4>
          {h.postings.length === 0 ? (
            <EmptyState>Keine Kostenbuchungen im Zeitraum.</EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Datum</Th>
                  <Th>Text</Th>
                  <Th className="hidden md:table-cell">Kostenart</Th>
                  <Th>Phase</Th>
                  <Th num>Betrag</Th>
                </tr>
              </thead>
              <tbody>
                {h.postings.map((r) => (
                  <Tr key={r.id}>
                    <Td className="num">{fmtDate(r.date)}</Td>
                    <Td>{r.text ?? '—'}{r.documentNo && <span className="ml-1.5 text-xs text-muted-foreground">{r.documentNo}</span>}{r.isImputed && <span className="ml-1.5 text-xs text-muted-foreground">(kalkulatorisch)</span>}</Td>
                    <Td className="hidden text-muted-foreground md:table-cell">{r.costType}</Td>
                    <Td className="text-muted-foreground">{phase(r.phaseId)}</Td>
                    <Td num><Money cents={r.amountCents} signed /></Td>
                  </Tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-muted/40 font-semibold">
                  <Td colSpan={4}>Summe</Td>
                  <Td num><Money cents={h.totals.directCents} signed /></Td>
                </tr>
              </tfoot>
            </Table>
          )}
        </div>
      )}
    </div>
  );
}

const CHECK_ICON = (ok: boolean | null) =>
  ok === true ? <CheckCircle2Icon className="size-4 text-emerald-600" /> : ok === false ? <XCircleIcon className="size-4 text-red-600" /> : <CircleDashedIcon className="size-4 text-muted-foreground" />;

export function ClosingChecks({ checks }: { checks: ClosingCheck[] }) {
  return (
    <ul className="space-y-1.5 text-sm">
      {checks.map((c) => (
        <li key={c.key} className="flex items-start gap-2">
          <span className="mt-0.5">{CHECK_ICON(c.ok)}</span>
          <span>
            {c.label}
            {c.detail && <span className="text-muted-foreground"> – {c.detail}</span>}
            {c.ok === null && <span className="text-muted-foreground"> – prüfbar mit {c.key === 'subcontractors' ? 'den Nachunternehmern (spätere Ausbaustufe)' : 'den Rechnungen'}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function PostCalculation({ d }: { d: ProjectControlling }) {
  const k = d.totals.kpis;
  return (
    <Section title="Nachkalkulation (9.3)">
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-2 rounded-md border bg-card p-4">
          <h4 className="text-sm font-medium">Abschlussprüfung</h4>
          <ClosingChecks checks={d.closing} />
          <p className="text-xs text-muted-foreground">Beim Wechsel auf „abgeschlossen“ werden offene Punkte angezeigt; der Abschluss ist trotzdem mit Begründung möglich.</p>
        </div>
        <div className="space-y-2 rounded-md border bg-card p-4">
          <h4 className="text-sm font-medium">Projektergebnis</h4>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">vereinbartes Honorar</dt><dd className="text-right"><Money cents={d.totals.agreedFeeCents} /></dd>
            <dt className="text-muted-foreground">Kostensumme</dt><dd className="text-right"><Money cents={k.costSumCents} signed /></dd>
            <dt className="text-muted-foreground">Ergebnis aktuell</dt><dd className="text-right"><Money cents={k.resultCurrentCents} signed /></dd>
            <dt className="text-muted-foreground">Ergebnis Prognose</dt><dd className="text-right font-medium"><Money cents={k.resultForecastCents} signed /></dd>
            <dt className="text-muted-foreground">Rentabilität Prognose</dt><dd className="num text-right">{fmtPct(k.profitabilityForecastPct)}</dd>
            {d.project.profitMarginPct !== null && (<><dt className="text-muted-foreground">Zielmarge</dt><dd className="num text-right">{fmtPct(d.project.profitMarginPct)}</dd></>)}
          </dl>
          <p className="text-xs text-muted-foreground">Vollkostensätze: Die Summe der Projektergebnisse ergibt nicht das Büroergebnis (8.3).</p>
        </div>
        <div className="space-y-2 rounded-md border bg-card p-4">
          <h4 className="text-sm font-medium">Stunden je Messgröße</h4>
          {d.measures.length === 0 ? (
            <p className="text-sm text-muted-foreground">Keine Messgrößen erfasst (Reiter „Messgrößen und Marker“).</p>
          ) : (
            <table className="w-full text-sm">
              <thead><tr className="text-xs text-muted-foreground"><th className="text-left font-medium">Messgröße</th><th className="text-right font-medium">Plan h/Einheit</th><th className="text-right font-medium">Ist h/Einheit</th></tr></thead>
              <tbody>
                {d.measures.map((m) => (
                  <tr key={m.key}>
                    <td>{m.label} <span className="num text-xs text-muted-foreground">{Number(m.value).toLocaleString('de-DE')} {m.unit}</span></td>
                    <td className="num text-right">{m.planHoursPer === null ? '—' : Number(m.planHoursPer).toLocaleString('de-DE', { maximumFractionDigits: 3 })}</td>
                    <td className="num text-right">{m.actualHoursPer === null ? '—' : Number(m.actualHoursPer).toLocaleString('de-DE', { maximumFractionDigits: 3 })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="text-xs text-muted-foreground">Erfahrungswerte (Stundenanteile je Leistungsphase als Vorschlag für die Budgetierung) folgen in einer späteren Ausbaustufe.</p>
        </div>
      </div>
    </Section>
  );
}
