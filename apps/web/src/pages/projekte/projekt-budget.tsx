/**
 * Honorar und Budget: Budgetierung (5.2) zum Projektstundensatz des Teamleiters mit Zielmarge,
 * Auftragseingang und Nachträge (4.3), externe Stundensätze je Projekt und Phase (2.1.4).
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CalculatorIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { Badge, Card, CardContent, CardDescription, CardHeader, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { EmptyState, Field, FormError, Section, Select, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { centsToInput, fmtDate, fmtEuro, fmtHours, parseEuro, today } from '@/lib/format';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import { useModule } from '@/lib/modules';
import type { PhaseRow, ProjectDetail } from '@/lib/types';
import { invalidateProject } from './projekt-detail';

const pct = (v: string) => `${Number(v).toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`;

export function BudgetTab({ p }: { p: ProjectDetail }) {
  if (!p.access.canSeeFees) {
    return (
      <p className="text-sm text-muted-foreground">
        Honorare sehen Sie nur mit dem Recht „Honorare sehen“. Planstunden: <span className="num">{fmtHours(p.totals.planMinutes)}</span> h.
      </p>
    );
  }
  return (
    <div className="space-y-8">
      <BudgetSection p={p} />
      <IntakeSection p={p} />
      <ExternalRatesSection p={p} />
    </div>
  );
}

function BudgetSection({ p }: { p: ProjectDetail }) {
  const keys = invalidateProject(p.id);
  const run = useApiMutation(() => ({ path: `/projects/${p.id}/budget`, method: 'POST', body: {} }), keys);
  const [marginOpen, setMarginOpen] = useState(false);
  const [margin, setMargin] = useState(p.profitMarginPct.replace('.', ','));
  const saveMargin = useApiMutation(() => ({ path: `/projects/${p.id}/margin`, method: 'PATCH', body: { profitMarginPct: margin } }), keys);
  const [editing, setEditing] = useState<PhaseRow | null>(null);
  const leaves = p.phases.filter((ph) => ph.isLeaf);
  const b = p.budgetBasis;

  return (
    <Section
      title="Budgetierung (5.2)"
      actions={
        p.access.canEdit && (
          <Button size="sm" onClick={() => run.mutate()} disabled={run.isPending || b.rateCents === null}>
            <CalculatorIcon /> Planstunden berechnen
          </Button>
        )
      }
    >
      <div className="grid gap-3 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2"><CardDescription>Projektstundensatz des Teamleiters</CardDescription></CardHeader>
          <CardContent>
            {b.rateCents !== null ? (
              <>
                <p className="num text-lg font-semibold">{fmtEuro(b.rateCents)}/h</p>
                <p className="text-xs text-muted-foreground">{b.leader?.name}, Stand {fmtDate(b.date)}</p>
              </>
            ) : (
              <p className="text-sm text-destructive">{b.reason}</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardDescription>Zielmarge des Projekts</CardDescription></CardHeader>
          <CardContent className="flex items-center gap-2">
            <p className="num text-lg font-semibold">{pct(p.profitMarginPct)}</p>
            {p.access.canEditMargin && (
              <Button variant="ghost" size="icon-sm" aria-label="Zielmarge ändern" onClick={() => setMarginOpen(true)}><PencilIcon /></Button>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardDescription>Formel</CardDescription></CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Planstunden = (Honorar − Nachunternehmer − sonstige Fremdkosten − Marge) ÷ Projektstundensatz des Teamleiters.
            Bis Phase 5 gilt der von Hand hinterlegte Satz.
          </CardContent>
        </Card>
      </div>
      <FormError error={run.error} />
      {run.isSuccess && <p className="text-sm text-muted-foreground">Planstunden für {(run.data as { count: number }).count} Phasen berechnet.</p>}
      {leaves.length === 0 ? (
        <EmptyState>Keine Phasen.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Phase</Th>
              <Th num>Honorar</Th>
              <Th num>Nachunternehmer</Th>
              <Th num>sonst. Fremdkosten</Th>
              <Th num>Marge</Th>
              <Th num className="hidden md:table-cell">Satz</Th>
              <Th num>Planstunden</Th>
              {p.access.canEdit && <Th className="w-10" />}
            </tr>
          </thead>
          <tbody>
            {leaves.map((ph) => (
              <Tr key={ph.id} className={!ph.inPlanning ? 'text-muted-foreground' : undefined}>
                <Td>
                  {ph.code && <span className="num mr-1.5 text-xs text-muted-foreground">{ph.code}</span>}
                  {ph.name}
                  {!ph.inPlanning && <Badge variant="muted" className="ml-2">ohne PL</Badge>}
                </Td>
                <Td num>{fmtEuro(ph.agreedFeeCents)}</Td>
                <Td num>{ph.subcontractorCents ? fmtEuro(ph.subcontractorCents) : '—'}</Td>
                <Td num>{ph.otherExternalCents ? fmtEuro(ph.otherExternalCents) : '—'}</Td>
                <Td num>{ph.marginCents === null ? '—' : fmtEuro(ph.marginCents)}</Td>
                <Td num className="hidden md:table-cell" title={ph.budgetTeamLeaderName ?? undefined}>
                  {ph.budgetRateCents === null ? '—' : fmtEuro(ph.budgetRateCents)}
                </Td>
                <Td num>{ph.planMinutes ? fmtHours(ph.planMinutes) : '—'}</Td>
                {p.access.canEdit && (
                  <Td>
                    <Button variant="ghost" size="icon-sm" aria-label={`Fremdkosten ${ph.name}`} onClick={() => setEditing(ph)}><PencilIcon /></Button>
                  </Td>
                )}
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <p className="text-xs text-muted-foreground">
        Vorschläge aus Erfahrungswerten vergleichbarer Projekte entstehen mit der Nachkalkulation (9.3) und folgen später.
        Nachunternehmer-Positionen fließen automatisch aus den Aufträgen ein (Reiter „Nachunternehmer“, 5.4.2); Phasen ohne Auftragsposition weiter von Hand.
      </p>
      <FormDialog
        open={marginOpen}
        onOpenChange={setMarginOpen}
        title="Zielmarge des Projekts"
        description="Nur Geschäftsführung und Teamleiter. Danach die Planstunden neu berechnen."
        onSubmit={() => saveMargin.mutate(undefined, { onSuccess: () => setMarginOpen(false) })}
        pending={saveMargin.isPending}
        error={saveMargin.error}
      >
        <Field label="Marge in %">{(id) => <Input id={id} className="num" inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} />}</Field>
      </FormDialog>
      {editing && <ExternalCostDialog p={p} ph={editing} onClose={() => setEditing(null)} />}
    </Section>
  );
}

function ExternalCostDialog({ p, ph, onClose }: { p: ProjectDetail; ph: PhaseRow; onClose: () => void }) {
  const [sub, setSub] = useState(centsToInput(ph.subcontractorCents ?? 0));
  const [other, setOther] = useState(centsToInput(ph.otherExternalCents ?? 0));
  const save = useApiMutation(() => {
    const s = sub.trim() === '' ? 0 : parseEuro(sub);
    const o = other.trim() === '' ? 0 : parseEuro(other);
    if (s === null || o === null) throw new Error('Beträge in Euro eingeben.');
    return { path: `/projects/${p.id}/phases/${ph.id}`, method: 'PATCH', body: ph.subcontractLocked ? { otherExternalCents: o } : { subcontractorCents: s, otherExternalCents: o } };
  }, invalidateProject(p.id));
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Fremdkosten – ${ph.name}`} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })} pending={save.isPending} error={save.error}>
      <Field label="Nachunternehmer (€)" hint={ph.subcontractLocked ? 'aus den Nachunternehmer-Aufträgen (Reiter „Nachunternehmer“, 5.4.2)' : undefined}>
        {(id) => <Input id={id} className="num" inputMode="decimal" disabled={ph.subcontractLocked} value={sub} onChange={(e) => setSub(e.target.value)} />}
      </Field>
      <Field label="sonstige Fremdkosten (€)">{(id) => <Input id={id} className="num" inputMode="decimal" value={other} onChange={(e) => setOther(e.target.value)} />}</Field>
    </FormDialog>
  );
}

function IntakeSection({ p }: { p: ProjectDetail }) {
  // MVP-Zuschnitt: Nachträge entstehen in der Honorarberechnung; ohne das Modul ist das Honorar nach der Beauftragung fest
  const feesOn = useModule('fees');
  const phaseName = (id: string) => {
    const ph = p.phases.find((x) => x.id === id);
    return ph ? [ph.code, ph.name].filter(Boolean).join(' ') : '—';
  };
  const total = (p.orderIntakes ?? []).reduce((s, o) => s + o.amountCents, 0);
  return (
    <Section
      title="Auftragseingang und Nachträge (4.3)"
      actions={
        p.access.canEdit &&
        p.commissioned &&
        feesOn && (
          <Button size="sm" variant="outline" asChild>
            <Link to="/projekte/$projectId" params={{ projectId: p.id }} search={{ tab: 'honorar' }}><PlusIcon /> Nachtrag anlegen</Link>
          </Button>
        )
      }
    >
      {!p.commissioned ? (
        <EmptyState>Noch nicht beauftragt. Mit dem Status „beauftragt“ zählt das vereinbarte Honorar als Auftragseingang zum Datum der Beauftragung.</EmptyState>
      ) : (
        <Table>
          <thead><tr><Th>Datum</Th><Th>Art</Th><Th>Beschreibung</Th><Th num>Betrag</Th></tr></thead>
          <tbody>
            {p.orderIntakes?.map((o) => (
              <Tr key={o.id}>
                <Td className="num">{fmtDate(o.date)}</Td>
                <Td className="whitespace-nowrap">{o.kind === 'commission' ? 'Hauptvertrag' : <>Nachtrag <span className="num">{o.addendumNumber ?? ''}</span></>}</Td>
                <Td className="text-muted-foreground">
                  {o.description ?? '—'}
                  {o.lines.length > 0 && <span className="block text-xs">{o.lines.map((l) => `${phaseName(l.phaseId)}: ${fmtEuro(l.amountCents)}`).join(' · ')}</span>}
                </Td>
                <Td num>{fmtEuro(o.amountCents)}</Td>
              </Tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold"><Td /><Td /><Td>Summe = vereinbartes Honorar (Hauptvertrag + beauftragte Nachträge)</Td><Td num>{fmtEuro(total)}</Td></tr>
          </tfoot>
        </Table>
      )}
      <p className="text-xs text-muted-foreground">Nachträge legen Sie im Reiter „Honorarberechnung“ als eigenen Ansatz an; mit der Beauftragung entstehen eigene Phasen (z. B. „N01-LP3“).</p>
    </Section>
  );
}

const SCOPE_LABELS = { project_employee: 'Projekt je Mitarbeiter', project_qualification: 'Projekt je Qualifikationsgruppe', phase: 'Phase' } as const;

function ExternalRatesSection({ p }: { p: ProjectDetail }) {
  const lookups = useQuery(q.projectLookups);
  const [open, setOpen] = useState(false);
  const [d, setD] = useState({ scope: 'project_employee' as keyof typeof SCOPE_LABELS, employeeId: '', qualificationGroupId: '', phaseId: '', validFrom: today(), rate: '' });
  const keys = invalidateProject(p.id);
  const save = useApiMutation(() => {
    const cents = parseEuro(d.rate);
    if (!cents) throw new Error('Satz in Euro eingeben.');
    return {
      path: `/projects/${p.id}/external-rates`,
      method: 'POST',
      body: {
        scope: d.scope,
        employeeId: d.scope === 'project_employee' ? d.employeeId || null : null,
        qualificationGroupId: d.scope === 'project_qualification' ? d.qualificationGroupId || null : null,
        phaseId: d.scope === 'phase' ? d.phaseId || null : null,
        validFrom: d.validFrom,
        rateCents: cents,
      },
    };
  }, keys);
  const del = useApiMutation((rid: string) => ({ path: `/projects/${p.id}/external-rates/${rid}`, method: 'DELETE' }), keys);
  const who = (r: NonNullable<ProjectDetail['externalRates']>[number]) =>
    r.scope === 'phase'
      ? p.phases.find((ph) => ph.id === r.phaseId)?.name
      : r.scope === 'project_employee'
        ? lookups.data?.employees.find((e) => e.id === r.employeeId)?.name
        : lookups.data?.qualificationGroups.find((g) => g.id === r.qualificationGroupId)?.name;
  return (
    <Section title="Externe Stundensätze (2.1.4)" actions={p.access.canEdit && <Button size="sm" variant="outline" onClick={() => setOpen(true)}><PlusIcon /> Satz</Button>}>
      {(p.externalRates ?? []).length === 0 ? (
        <EmptyState>Keine projektbezogenen Sätze; es gilt der externe Satz aus dem Mitarbeiterstamm.</EmptyState>
      ) : (
        <Table>
          <thead><tr><Th>Ebene</Th><Th>für</Th><Th>Zeitraum</Th><Th num>Satz</Th><Th className="w-10" /></tr></thead>
          <tbody>
            {p.externalRates!.map((r) => (
              <Tr key={r.id}>
                <Td>{SCOPE_LABELS[r.scope as keyof typeof SCOPE_LABELS]}</Td>
                <Td>{who(r) ?? '—'}</Td>
                <Td className="num">{fmtDate(r.validFrom)} – {r.validTo ? fmtDate(r.validTo) : 'offen'}</Td>
                <Td num>{fmtEuro(r.rateCents)}</Td>
                <Td>{p.access.canEdit && r.validFrom > today() && <Button variant="ghost" size="icon-sm" aria-label="geplanten Satz löschen" onClick={() => del.mutate(r.id)}><Trash2Icon /></Button>}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
      <p className="text-xs text-muted-foreground">Es gilt der spezifischste Satz: Phase → Projekt je Mitarbeiter → Projekt je Qualifikationsgruppe → Mitarbeiterstamm.</p>
      <FormError error={del.error} />
      <FormDialog open={open} onOpenChange={setOpen} title="Externer Stundensatz" onSubmit={() => save.mutate(undefined, { onSuccess: () => setOpen(false) })} pending={save.isPending} error={save.error}>
        <Field label="Ebene">
          {(id) => (
            <Select id={id} value={d.scope} onChange={(e) => setD({ ...d, scope: e.target.value as typeof d.scope })}>
              {Object.entries(SCOPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          )}
        </Field>
        {d.scope === 'project_employee' && (
          <Field label="Mitarbeiter">
            {(id) => (
              <Select id={id} required value={d.employeeId} onChange={(e) => setD({ ...d, employeeId: e.target.value })}>
                <option value="">bitte wählen</option>
                {lookups.data?.employees.map((e) => <option key={e.id} value={e.id}>{e.shortcode} – {e.name}</option>)}
              </Select>
            )}
          </Field>
        )}
        {d.scope === 'project_qualification' && (
          <Field label="Qualifikationsgruppe">
            {(id) => (
              <Select id={id} required value={d.qualificationGroupId} onChange={(e) => setD({ ...d, qualificationGroupId: e.target.value })}>
                <option value="">bitte wählen</option>
                {lookups.data?.qualificationGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </Select>
            )}
          </Field>
        )}
        {d.scope === 'phase' && (
          <Field label="Phase">
            {(id) => (
              <Select id={id} required value={d.phaseId} onChange={(e) => setD({ ...d, phaseId: e.target.value })}>
                <option value="">bitte wählen</option>
                {p.phases.map((ph) => <option key={ph.id} value={ph.id}>{ph.code ? `${ph.code} ` : ''}{ph.name}</option>)}
              </Select>
            )}
          </Field>
        )}
        <Field label="gültig ab">{(id) => <Input id={id} type="date" required value={d.validFrom} onChange={(e) => setD({ ...d, validFrom: e.target.value })} />}</Field>
        <Field label="Satz je Stunde (€)">{(id) => <Input id={id} className="num" inputMode="decimal" required value={d.rate} onChange={(e) => setD({ ...d, rate: e.target.value })} />}</Field>
      </FormDialog>
    </Section>
  );
}
