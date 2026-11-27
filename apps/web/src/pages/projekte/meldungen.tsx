/**
 * 9.3 Aktive Warnungen – Meldungsliste: Empfänger sind Projektleiter, bei Projekten ohne Reaktion nach einer Woche
 * zusätzlich der Teamleiter. Mail (einzeln oder wöchentlich) folgt später (wie die Erinnerungen in Phase 4).
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CheckIcon } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, FormError, Table, Td, Th, Tr } from '@/components/ui/form';
import { fmtDate, fmtEuro } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { PageBody } from '@/pages/page-body';

export function WarningsPage() {
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const data = useQuery(q.warnings(scope));
  const ack = useApiMutation((id: string) => ({ path: `/warnings/${id}/acknowledge`, method: 'POST', body: {} }), [['controlling']]);
  const rows = data.data?.warnings ?? [];
  return (
    <PageBody>
      <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Auswahl">
        {(['mine', 'all'] as const).map((s) => (
          <Button key={s} size="sm" variant={scope === s ? 'secondary' : 'ghost'} className="h-7" aria-pressed={scope === s} onClick={() => setScope(s)}>
            {s === 'mine' ? 'An mich' : 'Alle sichtbaren'}
          </Button>
        ))}
      </div>
      <FormError error={data.error ?? ack.error} />
      {data.isLoading ? null : rows.length === 0 ? (
        <EmptyState>{scope === 'mine' ? 'Keine offenen Meldungen an Sie.' : 'Keine offenen Meldungen.'}</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>seit</Th>
              <Th>Projekt</Th>
              <Th>Phase</Th>
              <Th>Ereignis</Th>
              <Th className="hidden md:table-cell">Detail</Th>
              <Th>Empfänger</Th>
              <Th className="w-36" />
            </tr>
          </thead>
          <tbody>
            {rows.map((w) => (
              <Tr key={w.id}>
                <Td className="num whitespace-nowrap">{fmtDate(w.detectedOn)}</Td>
                <Td>
                  <Link to="/projekte/$projectId" params={{ projectId: w.projectId }} search={{ tab: 'controlling' }} className="hover:underline">
                    <span className="num mr-1.5 text-muted-foreground">{w.projectNumber}</span>
                    {w.projectName}
                  </Link>
                </Td>
                <Td className="text-muted-foreground">{w.phaseName ?? 'Projekt'}</Td>
                <Td className="font-medium">{w.label}</Td>
                <Td className="hidden text-muted-foreground md:table-cell">{w.detail ?? '—'}</Td>
                <Td className="whitespace-nowrap text-xs">
                  {w.recipient === 'team_lead' ? (
                    <Badge variant="outline">Teamleiter – keine Reaktion seit 1 Woche</Badge>
                  ) : w.recipient === 'project_lead' ? (
                    'Projektleiter'
                  ) : (
                    <span className="text-muted-foreground">PL {w.manager ?? '—'}{w.escalated && ' · eskaliert'}</span>
                  )}
                </Td>
                <Td className="text-right">
                  {w.acknowledgedAt ? (
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><CheckIcon className="size-3.5" /> gesehen {fmtDate(w.acknowledgedAt)}</span>
                  ) : (
                    w.canAcknowledge && (
                      <Button size="sm" variant="outline" disabled={ack.isPending} onClick={() => ack.mutate(w.id)}>
                        Gesehen
                      </Button>
                    )
                  )}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <FollowUps />
      <p className="text-xs text-muted-foreground">
        Meldungen entstehen von selbst, sobald ein Auslöser zutrifft (Schwellen unter Einstellungen → Einrichtung), und verschwinden, wenn er nicht mehr zutrifft.
        „Gesehen“ ist die Reaktion des Projektleiters: Ohne sie erhält nach einer Woche zusätzlich der Teamleiter die Meldung.
        Benachrichtigung per Mail folgt später. „Rechnung überfällig“ entfällt bei Mahnsperre.
      </p>
    </PageBody>
  );
}

/** 4.2.3 Liste fälliger Wiedervorlagen je Nutzer (Mail-Erinnerung folgt später). */
function FollowUps() {
  const offers = useQuery(q.offers);
  const due = (offers.data?.offers ?? []).filter((o) => o.mine && o.followUpDate);
  if (due.length === 0) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">Meine Wiedervorlagen zu Angeboten (4.2.3)</h3>
      <Table>
        <thead><tr><Th>Wiedervorlage</Th><Th>Angebot</Th><Th num>Summe</Th><Th num>Wahrscheinlichkeit</Th><Th className="hidden md:table-cell">Notiz</Th></tr></thead>
        <tbody>
          {due.map((o) => (
            <Tr key={o.projectId}>
              <Td className="num whitespace-nowrap">{fmtDate(o.followUpDate)}{o.followUpDue && <Badge variant="outline" className="ml-2">fällig</Badge>}</Td>
              <Td>
                <Link to="/projekte/$projectId" params={{ projectId: o.projectId }} search={{ tab: 'status' }} className="hover:underline">
                  <span className="num mr-1.5 text-muted-foreground">{o.number}</span>{o.name}
                </Link>
              </Td>
              <Td num>{fmtEuro(o.amountCents)}</Td>
              <Td num>{Number(o.probabilityPct).toLocaleString('de-DE')} %</Td>
              <Td className="hidden text-muted-foreground md:table-cell">{o.note ?? '—'}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </section>
  );
}
