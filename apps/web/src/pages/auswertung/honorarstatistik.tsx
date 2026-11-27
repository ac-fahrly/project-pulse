/**
 * 9.5 Honorarstatistik (Spec-Update 25.11.2026, Stufe 4b): projektübergreifend nach Leistungsbildern und Leistungsphasen,
 * vereinbart oder erbracht, mit Honorarsumme je Projekt; Filter Status, Jahr der Beauftragung, Team, OE, Angebote.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { DownloadIcon } from 'lucide-react';
import { useState } from 'react';
import { HeaderActions } from '@/components/shell/header-actions';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { api } from '@/lib/api';
import { fmtDate, fmtEuro, today } from '@/lib/format';
import { STATUS_LABELS, type ProjectStatus } from '@/lib/types';
import { PageBody } from '@/pages/page-body';

interface Amounts {
  agreedCents: number;
  deliveredCents: number;
}
interface Stats {
  profiles: { key: string; name: string; projectCount: number; phases: Record<string, Amounts>; extra: Amounts; total: Amounts }[];
  phaseNumbers: number[];
  other: { label: string; amounts: Amounts }[];
  otherTotal: Amounts;
  projects: { projectId: string; number: string; name: string; status: ProjectStatus; teamName: string | null; commissionedOn: string | null; byProfile: Record<string, Amounts>; other: Amounts; total: Amounts }[];
  total: Amounts;
  teams: { id: string; name: string }[];
  orgUnits: { id: string; name: string }[];
}

type Measure = 'agreed' | 'delivered';
const MEASURE_LABELS: Record<Measure, string> = { agreed: 'vereinbart', delivered: 'erbracht' };

export function FeeStatisticsPage() {
  const [status, setStatus] = useState<'running' | 'completed' | 'all'>('all');
  const [year, setYear] = useState('');
  const [teamId, setTeamId] = useState('');
  const [orgUnitId, setOrgUnitId] = useState('');
  const [offers, setOffers] = useState(false);
  const [measure, setMeasure] = useState<Measure>('agreed');
  const params = new URLSearchParams({ status, offers: String(offers), ...(year ? { year } : {}), ...(teamId ? { teamId } : {}), ...(orgUnitId ? { orgUnitId } : {}) });
  const stats = useQuery({ queryKey: ['fee-statistics', params.toString()], queryFn: () => api<Stats>(`/reports/fee-statistics?${params}`) });
  const d = stats.data;
  const v = (a: Amounts | undefined) => (a ? (measure === 'agreed' ? a.agreedCents : a.deliveredCents) : 0);
  const thisYear = Number(today().slice(0, 4));
  const share = (part: number, whole: number) => (whole ? `${Math.round((part * 1000) / whole) / 10} %`.replace('.', ',') : '');

  const exportCsv = () => {
    if (!d) return;
    const cell = (x: unknown) => `"${String(x ?? '').replace(/"/g, '""')}"`;
    const euro = (c: number) => (c / 100).toFixed(2).replace('.', ',');
    const head = ['Leistungsbild', ...d.phaseNumbers.map((n) => `LPH ${n}`), 'weitere', 'Summe', 'Projekte'];
    const lines = [
      [`Honorarstatistik (${MEASURE_LABELS[measure]})`],
      head,
      ...d.profiles.map((p) => [p.name, ...d.phaseNumbers.map((n) => euro(v(p.phases[n]))), euro(v(p.extra)), euro(v(p.total)), p.projectCount]),
      ...d.other.map((o) => [o.label, ...d.phaseNumbers.map(() => ''), '', euro(v(o.amounts)), '']),
      ['Summe', ...d.phaseNumbers.map(() => ''), '', euro(v(d.total)), ''],
      [],
      ['Projekt', 'Name', 'Status', 'Team', 'beauftragt', 'vereinbart', 'erbracht'],
      ...d.projects.map((p) => [p.number, p.name, STATUS_LABELS[p.status], p.teamName ?? '', p.commissionedOn ?? '', euro(p.total.agreedCents), euro(p.total.deliveredCents)]),
    ];
    const blob = new Blob(['﻿' + lines.map((l) => l.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `honorarstatistik-${today()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <PageBody className="max-w-7xl">
      <HeaderActions>
        <Button size="sm" variant="outline" disabled={!d || d.projects.length === 0} onClick={exportCsv}>
          <DownloadIcon /> Export
        </Button>
      </HeaderActions>
      <div className="flex flex-wrap items-center gap-2">
        <Select className="w-auto" aria-label="Wert" value={measure} onChange={(e) => setMeasure(e.target.value as Measure)}>
          <option value="agreed">vereinbart</option>
          <option value="delivered">erbracht (Leistungsstand)</option>
        </Select>
        <Select className="w-auto" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="all">alle beauftragten</option>
          <option value="running">laufende</option>
          <option value="completed">abgeschlossene</option>
        </Select>
        <Select className="w-auto" aria-label="Jahr der Beauftragung" value={year} onChange={(e) => setYear(e.target.value)}>
          <option value="">alle Jahre</option>
          {Array.from({ length: 8 }, (_, i) => thisYear - i).map((y) => (
            <option key={y} value={y}>
              beauftragt {y}
            </option>
          ))}
        </Select>
        <Select className="w-auto" aria-label="Organisationseinheit" value={orgUnitId} onChange={(e) => setOrgUnitId(e.target.value)}>
          <option value="">alle OE</option>
          {d?.orgUnits.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </Select>
        <Select className="w-auto" aria-label="Team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
          <option value="">alle Teams</option>
          {d?.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        <Checkbox label="Angebote einbeziehen" checked={offers} onChange={(e) => setOffers(e.target.checked)} />
      </div>
      <FormError error={stats.error} />
      {d && d.projects.length === 0 && <EmptyState>Keine Projekte mit Honorarberechnung für diese Auswahl.</EmptyState>}
      {d && d.projects.length > 0 && (
        <>
          <Section title={`Nach Leistungsbild und Leistungsphase (${MEASURE_LABELS[measure]})`}>
            <div className="overflow-x-auto">
              <Table>
                <thead>
                  <tr>
                    <Th>Leistungsbild</Th>
                    {d.phaseNumbers.map((n) => (
                      <Th key={n} num>
                        LPH {n}
                      </Th>
                    ))}
                    <Th num title="Zusatzphasen, Zuschläge (z. B. Umbau) und Positionen im Leistungsbild">weitere</Th>
                    <Th num>Summe</Th>
                    <Th num>Projekte</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.profiles.map((p) => (
                    <Tr key={p.key}>
                      <Td className="font-medium">{p.name}</Td>
                      {d.phaseNumbers.map((n) => (
                        <Td key={n} num>
                          {p.phases[n] ? (
                            <>
                              <span className="num">{fmtEuro(v(p.phases[n]))}</span>
                              <span className="block text-xs text-muted-foreground">{share(v(p.phases[n]), v(p.total))}</span>
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </Td>
                      ))}
                      <Td num>{v(p.extra) ? <span className="num">{fmtEuro(v(p.extra))}</span> : <span className="text-muted-foreground">—</span>}</Td>
                      <Td num className="font-medium">
                        <span className="num">{fmtEuro(v(p.total))}</span>
                      </Td>
                      <Td num>{p.projectCount}</Td>
                    </Tr>
                  ))}
                  {d.other.map((o) => (
                    <Tr key={o.label} className="text-muted-foreground">
                      <Td>{o.label}</Td>
                      {d.phaseNumbers.map((n) => <Td key={n} />)}
                      <Td />
                      <Td num>
                        <span className="num">{fmtEuro(v(o.amounts))}</span>
                      </Td>
                      <Td />
                    </Tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-muted/40 font-semibold">
                    <Td>Summe</Td>
                    {d.phaseNumbers.map((n) => {
                      const sum = d.profiles.reduce((s, p) => s + v(p.phases[n]), 0);
                      return (
                        <Td key={n} num>
                          <span className="num">{fmtEuro(sum)}</span>
                          <span className="block text-xs font-normal text-muted-foreground">{share(sum, v(d.total))}</span>
                        </Td>
                      );
                    })}
                    <Td num>
                      <span className="num">{fmtEuro(d.profiles.reduce((s, p) => s + v(p.extra), 0) + v(d.otherTotal))}</span>
                    </Td>
                    <Td num>
                      <span className="num">{fmtEuro(v(d.total))}</span>
                    </Td>
                    <Td num>{d.projects.length}</Td>
                  </tr>
                </tfoot>
              </Table>
            </div>
            <p className="text-xs text-muted-foreground">
              Es zählen der Hauptvertrag (dem Controlling zugeordnete Ansätze) und beauftragte Nachträge; erbracht = Leistungsstand im Projekt. Prozent = Anteil an der Zeilen- bzw.
              Gesamtsumme. „weitere“ in der Summenzeile enthält auch Positionen außerhalb der Leistungsbilder.
            </p>
          </Section>

          <Section title="Honorarsumme je Projekt">
            <Table>
              <thead>
                <tr>
                  <Th>Projekt</Th>
                  <Th className="hidden md:table-cell">Status</Th>
                  <Th className="hidden md:table-cell">Team</Th>
                  <Th className="hidden lg:table-cell">beauftragt</Th>
                  <Th className="hidden lg:table-cell">Leistungsbilder</Th>
                  <Th num>vereinbart</Th>
                  <Th num>erbracht</Th>
                  <Th num>erbracht %</Th>
                </tr>
              </thead>
              <tbody>
                {d.projects.map((p) => (
                  <Tr key={p.projectId}>
                    <Td>
                      <Link to="/projekte/$projectId" params={{ projectId: p.projectId }} search={{ tab: 'honorar' }} className="hover:underline">
                        <span className="num mr-2 text-muted-foreground">{p.number}</span>
                        {p.name}
                      </Link>
                    </Td>
                    <Td className="hidden md:table-cell">{STATUS_LABELS[p.status]}</Td>
                    <Td className="hidden md:table-cell">{p.teamName ?? '—'}</Td>
                    <Td className="hidden lg:table-cell">{p.commissionedOn ? fmtDate(p.commissionedOn) : '—'}</Td>
                    <Td className="hidden text-xs lg:table-cell">
                      {Object.keys(p.byProfile)
                        .map((k) => d.profiles.find((x) => x.key === k)?.name ?? k)
                        .join(', ')}
                    </Td>
                    <Td num>
                      <span className="num">{fmtEuro(p.total.agreedCents)}</span>
                    </Td>
                    <Td num>
                      <span className="num">{fmtEuro(p.total.deliveredCents)}</span>
                    </Td>
                    <Td num>{share(p.total.deliveredCents, p.total.agreedCents) || '—'}</Td>
                  </Tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-muted/40 font-semibold">
                  <Td>Summe ({d.projects.length} Projekte)</Td>
                  <Td className="hidden md:table-cell" />
                  <Td className="hidden md:table-cell" />
                  <Td className="hidden lg:table-cell" />
                  <Td className="hidden lg:table-cell" />
                  <Td num>
                    <span className="num">{fmtEuro(d.total.agreedCents)}</span>
                  </Td>
                  <Td num>
                    <span className="num">{fmtEuro(d.total.deliveredCents)}</span>
                  </Td>
                  <Td num>{share(d.total.deliveredCents, d.total.agreedCents)}</Td>
                </tr>
              </tfoot>
            </Table>
          </Section>
        </>
      )}
    </PageBody>
  );
}
