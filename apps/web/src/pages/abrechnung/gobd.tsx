/**
 * 7.5 Revisionssicherheit (Spec-Update 25.11.2026, Stufe 3b): Export für Betriebsprüfung und Steuerberater je Zeitraum im
 * GDPdU-Format (ZIP mit index.xml, Belegliste und Tabellen) und Vorlage der Verfahrensdokumentation für Angebots-,
 * Rechnungs- und Mahnprozess mit den Einstellungen des Mandanten (Druckansicht, als PDF speichern).
 */
import { useQuery } from '@tanstack/react-query';
import { DownloadIcon, PrinterIcon } from 'lucide-react';
import { useState } from 'react';
import { Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Field, FormError, Section } from '@/components/ui/form';
import { api } from '@/lib/api';
import { fmtDate, fmtEuro, today } from '@/lib/format';
import { PageBody } from '@/pages/page-body';

interface Procedure {
  tenant: { name: string; street?: string | null; postalCode?: string | null; city?: string | null };
  today: string;
  options: {
    invoiceNumberPattern: string | null;
    invoiceNumberPerUnit: boolean;
    offerNumberPattern: string | null;
    dunningNumberPattern: string | null;
    invoiceApprovalLimitCents: number | null;
    paymentTermDays: number | null;
    offerValidDays: number | null;
  };
  permissions: { code: string; label: string; roles: string[] }[];
  dtdPresent: boolean;
}

export function GobdPage() {
  const year = today().slice(0, 4);
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(today());
  const proc = useQuery({ queryKey: ['gobd-procedure'], queryFn: () => api<Procedure>('/gobd/procedure') });
  const p = proc.data;
  const roles = (code: string) => p?.permissions.find((x) => x.code === code)?.roles.join(', ') || '—';
  return (
    <PageBody className="max-w-5xl">
      <Section title="Export für Betriebsprüfung und Steuerberater (GDPdU)">
        <div className="flex flex-wrap items-end gap-3 print:hidden">
          <Field label="Belegdatum von">{(id) => <Input id={id} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
          <Field label="bis">{(id) => <Input id={id} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
          <Button size="sm" asChild disabled={!from || !to || from > to}>
            <a href={`/api/v1/gdpdu-export?from=${from}&to=${to}`}>
              <DownloadIcon /> Export herunterladen (ZIP)
            </a>
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Inhalt: index.xml (Beschreibungsstandard), belegliste.csv (Angebote, Rechnungen, Mahnungen), rechnungen.csv, rechnungspositionen.csv, zahlungen.csv, mahnungen.csv, angebote.csv; Semikolon, Dezimalkomma,
          ohne Kopfzeile (Spalten in index.xml). {p && !p.dtdPresent && 'Die DTD gdpdu-01-09-2004.dtd liegt noch nicht bei; index.xml verweist auf sie (Prüfsoftware bringt sie mit).'}
        </p>
      </Section>

      <FormError error={proc.error} />
      {p && (
        <Section
          title="Verfahrensdokumentation (Vorlage)"
          actions={
            <Button size="sm" variant="outline" className="print:hidden" onClick={() => window.print()}>
              <PrinterIcon /> Drucken / als PDF speichern
            </Button>
          }
        >
          <article className="space-y-4 text-sm leading-relaxed">
            <header>
              <h2 className="text-lg font-semibold">Verfahrensdokumentation Angebots-, Rechnungs- und Mahnwesen</h2>
              <p className="text-muted-foreground">
                {p.tenant.name}
                {p.tenant.city && `, ${[p.tenant.street, [p.tenant.postalCode, p.tenant.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}`} · Stand {fmtDate(p.today)} · Vorlage, vom
                Unternehmen zu prüfen und zu ergänzen
              </p>
            </header>
            <Part title="1. Allgemeine Beschreibung">
              Angebote, Ausgangsrechnungen, Zahlungseingänge und Mahnungen werden ausschließlich in ProjectPulse erstellt und verwaltet. Jede Gesellschaft ist ein eigener Mandant mit eigenen
              Nummernkreisen, Belegen und eigenem Export; Daten verschiedener Mandanten sind in der Datenbank getrennt (Zeilensicherheit je Mandant).
            </Part>
            <Part title="2. Angebotsprozess">
              Angebote entstehen aus der Honorarberechnung eines Projekts als Entwurf. Mit dem Versand vergibt das Programm die Angebotsnummer nach dem Muster „{p.options.offerNumberPattern}“ und hält
              Berechnung, Empfänger, Absender und Kopf unveränderlich fest. Die Bindefrist beträgt standardmäßig {p.options.offerValidDays} Tage. Änderungen sind nur über einen Korrekturauftrag als neue
              Version möglich; versendete Angebote sind nicht löschbar. Berechtigt: {roles('project.edit')}.
            </Part>
            <Part title="3. Rechnungsprozess (Vier-Augen-Prinzip)">
              Rechnungen erstellt der Projektleiter als Entwurf ({roles('invoice_out.create')}); die Freigabe erteilt eine zweite berechtigte Person ({roles('invoice_out.approve')}), nie der Ersteller.
              {p.options.invoiceApprovalLimitCents !== null && ` Ab ${fmtEuro(p.options.invoiceApprovalLimitCents)} netto gibt nur ${roles('invoice_out.approve_large')} frei.`} Erst mit der Freigabe
              vergibt das Programm die Rechnungsnummer nach dem Muster „{p.options.invoiceNumberPattern}“{p.options.invoiceNumberPerUnit ? ' (eigene Kreise je Organisationseinheit)' : ''}, sperrt den
              Beleg und bucht den Erlös auf die Projektphasen. Der Empfänger zum Zeitpunkt der Freigabe wird am Beleg gespeichert. Extern erstellte Rechnungen werden als manuelle Rechnung mit ihrer
              Nummer erfasst und ebenso freigegeben. Das Zahlungsziel beträgt standardmäßig {p.options.paymentTermDays} Tage. Der Umsatzsteuersatz richtet sich nach dem Leistungszeitraum; bei einer
              Satzänderung werden Vorrechnungen in der kumulativen Abrechnung nachversteuert bzw. gemindert.
            </Part>
            <Part title="4. Korrekturen">
              Freigegebene Belege sind nicht lösch-, überschreib- oder editierbar; die Datenbank verhindert Änderungen an Nummer, Datum, Beträgen, Empfänger und Positionen. Korrekturen erfolgen nur
              durch Stornorechnung (ganz) oder Teilstornorechnung (einzelne Positionen) mit eigener Nummer und Gegenbuchung, anschließend gegebenenfalls Neuerstellung. Werden doppelt
              angelegte Adressen zusammengeführt, wird an gesperrten Belegen nur der Verweis auf den Adressstamm umgehängt; der am Beleg gespeicherte Empfänger bleibt unverändert, der
              Wechsel steht im Änderungsprotokoll.
            </Part>
            <Part title="5. Zahlungen, Mahnungen, Ausfälle">
              Zahlungseingänge werden mit Datum, Belegnummer und Zuordnung zu Rechnungen erfasst ({roles('payments.manage')}); Differenzen (Skonto, Sicherheitseinbehalt, sonstige) werden mit Grund
              ausgebucht. Mahnungen entstehen aus dem Mahnvorschlag nur bei aktuellem Zahlungsstand, erhalten eine Mahnnummer nach dem Muster „{p.options.dunningNumberPattern}“ und sind nach dem
              Erstellen gesperrt. Übergaben an das Inkasso und Zahlungsausfälle werden mit Datum und Grund dokumentiert; ein Ausfall mindert den Erlös.
            </Part>
            <Part title="6. Protokollierung und Datensicherheit">
              Änderungen an Stamm- und Bewegungsdaten werden im Änderungsprotokoll mit Benutzer, Zeitpunkt und altem und neuem Wert festgehalten. Die Rechte werden über Rollen vergeben und serverseitig
              geprüft. Datensicherung, Wiederherstellung und die Aufbewahrung über die gesetzlichen Fristen (§ 147 AO) regelt der Betrieb der Datenbank; bitte hier das eigene Verfahren beschreiben.
            </Part>
            <Part title="7. Datenzugriff der Finanzverwaltung">
              Für die Betriebsprüfung stellt das Programm je Zeitraum einen Export im Beschreibungsstandard (GDPdU) bereit: Belegliste und Tabellen zu Rechnungen, Positionen, Zahlungen, Mahnungen und
              Angeboten mit Beschreibungsdatei index.xml.
            </Part>
          </article>
        </Section>
      )}
    </PageBody>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1 break-inside-avoid">
      <h3 className="font-semibold">{title}</h3>
      <p>{children}</p>
    </section>
  );
}
