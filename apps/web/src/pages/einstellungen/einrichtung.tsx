/** 11.2 Einrichtung (Phase 2 minimal): Firmenstammdaten (1.1), Bankverbindungen, Firmenstandard (2.1.2), Feiertage (2.4). */
import { useQuery } from '@tanstack/react-query';
import { PencilIcon, PlusIcon, StarIcon, Trash2Icon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { HolidayRegionSelect } from '@/components/holiday-region-select';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, FormError, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { centsToInput, fmtDate, fmtHours, parseEuro, today } from '@/lib/format';
import { api } from '@/lib/api';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import type { CompanySettings } from '@/lib/types';
import { PageBody } from '@/pages/page-body';

export function SetupPage() {
  const settings = useQuery(q.company);
  if (settings.error) return <PageBody><p className="text-sm text-destructive">{(settings.error as Error).message}</p></PageBody>;
  if (!settings.data) return <PageBody />;
  return (
    <PageBody className="space-y-6">
      <CompanyCard s={settings.data} />
      <div className="grid gap-6 lg:grid-cols-3">
        <WorkTimeCard s={settings.data} />
        <HolidayOptionsCard s={settings.data} />
        <MarginCard />
      </div>
      <TimeOptionsCard />
      <ControllingOptionsCard />
      <BillingCard />
      <BankCard s={settings.data} />
    </PageBody>
  );
}

const keys = [['company'], ['me'], ['org-structure']];

function CompanyCard({ s }: { s: CompanySettings }) {
  const init = () => ({ name: s.tenant.name, country: s.tenant.country, region: s.tenant.region, ...(s.profile ?? {}) });
  const [d, setD] = useState<Record<string, string | null>>(init);
  useEffect(() => setD(init()), [s]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useApiMutation(
    () => ({
      path: '/settings/company',
      method: 'PUT',
      body: Object.fromEntries(['name', 'country', 'region', 'street', 'postalCode', 'city', 'phone', 'email', 'website', 'taxNumber', 'vatId'].map((k) => [k, d[k] ?? null])),
    }),
    keys,
  );
  const text = (k: string, label: string, cls = '') => (
    <Field label={label} className={cls}>{(id) => <Input id={id} value={d[k] ?? ''} onChange={(e) => setD({ ...d, [k]: e.target.value })} />}</Field>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Firmenstammdaten</CardTitle>
        <CardDescription>Liegen am Mandanten (1.1). Land und Region legen die Feiertage fest, sofern Organisationseinheiten nichts anderes bestimmen.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4 sm:grid-cols-6" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          {text('name', 'Firmenname', 'sm:col-span-4')}
          <Field label="Erstes Wirtschaftsjahr" className="sm:col-span-2" hint="später nicht mehr änderbar (11.2)">
            {(id) => <Input id={id} className="num" disabled value={s.tenant.firstFiscalYear ?? ''} />}
          </Field>
          {text('street', 'Straße', 'sm:col-span-6')}
          {text('postalCode', 'PLZ', 'sm:col-span-2')}
          {text('city', 'Ort', 'sm:col-span-4')}
          <Field label="Land und Region (Feiertage)" className="sm:col-span-6">
            {(id) => <HolidayRegionSelect id={id} country={d.country ?? 'DE'} region={d.region ?? null} onChange={(c, r) => setD({ ...d, country: c, region: r })} />}
          </Field>
          {text('phone', 'Telefon', 'sm:col-span-2')}
          {text('email', 'E-Mail', 'sm:col-span-2')}
          {text('website', 'Website', 'sm:col-span-2')}
          {text('taxNumber', 'Steuernummer', 'sm:col-span-3')}
          {text('vatId', 'USt-IdNr.', 'sm:col-span-3')}
          <div className="flex items-center gap-3 sm:col-span-6">
            <Button type="submit" disabled={save.isPending}>Speichern</Button>
            {save.isSuccess && <span className="text-sm text-muted-foreground">Gespeichert.</span>}
            <FormError error={save.error} />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function WorkTimeCard({ s }: { s: CompanySettings }) {
  const [open, setOpen] = useState(false);
  const [validFrom, setValidFrom] = useState(today());
  const [hours, setHours] = useState('40');
  const save = useApiMutation(() => {
    const n = Number(hours.replace(',', '.'));
    if (Number.isNaN(n) || n <= 0 || n > 70) throw new Error('Wochenstunden zwischen 1 und 70 eingeben.');
    return { path: '/settings/work-time-standards', method: 'POST', body: { validFrom, weeklyMinutes: Math.round(n * 60) } };
  }, keys);
  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-2">
          <div className="flex-1">
            <CardTitle>Firmenstandard Wochenarbeitszeit</CardTitle>
            <CardDescription>Basis für Voll-/Teilzeit und FTE (2.1.2). Änderungen gelten ab Datum.</CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}><PlusIcon /> Neu ab …</Button>
        </div>
      </CardHeader>
      <CardContent>
        <Table>
          <thead><tr><Th>gültig ab</Th><Th num>Stunden/Woche</Th></tr></thead>
          <tbody>
            {s.workTimeStandards.map((w) => (
              <Tr key={w.id}><Td className="num">{fmtDate(w.validFrom)}</Td><Td num>{fmtHours(w.weeklyMinutes)}</Td></Tr>
            ))}
          </tbody>
        </Table>
      </CardContent>
      <FormDialog open={open} onOpenChange={setOpen} title="Neuer Firmenstandard" description="Die FTE vergangener Monate bleiben unverändert." onSubmit={() => save.mutate(undefined, { onSuccess: () => setOpen(false) })} pending={save.isPending} error={save.error}>
        <Field label="gültig ab">{(id) => <Input id={id} type="date" required value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />}</Field>
        <Field label="Stunden je Woche">{(id) => <Input id={id} className="num" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} />}</Field>
      </FormDialog>
    </Card>
  );
}

function HolidayOptionsCard({ s }: { s: CompanySettings }) {
  const save = useApiMutation((body: Partial<CompanySettings['options']>) => ({ path: '/settings/holiday-options', method: 'PUT', body }), keys);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Feiertage</CardTitle>
        <CardDescription>Halbe Tage am 24. und 31.12. (2.4)</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <Checkbox label="24.12. ist ein halber Tag" checked={s.options.halfDayDec24} onChange={(e) => save.mutate({ halfDayDec24: e.target.checked })} />
        <Checkbox label="31.12. ist ein halber Tag" checked={s.options.halfDayDec31} onChange={(e) => save.mutate({ halfDayDec31: e.target.checked })} />
        <FormError error={save.error} />
      </CardContent>
    </Card>
  );
}

function BankCard({ s }: { s: CompanySettings }) {
  const [draft, setDraft] = useState<{ id?: string; name: string; iban: string; bic: string; isDefault: boolean } | null>(null);
  const save = useApiMutation(
    () => {
      const body = { name: draft!.name, iban: draft!.iban, bic: draft!.bic || null, isDefault: draft!.isDefault };
      return draft!.id ? { path: `/settings/bank-accounts/${draft!.id}`, method: 'PATCH', body } : { path: '/settings/bank-accounts', method: 'POST', body };
    },
    keys,
  );
  const del = useApiMutation((id: string) => ({ path: `/settings/bank-accounts/${id}`, method: 'DELETE' }), keys);
  const fmtIban = (iban: string) => iban.replace(/(.{4})/g, '$1 ').trim();
  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-2">
          <div className="flex-1">
            <CardTitle>Bankverbindungen</CardTitle>
            <CardDescription>Für Rechnungen (7.1) und den Kontoabgleich (7.3).</CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={() => setDraft({ name: '', iban: '', bic: '', isDefault: s.bankAccounts.length === 0 })}><PlusIcon /> Konto</Button>
        </div>
      </CardHeader>
      <CardContent>
        <Table>
          <thead><tr><Th>Bezeichnung</Th><Th>IBAN</Th><Th>BIC</Th><Th className="w-20" /></tr></thead>
          <tbody>
            {s.bankAccounts.map((b) => (
              <Tr key={b.id}>
                <Td>{b.name} {b.isDefault && <Badge className="ml-1"><StarIcon className="mr-1 size-3" />Standard</Badge>}</Td>
                <Td className="num">{fmtIban(b.iban)}</Td>
                <Td className="num">{b.bic ?? '—'}</Td>
                <Td className="whitespace-nowrap text-right">
                  <Button variant="ghost" size="icon-sm" aria-label={`${b.name} bearbeiten`} onClick={() => setDraft({ id: b.id, name: b.name, iban: fmtIban(b.iban), bic: b.bic ?? '', isDefault: b.isDefault })}><PencilIcon /></Button>
                  <Button variant="ghost" size="icon-sm" aria-label={`${b.name} löschen`} onClick={() => del.mutate(b.id)}><Trash2Icon /></Button>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
        <FormError error={del.error} />
      </CardContent>
      {draft && (
        <FormDialog open onOpenChange={(o) => !o && setDraft(null)} title={draft.id ? 'Bankverbindung bearbeiten' : 'Bankverbindung anlegen'} onSubmit={() => save.mutate(undefined, { onSuccess: () => setDraft(null) })} pending={save.isPending} error={save.error}>
          <Field label="Bezeichnung">{(id) => <Input id={id} required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}</Field>
          <Field label="IBAN">{(id) => <Input id={id} className="num" required value={draft.iban} onChange={(e) => setDraft({ ...draft, iban: e.target.value })} />}</Field>
          <Field label="BIC">{(id) => <Input id={id} className="num" value={draft.bic} onChange={(e) => setDraft({ ...draft, bic: e.target.value.toUpperCase() })} />}</Field>
          <Checkbox label="Standardkonto" checked={draft.isDefault} onChange={(e) => setDraft({ ...draft, isDefault: e.target.checked })} />
        </FormDialog>
      )}
    </Card>
  );
}

/** 5.2 Vorgabe der Gewinnmarge für neue Projekte (Geschäftsführung; Teams können abweichen). */
function MarginCard() {
  const margins = useQuery(q.margins);
  const [value, setValue] = useState<string | null>(null);
  const save = useApiMutation(() => ({ path: '/settings/margin', method: 'PUT', body: { defaultMarginPct: (value ?? '').trim() } }), [['margins']]);
  const current = margins.data?.defaultMarginPct.replace('.', ',') ?? '';
  return (
    <Card>
      <CardHeader>
        <CardTitle>Zielmarge (Vorgabe)</CardTitle>
        <CardDescription>Gewinnmarge neuer Projekte in der Budgetierung (5.2). Teamleiter können sie für ihr Team abweichend festlegen.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <Field label="Marge in %">{(id) => <Input id={id} className="num w-24" inputMode="decimal" value={value ?? current} onChange={(e) => setValue(e.target.value)} />}</Field>
          <Button type="submit" size="sm" disabled={save.isPending || value === null}>Speichern</Button>
        </form>
        <FormError error={save.error} />
      </CardContent>
    </Card>
  );
}

/** 6.1 Prüfstufen, Grenzwerte des Arbeitszeitgesetzes und Frist für eigene Korrekturen (11.2). */
function TimeOptionsCard() {
  const opts = useQuery({ queryKey: ['settings-time'], queryFn: () => api<Record<string, string | number>>('/settings/time') });
  const [d, setD] = useState<Record<string, string> | null>(null);
  const cur = d ?? (opts.data ? Object.fromEntries(Object.entries(opts.data).map(([k, v]) => [k, typeof v === 'number' && k.endsWith('Minutes') ? String(v / 60).replace('.', ',') : String(v)])) : null);
  const save = useApiMutation(() => {
    const c = cur!;
    const h = (k: string) => Math.round(Number(c[k]!.replace(',', '.')) * 60);
    return {
      path: '/settings/time',
      method: 'PUT',
      body: {
        breakCheckLevel: c.breakCheckLevel,
        workTimeCheckLevel: c.workTimeCheckLevel,
        dailyWarnMinutes: h('dailyWarnMinutes'),
        dailyMaxMinutes: h('dailyMaxMinutes'),
        restMinutes: h('restMinutes'),
        averageWeeks: Number(c.averageWeeks),
        ownEntryEditDays: Number(c.ownEntryEditDays),
      },
    };
  }, [['settings-time'], ['time-month']]);
  if (!cur) return null;
  const set = (k: string, v: string) => setD({ ...cur, [k]: v });
  const level = (k: string, label: string) => (
    <Field label={label}>
      {(id) => (
        <select id={id} className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm" value={cur[k]} onChange={(e) => set(k, e.target.value)}>
          <option value="off">aus</option>
          <option value="warn">Warnung</option>
          <option value="block">Speichern verhindern</option>
        </select>
      )}
    </Field>
  );
  const num = (k: string, label: string, hint?: string) => (
    <Field label={label} hint={hint}>{(id) => <Input id={id} className="num" inputMode="decimal" value={cur[k]} onChange={(e) => set(k, e.target.value)} />}</Field>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Zeiterfassung: Prüfungen</CardTitle>
        <CardDescription>Pausen- und Arbeitszeitprüfung (6.1). Abweichende Tarif- oder Betriebsvereinbarungen hier abbilden.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => setD(null) }); }}>
          {level('breakCheckLevel', 'Pausenprüfung')}
          {level('workTimeCheckLevel', 'Arbeitszeitgesetz')}
          {num('dailyWarnMinutes', 'Warnung ab (h/Tag)')}
          {num('dailyMaxMinutes', 'Verstoß ab (h/Tag)')}
          {num('restMinutes', 'Ruhezeit (h)')}
          {num('averageWeeks', 'Ausgleichszeitraum (Wochen)')}
          {num('ownEntryEditDays', 'eigene Korrektur (Tage zurück)', 'Entscheidung Phase 4: 2')}
          <div className="flex items-end gap-3">
            <Button type="submit" size="sm" disabled={save.isPending || d === null}>Speichern</Button>
          </div>
          <div className="sm:col-span-4"><FormError error={save.error} /></div>
        </form>
      </CardContent>
    </Card>
  );
}

/** 8.1 Fenster für den Projektstundensatz, 9.3 Schwellen der aktiven Warnungen und der Ampel. */
function ControllingOptionsCard() {
  const opts = useQuery(q.controllingSettings);
  const [d, setD] = useState<Record<string, string> | null>(null);
  const cur = d ?? (opts.data ? Object.fromEntries(Object.entries(opts.data).map(([k, v]) => [k, String(v)])) : null);
  const save = useApiMutation(
    () => ({ path: '/settings/controlling', method: 'PUT', body: Object.fromEntries(Object.entries(cur!).map(([k, v]) => [k, Number(v)])) }),
    [['settings-controlling'], ['controlling'], ['target-control'], ['offers'], ['dashboard']],
  );
  if (!cur) return null;
  const num = (k: string, label: string, hint?: string) => (
    <Field label={label} hint={hint}>{(id) => <Input id={id} className="num" inputMode="numeric" value={cur[k]} onChange={(e) => setD({ ...cur, [k]: e.target.value })} />}</Field>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Rechenkern, Warnungen und Ziele</CardTitle>
        <CardDescription>Zeitraum für den internen Projektstundensatz (8.1), Auslöser der aktiven Warnungen und Ampel „kalkulierte vs. geleistete Stunden“ (9.3), Ampel der Zielkontrolle (9.2) und Auftragswahrscheinlichkeit je Status (4.2.3).</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => setD(null) }); }}>
          {num('rateWindowMonths', 'Satz-Zeitraum (Monate)', 'Standard 3')}
          {num('warnBudgetHoursPct', 'Budget verbraucht ab (% Std.)', 'Standard 80')}
          {num('warnBudgetProgressPct', '… bei Fortschritt unter (%)', 'Standard 80')}
          {num('warnProgressStaleDays', 'Fortschritt veraltet (Tage)', 'Standard 30')}
          {num('trafficYellowPct', 'Ampel gelb ab (%)', 'Standard 80')}
          {num('trafficRedPct', 'Ampel rot ab (%)', 'Standard 100')}
          {num('targetGreenPct', 'Zielkontrolle grün ab (% Abw.)', 'Standard 0')}
          {num('targetRedPct', 'Zielkontrolle rot unter (% Abw.)', 'Standard −10')}
          {num('offerProbPreparation', 'Wahrsch. Angebotserstellung (%)', 'Standard 10')}
          {num('offerProbSubmitted', 'Wahrsch. Angebot abgegeben (%)', 'Standard 30')}
          <div className="flex items-end gap-3 sm:col-span-3 lg:col-span-6">
            <Button type="submit" size="sm" disabled={save.isPending || d === null}>Speichern</Button>
            <FormError error={save.error} />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** 7.1 Betragsgrenze und Nummernkreis, 7.4 Mahnstufen, 9.3 „Leistung nicht abgerechnet“, 9.4 Umsatzsteuer im Liquiditätsplan. */
function BillingCard() {
  const opts = useQuery(q.dunningSettings);
  const [d, setD] = useState<Record<string, string> | null>(null);
  const o = opts.data;
  const cur =
    d ??
    (o
      ? {
          invoiceNumberPattern: o.invoiceNumberPattern,
          invoiceNumberPerUnit: o.invoiceNumberPerUnit ? 'yes' : 'no',
          offerNumberPattern: o.offerNumberPattern,
          offerValidDays: String(o.offerValidDays),
          dunningNumberPattern: o.dunningNumberPattern,
          paymentTermDays: String(o.paymentTermDays),
          invoiceApprovalLimit: centsToInput(o.invoiceApprovalLimitCents),
          incomingApprovalLimit: centsToInput(o.incomingApprovalLimitCents),
          warnBillable: centsToInput(o.warnBillableCents),
          warnBillableDays: String(o.warnBillableDays),
          vatTaxation: o.vatTaxation,
          vatPeriod: o.vatPeriod,
          vatExtension: o.vatExtension ? 'yes' : 'no',
          vatSpecialPrepayment: centsToInput(o.vatSpecialPrepaymentCents),
          ...Object.fromEntries(o.levels.flatMap((l) => [[`days${l.level}`, String(l.daysAfterPrevious)], [`fee${l.level}`, centsToInput(l.feeCents)]])),
        }
      : null);
  const save = useApiMutation(() => {
    const c = cur!;
    const euro = (k: string) => parseEuro(c[k] ?? '') ?? 0;
    return {
      path: '/settings/billing',
      method: 'PUT',
      body: {
        invoiceNumberPattern: c.invoiceNumberPattern,
        invoiceNumberPerUnit: c.invoiceNumberPerUnit === 'yes',
        offerNumberPattern: c.offerNumberPattern,
        offerValidDays: Number(c.offerValidDays),
        dunningNumberPattern: c.dunningNumberPattern,
        paymentTermDays: Number(c.paymentTermDays),
        invoiceApprovalLimitCents: euro('invoiceApprovalLimit'),
        incomingApprovalLimitCents: euro('incomingApprovalLimit'),
        warnBillableCents: euro('warnBillable'),
        warnBillableDays: Number(c.warnBillableDays),
        vatTaxation: c.vatTaxation,
        vatPeriod: c.vatPeriod,
        vatExtension: c.vatExtension === 'yes',
        vatSpecialPrepaymentCents: euro('vatSpecialPrepayment'),
        levels: o!.levels.map((l) => ({ level: l.level, daysAfterPrevious: Number(c[`days${l.level}`]), feeCents: euro(`fee${l.level}`) })),
      },
    };
  }, [['settings-dunning'], ['dunning'], ['liquidity'], ['controlling'], ['invoices'], ['incoming-invoices']]);
  if (!o || !cur || !o.canEdit) return null;
  const set = (k: string, v: string) => setD({ ...cur, [k]: v });
  const input = (k: string, label: string, hint?: string) => (
    <Field label={label} hint={hint}>{(id) => <Input id={id} className="num" inputMode="decimal" value={cur[k] ?? ''} onChange={(e) => set(k, e.target.value)} />}</Field>
  );
  const select = (k: string, label: string, options: [string, string][]) => (
    <Field label={label}>
      {(id) => (
        <select id={id} className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm" value={cur[k]} onChange={(e) => set(k, e.target.value)}>
          {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      )}
    </Field>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Abrechnung, Mahnwesen und Umsatzsteuer</CardTitle>
        <CardDescription>
          Rechnungsnummernkreis und Betragsgrenze für die Freigabe durch die Geschäftsführung (7.1), Mahnstufen (7.4), Warnung „Leistung nicht abgerechnet“ (9.3),
          Umsatzsteuer im Liquiditätsplan (9.4). Basiszinssatz (pflegt die Verwaltung jedes Halbjahr unter Mahnwesen): {o.baseRates[0] ? `${Number(o.baseRates[0].ratePct).toLocaleString('de-DE')} % seit ${fmtDate(o.baseRates[0].validFrom)}` : '—'}.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => setD(null) }); }}>
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label="Rechnungsnummer (Muster)" className="sm:col-span-2" hint="Variablen {JJJJ}, {JJ}, {MM}, {OE} (Kürzel der Organisationseinheit) und genau eine laufende Nummer {NNNN}; z. B. RE-{JJJJ}-{NNNN} → RE-2026-0001">
              {(id) => <Input id={id} className="num" value={cur.invoiceNumberPattern} onChange={(e) => set('invoiceNumberPattern', e.target.value)} />}
            </Field>
            {select('invoiceNumberPerUnit', 'Nummernkreise', [['no', 'einer je Mandant'], ['yes', 'je Organisationseinheit']])}
            <Field label="Angebotsnummer (Muster, 4.2.3)" className="sm:col-span-2" hint="gleiche Variablen; eigener Zähler, Nummernkreise wie bei Rechnungen">
              {(id) => <Input id={id} className="num" value={cur.offerNumberPattern} onChange={(e) => set('offerNumberPattern', e.target.value)} />}
            </Field>
            {input('offerValidDays', 'Angebotsbindefrist (Tage)', 'Vorschlag für neue Angebote; Standard 30')}
            <Field label="Mahnnummer (Muster, 7.4)" className="sm:col-span-2" hint="gleiche Variablen; eigener Zähler je Mandant">
              {(id) => <Input id={id} className="num" value={cur.dunningNumberPattern} onChange={(e) => set('dunningNumberPattern', e.target.value)} />}
            </Field>
            {input('paymentTermDays', 'Zahlungsziel (Tage)', 'wenn beim Auftraggeber keines hinterlegt ist; Standard 14')}
            {input('invoiceApprovalLimit', 'Freigabe nur GF ab (netto, €)', 'Entscheidung Phase 7: 50.000 €')}
            {input('incomingApprovalLimit', 'Eingangsrechnungen: zusätzlich GF ab (netto, €)', 'Nachunternehmer 5.4.3, Start 50.000 €')}
            {input('warnBillable', 'nicht abgerechnet ab (€)', 'Standard 10.000 €')}
            {input('warnBillableDays', '… oder länger als (Tage)', 'Standard 30')}
            {select('vatTaxation', 'Versteuerung', [['accrual', 'Soll-Versteuerung'], ['cash', 'Ist-Versteuerung']])}
            {select('vatPeriod', 'Voranmeldung', [['month', 'monatlich'], ['quarter', 'vierteljährlich']])}
            {select('vatExtension', 'Dauerfristverlängerung', [['no', 'nein'], ['yes', 'ja']])}
            {input('vatSpecialPrepayment', 'Sondervorauszahlung (€)')}
          </div>
          <div className="grid gap-4 sm:grid-cols-4">
            {o.levels.map((l) => (
              <div key={l.level} className="space-y-2 rounded-md border p-3">
                <p className="text-sm font-medium">{l.label}</p>
                {input(`days${l.level}`, l.level === 1 ? 'Tage nach Fälligkeit (Vorschlag 5)' : 'Tage nach Vorstufe')}
                {input(`fee${l.level}`, 'Gebühr (€)')}
              </div>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <Button type="submit" size="sm" disabled={save.isPending || d === null}>Speichern</Button>
            <FormError error={save.error} />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
