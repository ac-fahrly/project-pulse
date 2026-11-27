/** Offene Freigaben (6.1 Stundenzettel, 6.2 Urlaubsanträge) im eigenen Geltungsbereich. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, FormError, Section, Table, Td, Th, Tr } from '@/components/ui/form';
import { api } from '@/lib/api';
import { fmtDate, fmtEuro, fmtHours } from '@/lib/format';
import { useModule } from '@/lib/modules';
import { q } from '@/lib/queries';
import { PageBody } from '@/pages/page-body';
import { TaskApprovals } from '@/pages/projekte/quartalsplan';

interface TravelApproval {
  id: string;
  title: string;
  employee: string;
  kind: 'trip' | 'month';
  month: string | null;
  departureAt: string | null;
  returnAt: string | null;
  submittedAt: string | null;
  itemCount: number;
  reimburseCents: number;
  netCents: number;
}

export function ApprovalsPage() {
  // MVP-Zuschnitt: Abschnitte nur für aktive Module
  const timeOn = useModule('time');
  const travelOn = useModule('travel');
  const data = useQuery(q.approvals);
  const travel = useQuery({ queryKey: ['travel-reports', 'approve'], queryFn: () => api<TravelApproval[]>('/travel/reports?scope=approve'), enabled: travelOn });
  const qc = useQueryClient();
  const [comment, setComment] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const run = async (path: string, body: unknown) => {
    setError(null);
    try {
      await api(path, { method: 'POST', body });
      await Promise.all(['approvals', 'counters', 'time-month', 'absences', 'absence-balance'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    } catch (e) {
      setError(e);
    }
  };
  const d = data.data;
  return (
    <PageBody>
      <FormError error={error ?? data.error} />
      {timeOn && (
        <Section title="Stundenzettel zur Freigabe (6.1)">
          {!d || d.timesheets.length === 0 ? (
            <EmptyState>Keine eingereichten Stundenzettel.</EmptyState>
          ) : (
            <Table>
              <thead>
                <tr><Th>Mitarbeiter</Th><Th>Monat</Th><Th num>Soll</Th><Th num>Ist</Th><Th>Hinweise</Th><Th className="hidden md:table-cell">Kommentar bei Rückgabe</Th><Th className="w-56" /></tr>
              </thead>
              <tbody>
                {d.timesheets.map((t) => {
                  const key = `${t.employeeId}|${t.month}`;
                  return (
                    <Tr key={key}>
                      <Td>{t.employee}</Td>
                      <Td className="num">{t.month.slice(5, 7)}/{t.month.slice(0, 4)}</Td>
                      <Td num>{t.totals ? fmtHours(t.totals.soll) : '—'}</Td>
                      <Td num>{t.totals ? fmtHours(t.totals.ist) : '—'}</Td>
                      <Td className="text-xs text-muted-foreground">{t.gaps} Lücken · {t.findings} Prüfhinweise</Td>
                      <Td className="hidden md:table-cell">
                        <Input className="h-8" placeholder="nur bei Rückgabe" value={comment[key] ?? ''} onChange={(e) => setComment({ ...comment, [key]: e.target.value })} aria-label="Kommentar" />
                      </Td>
                      <Td className="whitespace-nowrap text-right">
                        <Button size="sm" variant="ghost" asChild><Link to="/erfassung/zeiten" search={{ employeeId: t.employeeId, month: t.month.slice(0, 7) }}>Ansehen</Link></Button>{' '}
                        <Button size="sm" onClick={() => void run('/time/months/approve', { employeeId: t.employeeId, month: t.month.slice(0, 7) })}>Freigeben</Button>{' '}
                        <Button size="sm" variant="outline" onClick={() => void run('/time/months/return', { employeeId: t.employeeId, month: t.month.slice(0, 7), reason: comment[key] || undefined })}>Zurück</Button>
                      </Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          )}
          <p className="text-xs text-muted-foreground">Nach der Freigabe ist der Monat gesperrt. Die Freigabe ist Voraussetzung für den Monatsabschluss (10.1).</p>
        </Section>
      )}
      {travelOn && (
        <Section title="Reisekosten zur Freigabe (6.4)">
          {!travel.data || travel.data.length === 0 ? (
            <EmptyState>Keine eingereichten Reisekosten.</EmptyState>
          ) : (
            <Table>
              <thead><tr><Th>Mitarbeiter</Th><Th>Reise</Th><Th className="hidden md:table-cell">Zeitraum</Th><Th num>Positionen</Th><Th num>Erstattung</Th><Th num className="hidden md:table-cell">Kosten netto</Th><Th className="w-28" /></tr></thead>
              <tbody>
                {travel.data.map((t) => (
                  <Tr key={t.id}>
                    <Td>{t.employee}</Td>
                    <Td>{t.title}</Td>
                    <Td className="hidden md:table-cell">{t.kind === 'month' ? `${t.month!.slice(5, 7)}/${t.month!.slice(0, 4)}` : `${fmtDate(t.departureAt!.slice(0, 10))} – ${fmtDate(t.returnAt!.slice(0, 10))}`}</Td>
                    <Td num>{t.itemCount}</Td>
                    <Td num><span className="num">{fmtEuro(t.reimburseCents)}</span></Td>
                    <Td num className="hidden md:table-cell"><span className="num">{fmtEuro(t.netCents)}</span></Td>
                    <Td className="text-right"><Button size="sm" asChild><Link to="/erfassung/reisekosten/$reportId" params={{ reportId: t.id }}>Prüfen</Link></Button></Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
          <p className="text-xs text-muted-foreground">Mit der Freigabe werden die Kosten aufs Projekt bzw. die Organisationseinheit gebucht und die Belege archiviert.</p>
        </Section>
      )}
      <TaskApprovals compact />
      <Section title="Urlaubs- und Abwesenheitsanträge (6.2)">
        {!d || d.absences.length === 0 ? (
          <EmptyState>Keine offenen Anträge.</EmptyState>
        ) : (
          <Table>
            <thead><tr><Th>Mitarbeiter</Th><Th>Art</Th><Th>Zeitraum</Th><Th className="hidden md:table-cell">Bemerkung</Th><Th className="w-48" /></tr></thead>
            <tbody>
              {d.absences.map((a) => (
                <Tr key={a.id}>
                  <Td>{a.employee}</Td>
                  <Td>{a.type}</Td>
                  <Td className="num">{fmtDate(a.dateFrom)}{a.dateTo !== a.dateFrom && ` – ${fmtDate(a.dateTo)}`}{(a.halfDayStart || a.halfDayEnd) && ' (½)'}</Td>
                  <Td className="hidden text-muted-foreground md:table-cell">{a.comment ?? '—'}</Td>
                  <Td className="whitespace-nowrap text-right">
                    <Button size="sm" onClick={() => void run(`/absences/${a.id}/decide`, { approve: true })}>Genehmigen</Button>{' '}
                    <Button size="sm" variant="outline" onClick={() => void run(`/absences/${a.id}/decide`, { approve: false })}>Ablehnen</Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Section>
    </PageBody>
  );
}
