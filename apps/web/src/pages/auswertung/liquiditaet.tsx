/**
 * 9.4 Liquiditätsplan: Monatsmatrix nach Zahlungen (brutto, Startwert = letzter Kontostand) oder nach Bezugszeitraum
 * (Controlling-Sicht, netto); Ist und Plan; grafischer Verlauf des Kontostands; Filter nach Status, Projektleiter,
 * Team und Organisationseinheit; Ansicht nach Monat, Quartal oder Jahr.
 */
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Button } from '@/components/ui/button';
import { EmptyState, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { fmtDate, fmtEuro } from '@/lib/format';
import { q } from '@/lib/queries';
import { STATUS_LABELS, type Liquidity } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PageBody } from '@/pages/page-body';
import { monthLabel } from '@/pages/ziele/ziele-ui';

type Grain = 'month' | 'quarter' | 'year';

export function LiquidityPage() {
  const [view, setView] = useState<'payments' | 'accrual'>('payments');
  const [grain, setGrain] = useState<Grain>('month');
  const [months, setMonths] = useState(12);
  const [f, setF] = useState({ teamId: '', orgUnitId: '', managerId: '', status: '' });
  const params = new URLSearchParams({ view, months: String(months), ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) }).toString();
  const data = useQuery(q.liquidity(params));
  const lookups = useQuery(q.projectLookups);
  const org = useQuery(q.org);
  const d = data.data;
  return (
    <PageBody className="max-w-none">
      <HeaderActions>
        <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Sicht">
          {([['payments', 'nach Zahlungen'], ['accrual', 'nach Bezugszeitraum']] as const).map(([k, l]) => (
            <Button key={k} size="sm" variant={view === k ? 'secondary' : 'ghost'} className="h-7" aria-pressed={view === k} onClick={() => setView(k)}>{l}</Button>
          ))}
        </div>
        <Select className="h-8 w-auto" value={grain} onChange={(e) => setGrain(e.target.value as Grain)} aria-label="Ansicht">
          <option value="month">Monat</option>
          <option value="quarter">Quartal</option>
          <option value="year">Jahr</option>
        </Select>
        <Select className="h-8 w-auto" value={months} onChange={(e) => setMonths(Number(e.target.value))} aria-label="Zeitraum">
          <option value={12}>12 Monate</option>
          <option value={18}>18 Monate</option>
          <option value={24}>24 Monate</option>
        </Select>
      </HeaderActions>
      <div className="flex flex-wrap gap-2">
        <Select className="w-auto" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Status">
          <option value="">alle Status</option>
          {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select className="w-auto" value={f.managerId} onChange={(e) => setF({ ...f, managerId: e.target.value })} aria-label="Projektleiter">
          <option value="">alle Projektleiter</option>
          {lookups.data?.employees.map((e) => <option key={e.id} value={e.id}>{e.shortcode} – {e.name}</option>)}
        </Select>
        <Select className="w-auto" value={f.teamId} onChange={(e) => setF({ ...f, teamId: e.target.value })} aria-label="Team">
          <option value="">alle Teams</option>
          {org.data?.orgUnits.flatMap((u) => u.teams).filter((t) => !t.isOverhead).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        <Select className="w-auto" value={f.orgUnitId} onChange={(e) => setF({ ...f, orgUnitId: e.target.value })} aria-label="Organisationseinheit">
          <option value="">alle Organisationseinheiten</option>
          {org.data?.orgUnits.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </Select>
      </div>
      <FormError error={data.error} />
      {d && <Body d={d} grain={grain} />}
    </PageBody>
  );
}

function group(d: Liquidity, grain: Grain) {
  const key = (m: string) => (grain === 'month' ? m : grain === 'quarter' ? `${m.slice(0, 4)}-Q${Math.ceil(Number(m.slice(5, 7)) / 3)}` : m.slice(0, 4));
  const keys = [...new Set(d.months.map(key))];
  const label = (k: string) => (grain === 'month' ? `${monthLabel(k)} ${k.slice(2, 4)}` : grain === 'quarter' ? `${k.slice(5)} ${k.slice(0, 4)}` : k);
  const sum = (vals: number[]) => keys.map((k) => d.months.reduce((s, m, i) => (key(m) === k ? s + vals[i]! : s), 0));
  const lastOf = (vals: (number | null)[]) => keys.map((k) => {
    let v: number | null = null;
    d.months.forEach((m, i) => key(m) === k && vals[i] !== null && (v = vals[i]!));
    return v;
  });
  const isPlan = keys.map((k) => d.months.some((m) => key(m) === k && m >= d.current));
  return { keys, label, sum, lastOf, isPlan };
}

function Body({ d, grain }: { d: Liquidity; grain: Grain }) {
  const g = useMemo(() => group(d, grain), [d, grain]);
  const ins = d.rows.filter((r) => r.group === 'in');
  const outs = d.rows.filter((r) => r.group === 'out');
  const sumRows = (rows: Liquidity['rows']) => g.sum(d.months.map((_, i) => rows.reduce((s, r) => s + r.values[i]!, 0)));
  const money = (v: number | null) => (v === null ? '' : fmtEuro(v).replace(/\s*€/, ''));
  if (d.rows.length === 0) return <EmptyState>Keine Daten.</EmptyState>;
  const payments = d.view === 'payments';
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {payments
          ? `Bruttobeträge; Ist bis ${monthLabel(d.current)} ${d.current.slice(0, 4)}, danach Plan. ${d.startBalance ? `Startwert: Kontostand ${fmtEuro(d.startBalance.cents)} vom ${fmtDate(d.startBalance.date)}.` : 'Kein Kontostand erfasst (Offene Posten → Kontostände).'}`
          : 'Nettobeträge nach Bezugszeitraum (Rechnungsdatum, Buchungsmonat); geplanter Umsatz aus dem Forecast.'}
        {d.filtered && ' Filter aktiv: nur projektbezogene Zeilen (Personal, Bürokosten und Umsatzsteuer nur ohne Filter).'}
        {!d.showOffice && !d.filtered && ' Bürozeilen nur mit mandantenweitem Recht „Auswertungen sehen“.'}
      </p>
      {payments && d.balance && <BalanceChart d={d} />}
      <Section title={payments ? 'Liquidität nach Zahlungen' : 'Controlling-Sicht (Bezugszeitraum)'}>
        <Table>
          <thead>
            <tr>
              <Th className="sticky left-0 bg-muted">€</Th>
              {g.keys.map((k, i) => <Th key={k} num className={cn(g.isPlan[i] && 'bg-primary/5')}>{g.label(k)}{g.isPlan[i] && <span className="block text-[10px] font-normal">Plan</span>}</Th>)}
            </tr>
          </thead>
          <tbody>
            {[
              { title: payments ? 'Einzahlungen' : 'Erlöse', rows: ins },
              { title: payments ? 'Auszahlungen' : 'Kosten', rows: outs },
            ].map((block) => [
              ...block.rows.map((r) => (
                <Tr key={r.key}>
                  <Td className="sticky left-0 whitespace-nowrap bg-card">{r.label}</Td>
                  {g.sum(r.values).map((v, i) => <Td key={i} num className={cn(v < 0 && 'text-red-700 dark:text-red-400', g.isPlan[i] && 'bg-primary/5')}>{v === 0 ? '' : money(v)}</Td>)}
                </Tr>
              )),
              <tr key={`${block.title}-sum`} className="bg-muted/40 font-medium">
                <Td className="sticky left-0 bg-muted">Summe {block.title}</Td>
                {sumRows(block.rows).map((v, i) => <Td key={i} num>{money(v)}</Td>)}
              </tr>,
            ])}
            <tr className="font-semibold">
              <Td className="sticky left-0 bg-card">{payments ? 'Saldo (Cashflow)' : 'Ergebnis'}</Td>
              {g.sum(d.result).map((v, i) => <Td key={i} num className={cn(v < 0 && 'text-red-700 dark:text-red-400')}>{money(v)}</Td>)}
            </tr>
            {payments && d.balance && (
              <tr className="font-semibold">
                <Td className="sticky left-0 bg-card">Kontostand Monatsende</Td>
                {g.lastOf(d.balance).map((v, i) => <Td key={i} num className={cn(v !== null && v < 0 && 'text-red-700 dark:text-red-400')}>{money(v)}</Td>)}
              </tr>
            )}
          </tbody>
        </Table>
        {payments && (
          <p className="text-xs text-muted-foreground">
            Geplante Einzahlungen: offene Posten nach Fälligkeit (Überfälliges im laufenden Monat) und Forecast-Rechnungen × (1 + 19 % USt), verschoben um das Zahlungsziel des Auftraggebers.
            Auszahlungen: Lohnkosten (fortgeschrieben), Kostenbuchungen und freigegebene Nachunternehmer-Rechnungen brutto nach Fälligkeit bzw. Zahlung (ohne kalkulatorische), Umsatzsteuer-Zahllast laut Einrichtung. Ist-Auszahlungen vor dem CAMT-Import (Phase 8) aus den Buchungen.
          </p>
        )}
      </Section>
    </>
  );
}

/** Verlauf des Kontostands (eine Reihe; Plan gestrichelt, laufender Monat markiert), Werte per Hover. */
function BalanceChart({ d }: { d: Liquidity }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = d.months.map((m, i) => ({ m, v: d.balance![i] ?? null })).filter((p): p is { m: string; v: number } => p.v !== null);
  if (pts.length < 2) return null;
  const W = 900;
  const H = 180;
  const pad = { l: 64, r: 12, t: 12, b: 24 };
  const min = Math.min(0, ...pts.map((p) => p.v));
  const max = Math.max(...pts.map((p) => p.v), 1);
  const x = (i: number) => pad.l + (i / (pts.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);
  const cur = pts.findIndex((p) => p.m >= d.current);
  const path = (from: number, to: number) => pts.slice(from, to + 1).map((p, j) => `${j ? 'L' : 'M'}${x(from + j)},${y(p.v)}`).join(' ');
  const ticks = [min, (min + max) / 2, max];
  return (
    <figure className="rounded-md border bg-card p-3">
      <figcaption className="mb-1 text-sm font-medium">Kontostand Monatsende <span className="text-xs font-normal text-muted-foreground">(ab dem Monat des letzten Kontostands; gestrichelt = Plan)</span></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-44 w-full" role="img" aria-label="Verlauf des Kontostands" onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="stroke-border" strokeWidth={1} />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="fill-muted-foreground text-[11px]">{Math.round(t / 100_000).toLocaleString('de-DE')} T€</text>
          </g>
        ))}
        {min < 0 && <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} className="stroke-foreground/40" strokeWidth={1} />}
        {cur > 0 && <path d={path(0, cur)} fill="none" className="stroke-primary" strokeWidth={2} />}
        <path d={path(Math.max(0, cur), pts.length - 1)} fill="none" className="stroke-primary" strokeWidth={2} strokeDasharray="5 4" />
        {pts.map((p, i) => (
          <g key={p.m}>
            <text x={x(i)} y={H - 6} textAnchor="middle" className="fill-muted-foreground text-[11px]">{monthLabel(p.m)}</text>
            <rect x={x(i) - (W / pts.length) / 2} y={pad.t} width={W / pts.length} height={H - pad.t - pad.b} fill="transparent" onMouseEnter={() => setHover(i)} />
            {hover === i && <circle cx={x(i)} cy={y(p.v)} r={4} className="fill-primary stroke-card" strokeWidth={2} />}
          </g>
        ))}
      </svg>
      <p className="h-5 text-sm" aria-live="polite">{hover !== null && <>{monthLabel(pts[hover]!.m)} {pts[hover]!.m.slice(0, 4)}: <span className="num font-medium">{fmtEuro(pts[hover]!.v)}</span>{pts[hover]!.m >= d.current ? ' (Plan)' : ''}</>}</p>
    </figure>
  );
}
