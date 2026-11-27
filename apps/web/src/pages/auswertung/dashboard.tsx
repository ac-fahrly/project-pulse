/**
 * 9.1 Dashboard: Bürokennzahlen (8.4) und Zielkontrolle aller Teams (9.2) auf einen Blick, für den gewählten
 * Betrachtungszeitraum (Auswahl in der Kopfzeile). Ebenen nach Rechten: Mandant, Organisationseinheit, Team.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Input } from '@/components/ui/basics';
import { EmptyState, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { fmtDate, fmtEuro, fmtHours, fmtPct, today } from '@/lib/format';
import { q } from '@/lib/queries';
import { useModule } from '@/lib/modules';
import { TARGET_KPI_LABELS, type Dashboard, type OfficeRow, type TargetKpi } from '@/lib/types';
import { PageBody } from '@/pages/page-body';
import { DeviationText, StatusLight } from '@/pages/ziele/ziele-ui';

type Preset = 'ytd' | 'last_year' | 'last_quarter' | 'last_12' | 'custom';

function presetRange(p: Preset, t = today()): { from: string; to: string } {
  const y = Number(t.slice(0, 4));
  const m = Number(t.slice(5, 7));
  const iso = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10);
  switch (p) {
    case 'last_year':
      return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
    case 'last_quarter': {
      const qStart = Math.floor((m - 1) / 3) * 3 + 1;
      return { from: iso(y, qStart - 3, 1), to: iso(y, qStart, 0) };
    }
    case 'last_12':
      return { from: iso(y, m - 11, 1), to: t };
    default:
      return { from: `${y}-01-01`, to: t };
  }
}

export function DashboardPage() {
  const [preset, setPreset] = useState<Preset>('ytd');
  const [range, setRange] = useState(presetRange('ytd'));
  const data = useQuery(q.dashboard(range.from, range.to));
  const d = data.data;
  return (
    <PageBody className="max-w-7xl">
      <HeaderActions>
        <Select
          className="h-8 w-auto"
          value={preset}
          aria-label="Betrachtungszeitraum"
          onChange={(e) => {
            const p = e.target.value as Preset;
            setPreset(p);
            if (p !== 'custom') setRange(presetRange(p));
          }}
        >
          <option value="ytd">laufendes Jahr</option>
          <option value="last_quarter">letztes Quartal</option>
          <option value="last_12">letzte 12 Monate</option>
          <option value="last_year">Vorjahr</option>
          <option value="custom">eigener Zeitraum</option>
        </Select>
        {preset === 'custom' && (
          <>
            <Input type="date" className="h-8 w-36" aria-label="von" value={range.from} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} />
            <Input type="date" className="h-8 w-36" aria-label="bis" value={range.to} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
          </>
        )}
      </HeaderActions>
      <p className="text-sm text-muted-foreground">Zeitraum {fmtDate(range.from)} – {fmtDate(range.to)}</p>
      <FormError error={data.error} />
      {d && (
        <>
          {d.control && <ControlOverview c={d.control} />}
          {d.office.length > 0 ? <OfficeSection rows={d.office} /> : !d.control && <EmptyState>Für Ihre Rolle gibt es keine Bürokennzahlen (Recht „Auswertungen sehen“ für Team, OE oder Mandant).</EmptyState>}
        </>
      )}
    </PageBody>
  );
}

const KPIS: TargetKpi[] = ['order_intake', 'revenue', 'payments'];

function ControlOverview({ c }: { c: NonNullable<Dashboard['control']> }) {
  return (
    <Section title={`Zielkontrolle ${c.year} (kumuliert bis ${fmtDate(c.stichtag)})`} actions={<Link to="/ziele/kontrolle" className="text-sm text-primary hover:underline">Zur Zielkontrolle</Link>}>
      {!c.released ? (
        <EmptyState>Für {c.year} sind noch keine Ziele freigegeben.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Team</Th>
              {KPIS.map((k) => <Th key={k}>{TARGET_KPI_LABELS[k]}</Th>)}
              <Th num>Trefferquote</Th>
            </tr>
          </thead>
          <tbody>
            {c.teams.map((t) => (
              <Tr key={t.teamId}>
                <Td className="font-medium">{t.teamName}</Td>
                {KPIS.map((k) => {
                  const x = t.kpis[k];
                  return (
                    <Td key={k}>
                      {x.actualAvailable ? (
                        <div className="space-y-0.5">
                          <StatusLight light={x.light} />
                          <p className="text-xs"><span className="num">{fmtEuro(x.actualToDate)}</span> <span className="text-muted-foreground">von</span> <span className="num">{fmtEuro(x.targetToDate)}</span></p>
                          <DeviationText d={x.targetDeviation} className="text-xs" />
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">Ziel <span className="num">{fmtEuro(x.targetToDate)}</span></p>
                      )}
                    </Td>
                  );
                })}
                <Td num>{fmtPct(t.acquisition.hitRatePct)}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </Section>
  );
}

function Tile({ label, value, hint, pending }: { label: string; value: ReactNode; hint?: string; pending?: boolean }) {
  return (
    <div className="rounded-md border bg-card px-3 py-2" title={hint}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="num text-lg font-semibold">{pending ? <span className="text-sm font-normal text-muted-foreground">ab Phase 7</span> : value}</p>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">{children}</div>
    </div>
  );
}

const LEVEL_LABEL = { tenant: 'Mandant', org_unit: 'Organisationseinheit', team: 'Team' } as const;

function OfficeSection({ rows }: { rows: OfficeRow[] }) {
  const [id, setId] = useState(rows[0]!.id);
  const r = rows.find((x) => x.id === id) ?? rows[0]!;
  const k = r.kpis;
  const b = r.base;
  // MVP-Zuschnitt: Kosten-, Ergebnis- und Zeitkennzahlen brauchen Kostenbuchung bzw. Zeiterfassung
  const costsOn = useModule('costs');
  const timeOn = useModule('time');
  const oe = r.level !== 'team';
  return (
    <Section
      title="Bürokennzahlen (8.4)"
      actions={
        <Select className="h-8 w-auto" value={r.id} onChange={(e) => setId(e.target.value)} aria-label="Ebene">
          {rows.map((x) => <option key={x.id} value={x.id}>{LEVEL_LABEL[x.level]}: {x.name}</option>)}
        </Select>
      }
    >
      <p className="text-xs text-muted-foreground">
        FTE im Durchschnitt des Zeitraums: <span className="num">{Number(b.fte).toLocaleString('de-DE')}</span>
        {r.level === 'team' && ' (Ziel-FTE)'}.{costsOn && ' Ergebnis- und Kostenkennzahlen erst ab der Organisationseinheit (Gemeinkosten werden nicht auf Teams umgelegt).'}
      </p>
      <div className="space-y-5">
        <Group title="Akquise">
          <Tile label="Auftragseingang" value={fmtEuro(b.orderIntakeCents)} />
          <Tile label="Auftragseingang je FTE" value={fmtEuro(k.orderIntakePerFte)} />
          <Tile label="Trefferquote" value={`${fmtPct(k.hitRatePct)}`} hint={`${b.wonOffers} beauftragt von ${b.decidedOffers} entschiedenen Angeboten`} />
        </Group>
        <Group title="Umsatz">
          <Tile label="Umsatz" value={fmtEuro(b.revenueCents)} hint="Rechnungen der App netto nach Rechnungsdatum" pending={b.revenueCents === null} />
          <Tile label="Umsatz je FTE" value={fmtEuro(k.revenuePerFte)} pending={b.revenueCents === null} />
          <Tile label="Erbrachte Leistung (Veränderung)" value={fmtEuro(b.earnedValueChangeCents)} hint="Fortschritt × vereinbartes Honorar, Veränderung im Zeitraum" />
        </Group>
        {oe && costsOn && (
          <Group title="Ergebnis">
            <Tile label="Büroergebnis" value={fmtEuro(k.officeResultCents)} pending={b.revenueCents === null} />
            <Tile label="Umsatzrendite" value={fmtPct(k.returnOnSalesPct)} pending={b.revenueCents === null} />
          </Group>
        )}
        {oe && costsOn && (
          <Group title="Kosten">
            <Tile label="Gesamtkosten" value={fmtEuro(b.totalCostsCents)} hint="inkl. kalkulatorischer Kosten, ohne durchlaufende Posten" />
            <Tile label="Arbeitskostenquote" value={fmtPct(k.laborCostRatioPct)} hint={`Arbeitskosten ${fmtEuro(b.laborCostsCents)} / Gesamtkosten`} />
            <Tile label="Gemeinkostenfaktor" value={k.overheadFactor === null ? '—' : Number(k.overheadFactor).toLocaleString('de-DE')} hint={`Gesamtkosten / Einzelkosten (${fmtEuro(b.directCostsCents)})`} />
            <Tile label="Mittlerer Bürostundensatz" value={fmtEuro(k.avgOfficeRateCents)} hint="(Gesamtkosten − Nachunternehmer) / Projektstunden" />
          </Group>
        )}
        {timeOn && (
          <Group title="Zeit">
            <Tile label="Projektstundenanteil" value={fmtPct(k.projectSharePct)} />
            <Tile label="Projektstunden" value={`${fmtHours(b.projectMinutes)} h`} />
            <Tile label="Gesamtstunden" value={`${fmtHours(b.totalMinutes)} h`} hint="Projekt- + Gemeinstunden (inkl. Urlaub, Feiertage, Krankheit)" />
            {r.measures.map((m) => (
              <Tile key={m.key} label={`Aufwand je ${m.unit} ${m.name.match(/\(([^)]+)\)/)?.[1] ?? m.name}`} value={`${Number(m.hoursPerUnit).toLocaleString('de-DE')} h`} hint="Projektstunden der Projekte mit dieser Messgröße / Summe der Einheiten" />
            ))}
          </Group>
        )}
        <Group title="Liquidität">
          <Tile label="Zahlungseingang" value={fmtEuro(b.paymentsCents)} pending={b.paymentsCents === null} />
          <Tile label="Zahlungseingang je FTE" value={fmtEuro(k.paymentsPerFte)} pending={b.paymentsCents === null} />
          {oe && costsOn && <Tile label="Cashflow" value={fmtEuro(k.cashflowCents)} hint="Zahlungseingänge − Auszahlungen (tatsächliche Kosten, netto)" pending={b.paymentsCents === null} />}
          {oe && costsOn && <Tile label="Cashflow je FTE" value={fmtEuro(k.cashflowPerFte)} pending={b.paymentsCents === null} />}
        </Group>
      </div>

      {rows.length > 1 && (
        <Table>
          <thead>
            <tr>
              <Th>Ebene</Th>
              <Th num>FTE</Th>
              <Th num>Auftragseingang je FTE</Th>
              <Th num>Trefferquote</Th>
              <Th num>Umsatz je FTE</Th>
              <Th num>Zahlungseingang je FTE</Th>
              {timeOn && <Th num>Projektstundenanteil</Th>}
              {costsOn && <Th num>Arbeitskostenquote</Th>}
              {costsOn && <Th num>Gemeinkostenfaktor</Th>}
              {costsOn && <Th num>Bürostundensatz</Th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <Tr key={x.id}>
                <Td>{x.name} <span className="text-xs text-muted-foreground">{LEVEL_LABEL[x.level]}</span></Td>
                <Td num>{Number(x.base.fte).toLocaleString('de-DE')}</Td>
                <Td num>{fmtEuro(x.kpis.orderIntakePerFte)}</Td>
                <Td num>{fmtPct(x.kpis.hitRatePct)}</Td>
                <Td num>{x.base.revenueCents === null ? '—' : fmtEuro(x.kpis.revenuePerFte)}</Td>
                <Td num>{x.base.paymentsCents === null ? '—' : fmtEuro(x.kpis.paymentsPerFte)}</Td>
                {timeOn && <Td num>{fmtPct(x.kpis.projectSharePct)}</Td>}
                {costsOn && <Td num>{fmtPct(x.kpis.laborCostRatioPct)}</Td>}
                {costsOn && <Td num>{x.kpis.overheadFactor === null ? '—' : Number(x.kpis.overheadFactor).toLocaleString('de-DE')}</Td>}
                {costsOn && <Td num>{fmtEuro(x.kpis.avgOfficeRateCents)}</Td>}
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </Section>
  );
}
