/**
 * 4.2.3 Angebotsbeleg einer Honorarberechnung als Druckansicht („Drucken / als PDF speichern“ im Browser):
 * je Leistungsbild der Rechenweg (Bezugswert, Honorarzone, Honorarsatz, Tafelwerte, Grundhonorar), Leistungsphasen mit
 * vereinbarten Anteilen, Zuschläge, Positionen mit Druckoptionen (Detailtext, nur Name, optional), Summen.
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { ArrowLeftIcon } from 'lucide-react';
import { Fragment } from 'react';
import { FormError } from '@/components/ui/form';
import { api } from '@/lib/api';
import { DIN276_2018, fillOfferText } from '@pulse/domain';
import { fmtDate, fmtEuro, today } from '@/lib/format';
import { Sheet } from '@/pages/abrechnung/druck';

interface Line {
  key: string;
  serviceId: string | null;
  kind: 'phase' | 'extra_phase' | 'surcharge' | 'item' | 'special' | 'rounding';
  label: string;
  lp: number | null;
  agreedCents: number;
}

export interface OfferService {
  id: string;
  label: string;
  section: string;
  profileName: string;
  unitLabel: string;
  unit: 'eur' | 'ha' | 've';
  zoneLabel: string;
  ruleSet?: string;
  zoneDetail?: { mode: 'points' | 'object'; rows: { text: string; max: number; points: number }[]; objectRef: string | null } | null;
  costSourceId?: string | null;
  printNote: string | null;
  basis: { value: string; lph8?: string; rule: string; steps: string[] };
  ratePct: string;
  table: { vonCents: number | null; bisCents: number | null; source: 'hoai' | 'rift' | 'extrapolated' | 'fixed' | 'none' };
  baseFeeCents: number;
  phases: { key: string; lp: number; name: string; hoaiPct: number; agreedPct: string; agreedCents: number }[];
  lines: Line[];
  agreedCents: number;
}

interface OfferItem {
  id: string;
  serviceId: string | null;
  kind: string;
  label: string;
  detailText: string | null;
  nameOnly: boolean;
  optional: boolean;
  calc: 'pct' | 'qty' | 'flat';
  pct: string | null;
  qty: string | null;
  unit: string | null;
  unitPriceCents: number | null;
  amountCents: number;
}

export interface Offer {
  calc: { id: string; name: string; vatRatePct: string; retentionPct: string; retentionMode: 'none' | 'cumulative' | 'invoice' | 'flat'; retentionFlatCents: number; note: string | null; kind: 'main' | 'addendum'; number: string | null };
  project: { id: string; number: string; name: string; constructionProject: string | null };
  client: { name: string; name2: string | null; street: string | null; postalCode: string | null; city: string | null; salutation: string | null } | null;
  issuer: { name: string; street?: string | null; postalCode?: string | null; city?: string | null; phone?: string | null; email?: string | null; taxNumber?: string | null; vatId?: string | null; bank: { name: string; iban: string; bic: string | null } | null };
  services: OfferService[];
  items: OfferItem[];
  lines: Line[];
  result: { agreedNetCents: number; vatCents: number; grossCents: number; retentionCents: number };
  costSources?: { id: string; stageLabel: string; lines: { code: string; label: string | null; amountCents: number }[] }[];
}

const n = (v: string | number | null | undefined, digits = 2) => (v === null || v === undefined ? '' : Number(v).toLocaleString('de-DE', { maximumFractionDigits: digits }));
const SOURCE_NOTE: Record<OfferService['table']['source'], string> = {
  hoai: '',
  rift: ' (erweiterte Honorartafel RifT, außerhalb der HOAI-Tafel frei vereinbart)',
  extrapolated: ' (Fortschreibung der Tafel, außerhalb der HOAI frei vereinbart)',
  fixed: ' (frei vereinbart)',
  none: ' (außerhalb der Tafel, frei zu vereinbaren)',
};

/** Rechenweg einer Position (prozentual, Menge × Einheitspreis) */
function itemCalc(it: OfferItem) {
  if (it.calc === 'pct') return `${n(it.pct)} %`;
  if (it.calc === 'qty') return `${n(it.qty)} ${it.unit ?? ''} × ${fmtEuro(it.unitPriceCents)}`;
  return '';
}

function ItemRows({ items }: { items: OfferItem[] }) {
  return (
    <>
      {items.map((it) => (
        <tr key={it.id} className="border-b border-neutral-200 align-top">
          <td className="py-0.5">
            {it.label}
            {it.optional && <span className="text-neutral-600"> (optional, nicht in der Summe)</span>}
            {!it.nameOnly && it.detailText && <p className="whitespace-pre-line text-xs text-neutral-600">{it.detailText}</p>}
          </td>
          <td className="num py-0.5 text-right text-neutral-600">{it.nameOnly ? '' : itemCalc(it)}</td>
          <td className="num py-0.5 text-right">{it.optional ? '' : fmtEuro(it.amountCents)}</td>
        </tr>
      ))}
    </>
  );
}

/** Kopf eines Angebotsbelegs (4.2.3); ohne Beleg (Vorschau eines Ansatzes) gelten die Vorgaben */
export interface OfferHead {
  number: string | null;
  date: string;
  validUntil: string | null;
  title: string;
  reference: string | null;
  attachments: string | null;
  extraFields: { label: string; value: string }[] | null;
  intro: string | null;
  closing: string | null;
  contact: { name: string; email: string | null; phone: string | null } | null;
  recipient: Offer['client'];
  printCosts: boolean;
  printCalcPath: boolean;
  printZone: boolean;
  draft: boolean;
}

export function OfferPrintPage() {
  const { projectId, calcId } = useParams({ strict: false }) as { projectId: string; calcId: string };
  const data = useQuery({ queryKey: ['fees', projectId, 'offer', calcId], queryFn: () => api<Offer>(`/fee-calculations/${calcId}/offer`) });
  const d = data.data;
  const back = (
    <Link to="/projekte/$projectId" params={{ projectId }} search={{ tab: 'honorar' }} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeftIcon className="size-4" /> zur Honorarberechnung
    </Link>
  );
  if (data.error) return <div className="p-6"><FormError error={data.error} /></div>;
  if (!d) return null;
  return (
    <Sheet back={back}>
      <OfferDocument
        d={d}
        head={{
          number: null,
          date: today(),
          validUntil: null,
          title: d.calc.kind === 'addendum' ? `Nachtragsangebot ${d.calc.number} – ${d.calc.name}` : `Honorarangebot – ${d.calc.name}`,
          reference: null,
          attachments: null,
          extraFields: null,
          intro: '{Anrede}\n\nfür die Planungsleistungen zum Bauvorhaben {Bauvorhaben} bieten wir Ihnen auf Grundlage der HOAI 2021 folgendes Honorar an:',
          closing: 'Wir freuen uns auf Ihren Auftrag.\n\nMit freundlichen Grüßen',
          contact: null,
          recipient: d.client,
          printCosts: false,
          printCalcPath: true,
          printZone: false,
          draft: true,
        }}
      />
    </Sheet>
  );
}

export function OfferDocument({ d, head }: { d: Offer; head: OfferHead }) {
  const i = d.issuer;
  const c = head.recipient;
  const sender = [i.name, i.street, [i.postalCode, i.city].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
  const ansatzItems = d.items.filter((x) => !x.serviceId);
  const rounding = d.lines.find((l) => l.kind === 'rounding');
  const fill = (t: string | null) =>
    t
      ? fillOfferText(t, {
          Anrede: c?.salutation ?? 'Sehr geehrte Damen und Herren,',
          Bauvorhaben: d.project.constructionProject ?? d.project.name,
          Projekt: `${d.project.number} ${d.project.name}`,
          Bindefrist: head.validUntil ? fmtDate(head.validUntil) : '',
          Angebotsnummer: head.number ?? '',
          Ansprechpartner: head.contact?.name ?? '',
        })
      : null;
  const retention =
    d.calc.retentionMode === 'flat'
      ? `Sicherheitseinbehalt pauschal ${fmtEuro(d.calc.retentionFlatCents)}, fällig mit der Schlussrechnung.`
      : d.calc.retentionMode !== 'none' && Number(d.calc.retentionPct) > 0
        ? `Von Abschlagsrechnungen wird ein Sicherheitseinbehalt von ${n(d.calc.retentionPct)} % einbehalten, fällig mit der Schlussrechnung.`
        : null;
  const usedSources = head.printCosts ? (d.costSources ?? []).filter((x) => d.services.some((s) => s.costSourceId === x.id)) : [];
  return (
    <>
      {head.draft && <p className="rounded border border-dashed border-amber-500 px-2 py-1 text-center text-xs text-amber-700 print:border-neutral-400 print:text-neutral-600">Entwurf – noch nicht versendet</p>}
      <header className="flex justify-between gap-6">
        <div>
          <p className="text-lg font-semibold">{i.name}</p>
          <p className="text-xs text-neutral-600">{[i.street, [i.postalCode, i.city].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="text-right text-xs text-neutral-600">
          {i.phone && <p>Tel. {i.phone}</p>}
          {i.email && <p>{i.email}</p>}
        </div>
      </header>
      <div className="grid grid-cols-[1fr_auto] gap-6 pt-4">
        <address className="not-italic">
          <p className="text-[8pt] text-neutral-500 underline">{sender}</p>
          {c ? (
            <>
              <p>{c.name}</p>
              {c.name2 && <p>{c.name2}</p>}
              {c.street && <p>{c.street}</p>}
              <p>{[c.postalCode, c.city].filter(Boolean).join(' ')}</p>
            </>
          ) : (
            <p>—</p>
          )}
        </address>
        <dl className="grid grid-cols-[auto_auto] gap-x-4 text-sm">
          {head.number && (
            <>
              <dt className="text-neutral-600">Angebot</dt>
              <dd className="num text-right">{head.number}</dd>
            </>
          )}
          <dt className="text-neutral-600">Datum</dt>
          <dd className="num text-right">{fmtDate(head.date)}</dd>
          {head.validUntil && (
            <>
              <dt className="text-neutral-600">gültig bis</dt>
              <dd className="num text-right">{fmtDate(head.validUntil)}</dd>
            </>
          )}
          <dt className="text-neutral-600">Projekt</dt>
          <dd className="num text-right">{d.project.number}</dd>
          {d.calc.number && (
            <>
              <dt className="text-neutral-600">Nachtrag</dt>
              <dd className="num text-right">{d.calc.number}</dd>
            </>
          )}
          {(head.extraFields ?? []).map((f) => (
            <Fragment key={f.label}>
              <dt className="text-neutral-600">{f.label}</dt>
              <dd className="text-right">{f.value}</dd>
            </Fragment>
          ))}
          {head.contact && (
            <>
              <dt className="text-neutral-600">Ansprechpartner</dt>
              <dd className="text-right">{head.contact.name}</dd>
              {head.contact.phone && (
                <>
                  <dt className="text-neutral-600">Telefon</dt>
                  <dd className="text-right">{head.contact.phone}</dd>
                </>
              )}
              {head.contact.email && (
                <>
                  <dt className="text-neutral-600">E-Mail</dt>
                  <dd className="text-right">{head.contact.email}</dd>
                </>
              )}
            </>
          )}
        </dl>
      </div>
      <h1 className="pt-4 text-xl font-semibold">{head.title}</h1>
      <p>Bauvorhaben: {d.project.constructionProject ?? d.project.name}</p>
      {head.reference && <p>Bezug: {head.reference}</p>}
      {head.intro && <p className="whitespace-pre-line">{fill(head.intro)}</p>}

      {d.services.map((s, idx) => {
        const extra = s.lines.filter((l) => l.kind === 'extra_phase' || l.kind === 'surcharge');
        const own = d.items.filter((x) => x.serviceId === s.id);
        return (
          <section key={s.id} className="space-y-1 break-inside-avoid">
            <h2 className="font-semibold">
              {idx + 1}. {s.profileName}
              {s.label !== s.profileName && <span className="font-normal"> – {s.label.replace(`${s.profileName} – `, '')}</span>}
              <span className="font-normal text-neutral-600"> ({s.section}{s.ruleSet === 'HOAI' ? ' HOAI' : ''})</span>
            </h2>
            <table className="w-full border-collapse text-sm">
              <tbody>
                <tr>
                  <td className="py-0.5 text-neutral-600">{s.unitLabel}</td>
                  <td className="num py-0.5 text-right" colSpan={2}>{s.unit === 'eur' ? fmtEuro(Math.round(Number(s.basis.value) * 100)) : n(s.basis.value, 4)}</td>
                </tr>
                {head.printCalcPath && s.basis.steps.length > 0 && (
                  <tr>
                    <td colSpan={3} className="pb-1 text-xs text-neutral-600">{s.basis.steps.join(' · ')}</td>
                  </tr>
                )}
                <tr>
                  <td className="py-0.5 text-neutral-600">Honorarzone · Honorarsatz</td>
                  <td className="num whitespace-nowrap py-0.5 text-right" colSpan={2}>Zone {s.zoneLabel} · {n(s.ratePct)} % der Spanne</td>
                </tr>
                {head.printZone && s.zoneDetail?.mode === 'points' && (
                  <tr>
                    <td colSpan={3} className="pb-1 text-xs text-neutral-600">
                      Honorarzone nach Punkten: {s.zoneDetail.rows.map((r) => `${r.text} ${r.points}/${r.max}`).join(' · ')} = {s.zoneDetail.rows.reduce((x, r) => x + r.points, 0)} Punkte
                    </td>
                  </tr>
                )}
                {head.printZone && s.zoneDetail?.mode === 'object' && (
                  <tr>
                    <td colSpan={3} className="pb-1 text-xs text-neutral-600">Honorarzone nach Objektliste: {s.zoneDetail.objectRef}</td>
                  </tr>
                )}
                {head.printCalcPath && s.table.vonCents !== null && (
                  <tr>
                    <td className="py-0.5 text-neutral-600">Tafelwerte von – bis (§ 13 interpoliert)</td>
                    <td className="num py-0.5 text-right" colSpan={2}>{fmtEuro(s.table.vonCents)} – {fmtEuro(s.table.bisCents)}</td>
                  </tr>
                )}
                <tr className="border-b border-neutral-300">
                  <td className="py-0.5 font-medium">Grundhonorar (100 %){SOURCE_NOTE[s.table.source]}</td>
                  <td colSpan={2} className="num py-0.5 text-right font-medium">{fmtEuro(s.baseFeeCents)}</td>
                </tr>
                {s.phases.map((ph) => (
                  <tr key={ph.key} className="border-b border-neutral-200">
                    <td className="py-0.5">LP {ph.lp} {ph.name}</td>
                    <td className="num py-0.5 text-right text-neutral-600">{n(ph.agreedPct)} %</td>
                    <td className="num py-0.5 text-right">{fmtEuro(ph.agreedCents)}</td>
                  </tr>
                ))}
                {extra.map((l) => (
                  <tr key={l.key} className="border-b border-neutral-200">
                    <td className="py-0.5">{l.label}</td>
                    <td />
                    <td className="num py-0.5 text-right">{fmtEuro(l.agreedCents)}</td>
                  </tr>
                ))}
                <ItemRows items={own} />
              </tbody>
            </table>
            {s.printNote && <p className="whitespace-pre-line text-xs text-neutral-600">{s.printNote}</p>}
            <p className="flex justify-between border-t pt-0.5 text-sm font-medium"><span>Summe {idx + 1}. {s.profileName}</span><span className="num">{fmtEuro(s.agreedCents)}</span></p>
          </section>
        );
      })}

      {(ansatzItems.length > 0 || rounding) && (
        <section className="space-y-1 break-inside-avoid">
          {d.services.length > 0 && <h2 className="font-semibold">{d.services.length + 1}. Weitere Positionen</h2>}
          <table className="w-full border-collapse text-sm">
            <tbody>
              <ItemRows items={ansatzItems} />
              {rounding && rounding.agreedCents !== 0 && (
                <tr className="border-b border-neutral-200">
                  <td className="py-0.5">Rundung</td>
                  <td />
                  <td className="num py-0.5 text-right">{fmtEuro(rounding.agreedCents)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      <table className="ml-auto w-80 text-sm">
        <tbody>
          <tr><td>Honorar netto</td><td className="num text-right">{fmtEuro(d.result.agreedNetCents)}</td></tr>
          <tr><td>zzgl. Umsatzsteuer {n(d.calc.vatRatePct)} %</td><td className="num text-right">{fmtEuro(d.result.vatCents)}</td></tr>
          <tr className="font-semibold"><td className="border-t pt-1">Honorar brutto</td><td className="num border-t pt-1 text-right">{fmtEuro(d.result.grossCents)}</td></tr>
        </tbody>
      </table>
      {retention && <p className="text-sm">{retention}</p>}

      {usedSources.map((src) => (
        <section key={src.id} className="space-y-1 break-inside-avoid">
          <h2 className="font-semibold">Anlage: {src.stageLabel} nach DIN 276</h2>
          <table className="w-full border-collapse text-sm">
            <tbody>
              {src.lines.map((l) => (
                <tr key={l.code} className="border-b border-neutral-200">
                  <td className="num w-16 py-0.5 text-neutral-600">{l.code}</td>
                  <td className="py-0.5">{l.label ?? DIN276_2018.find((x) => x[0] === l.code)?.[1] ?? ''}</td>
                  <td className="num py-0.5 text-right">{fmtEuro(l.amountCents)}</td>
                </tr>
              ))}
              <tr className="font-medium"><td /><td className="py-0.5">Summe netto</td><td className="num py-0.5 text-right">{fmtEuro(src.lines.reduce((x, l) => x + l.amountCents, 0))}</td></tr>
            </tbody>
          </table>
        </section>
      ))}

      {d.calc.note && <p className="whitespace-pre-line">{d.calc.note}</p>}
      {head.closing && <p className="whitespace-pre-line">{fill(head.closing)}</p>}
      <p>{i.name}</p>
      {head.attachments && <p className="text-sm"><span className="font-medium">Anlagen:</span> {head.attachments}</p>}
      <footer className="border-t pt-3 text-[8pt] text-neutral-600">
        {i.bank && <p>{i.bank.name} · IBAN {i.bank.iban}{i.bank.bic && ` · BIC ${i.bank.bic}`}</p>}
        <p>{[i.taxNumber && `St.-Nr. ${i.taxNumber}`, i.vatId && `USt-IdNr. ${i.vatId}`].filter(Boolean).join(' · ')}</p>
      </footer>
    </>
  );
}
