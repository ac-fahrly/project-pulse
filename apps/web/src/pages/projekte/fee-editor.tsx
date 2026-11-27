/**
 * Bausteine des Honorarmoduls (4.2.1, Spec-Update 25.11.2026, Stufe 2a): Zahlenfelder im deutschen Format, Entwürfe der
 * Leistungsbilder und Positionen, lokale Berechnung mit dem Rechenkern aus @pulse/domain (Live-Vorschau), Rubriken-Editor.
 */
import {
  buildFeeInputs,
  computeFees,
  mvbAssistant,
  OBJECT_LISTS,
  RATE_STEPS,
  zoneFromPoints,
  type ComputeResult,
  type FeeCatalog,
  type CostSourceLike,
  type FeeRowLike,
  type ServiceResult,
} from '@pulse/domain';
import { BookOpenIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Select, Table, Tabs, TabsContent, TabsList, TabsTrigger, Td, Textarea, Th, Tr } from '@/components/ui/form';
import { fmtEuro } from '@/lib/format';
import { uuidv7 } from '@/lib/uuid';
import { cn } from '@/lib/utils';
import { TemplatePicker } from './fee-templates';

/* Typen ---------------------------------------------------------------------------------------------------- */

export interface Profile {
  key: string;
  section: string;
  name: string;
  group: string;
  zones: string[];
  unit: 'eur' | 'ha' | 've';
  unitLabel: string;
  /** Tafelbereich; null = Tafel noch nicht gepflegt (weiteres Regelwerk) */
  min: number | null;
  max: number | null;
  riftMax: number | null;
  /** 2.4 Kataloge (Stufe 2b) */
  ruleSet: string | null;
  custom: boolean;
  unchecked: boolean;
  tableSource: 'hoai' | 'office' | 'ruleset';
  teilleistungen: Record<string, [string, string, number][]> | null;
  teilleistungenChanged: boolean;
  costKgs: string[] | null;
  tableSection: string;
  phases: { lp: number; name: string; pct: number }[];
  spans: Record<string, [number, number]>;
  umbauMaxPct: number | null;
  zoneScheme: { merkmale: { nr: number; text: string; max: number }[]; bounds: number[] } | null;
}

export interface CostOptions {
  chargeability?: Record<string, number>;
  technikSelbstGeplant?: boolean;
  mvbCents?: number;
  tragwerkIngenieurbau?: boolean;
  earthworksCents?: number;
  ibwCents?: number;
  laneFactor?: number;
  anlagengruppen?: string[];
  mvbAssistant?: { rows: { label: string; qty: string; unitValueCents: number; valueFactor: string }[]; phaseFactors: Record<string, string> } | null;
}

export interface ServiceDraft {
  id: string;
  kind: 'hoai';
  profileKey: string;
  label: string | null;
  shortCode: string | null;
  printNote: string | null;
  internalNote: string | null;
  printService: boolean;
  basisMode: 'manual' | 'costs';
  basis: string | null;
  costSourceId: string | null;
  costOptions: CostOptions | null;
  zoneMode: 'free' | 'points' | 'object';
  zone: number;
  zonePoints: Record<string, number> | null;
  objectRef: string | null;
  ratePct: string;
  fixedBaseFeeCents: number | null;
  outsideMode: 'free' | 'rift' | 'extrapolate';
  phases: { lp: number; pct: string; teilleistungen: string[] | null; basis: string | null; tlPct?: Record<string, string> | null }[] | null;
  extraPhases: { key: string; name: string; pct: string }[] | null;
  surchargePct: string | null;
  adjustPct: string | null;
  repairLph8Pct: string | null;
  repetition: number;
  successPct: string | null;
  tgaZones: { zone: number; costsCents: number }[] | null;
  textForm: boolean;
}

export type ItemKind = 'special' | 'surcharge' | 'deduction' | 'additional' | 'flat' | 'time' | 'special_total';
export interface ItemDraft {
  id: string;
  serviceId: string | null;
  kind: ItemKind;
  label: string;
  detailText: string | null;
  calc: 'pct' | 'qty' | 'flat';
  pct: string | null;
  pctBasis: 'base_fee' | 'lph_sum' | 'service_total' | 'net_total' | null;
  qty: string | null;
  unit: string | null;
  unitPriceCents: number | null;
  amountCents: number | null;
  optional: boolean;
  printMode: 'print' | 'no_detail' | 'name_only' | 'hidden';
}

/** Zeile aus der API (fee_position) */
export type FeeRow = Record<string, unknown> & { id: string; kind: string };

export function serviceFromRow(r: FeeRow): ServiceDraft {
  return {
    id: r.id,
    kind: 'hoai',
    profileKey: r.profileKey as string,
    label: (r.label as string | null) ?? null,
    shortCode: (r.shortCode as string | null) ?? null,
    printNote: (r.printNote as string | null) ?? null,
    internalNote: (r.internalNote as string | null) ?? null,
    printService: (r.printService as boolean | undefined) ?? true,
    basisMode: (r.basisMode as 'manual' | 'costs') ?? 'manual',
    basis: (r.basis as string | null) ?? null,
    costSourceId: (r.costSourceId as string | null) ?? null,
    costOptions: (r.costOptions as CostOptions | null) ?? null,
    zoneMode: (r.zoneMode as ServiceDraft['zoneMode']) ?? 'free',
    zone: (r.zone as number) ?? 1,
    zonePoints: (r.zonePoints as Record<string, number> | null) ?? null,
    objectRef: (r.objectRef as string | null) ?? null,
    ratePct: (r.ratePct as string) ?? '0',
    fixedBaseFeeCents: (r.fixedBaseFeeCents as number | null) ?? null,
    outsideMode: (r.outsideMode as ServiceDraft['outsideMode']) ?? 'rift',
    phases: ((r.phases as ServiceDraft['phases']) ?? null)?.map((p) => ({ lp: p.lp, pct: String(p.pct), teilleistungen: p.teilleistungen ?? null, basis: p.basis ?? null, tlPct: p.tlPct ?? null })) ?? null,
    extraPhases: (r.extraPhases as ServiceDraft['extraPhases']) ?? null,
    surchargePct: (r.surchargePct as string | null) ?? null,
    adjustPct: (r.adjustPct as string | null) ?? null,
    repairLph8Pct: (r.repairLph8Pct as string | null) ?? null,
    repetition: (r.repetition as number | null) ?? 0,
    successPct: (r.successPct as string | null) ?? null,
    tgaZones: (r.tgaZones as ServiceDraft['tgaZones']) ?? null,
    textForm: (r.textForm as boolean | null) ?? false,
  };
}

export function itemFromRow(r: FeeRow): ItemDraft {
  return {
    id: r.id,
    serviceId: (r.serviceId as string | null) ?? null,
    kind: r.kind as ItemKind,
    label: (r.label as string) ?? '',
    detailText: (r.detailText as string | null) ?? null,
    calc: (r.calc as ItemDraft['calc']) ?? 'flat',
    pct: (r.pct as string | null) ?? null,
    pctBasis: (r.pctBasis as ItemDraft['pctBasis']) ?? null,
    qty: (r.qty as string | null) ?? null,
    unit: (r.unit as string | null) ?? null,
    unitPriceCents: (r.unitPriceCents as number | null) ?? null,
    amountCents: (r.amountCents as number | null) ?? null,
    optional: (r.optional as boolean | null) ?? false,
    printMode: (r.printMode as ItemDraft['printMode']) ?? 'print',
  };
}

export function newService(p: Profile): ServiceDraft {
  return {
    id: uuidv7(),
    kind: 'hoai',
    profileKey: p.key,
    label: null,
    shortCode: null,
    printNote: null,
    internalNote: null,
    printService: true,
    basisMode: p.unit === 'eur' ? 'costs' : 'manual',
    basis: null,
    costSourceId: null,
    costOptions: null,
    zoneMode: 'free',
    zone: Math.min(3, p.zones.length),
    zonePoints: null,
    objectRef: null,
    ratePct: '0',
    fixedBaseFeeCents: null,
    outsideMode: 'rift',
    phases: null,
    extraPhases: null,
    surchargePct: null,
    adjustPct: null,
    repairLph8Pct: null,
    repetition: 0,
    successPct: null,
    tgaZones: null,
    textForm: false,
  };
}

export const ITEM_DEFAULTS: Record<ItemKind, Partial<ItemDraft>> = {
  special: { label: 'Besondere Leistung', calc: 'flat', amountCents: 0 },
  surcharge: { label: 'Zuschlag', calc: 'pct', pct: '5', pctBasis: 'lph_sum' },
  deduction: { label: 'Abschlag', calc: 'pct', pct: '5', pctBasis: 'lph_sum' },
  additional: { label: 'Nebenkosten', calc: 'pct', pct: '5', pctBasis: 'service_total' },
  flat: { label: 'Pauschalhonorar', calc: 'flat', amountCents: 0 },
  time: { label: 'Zeithonorar', calc: 'qty', qty: '0', unit: 'h', unitPriceCents: 9_500 },
  special_total: { label: 'Nachlass', calc: 'pct', pct: '-3', pctBasis: 'net_total' },
};

export function newItem(kind: ItemKind, serviceId: string | null): ItemDraft {
  return { id: uuidv7(), serviceId, kind, label: '', detailText: null, calc: 'flat', pct: null, pctBasis: null, qty: null, unit: null, unitPriceCents: null, amountCents: null, optional: false, printMode: 'print', ...ITEM_DEFAULTS[kind] } as ItemDraft;
}

/** Live-Vorschau: derselbe Rechenkern wie auf dem Server */
export function computeLocal(
  services: ServiceDraft[],
  items: ItemDraft[],
  sources: CostSourceLike[],
  vatRatePct: string,
  rounding: { stepCents: number | null; targetNetCents: number | null },
  mode: 'offer' | 'invoice' = 'offer',
  delivered: Record<string, number> = {},
  catalog: FeeCatalog | null = null,
): ComputeResult | Error {
  try {
    const rows = [...services, ...items] as unknown as FeeRowLike[];
    return computeFees({ ...buildFeeInputs(rows, sources), vatRatePct, rounding, mode, delivered, catalog });
  } catch (e) {
    return e as Error;
  }
}

/* Zahlenfelder im deutschen Format ------------------------------------------------------------------------ */

const toDe = (v: string | null | undefined, digits = 4, minDigits = 0) => (v === null || v === undefined || v === '' ? '' : Number(v).toLocaleString('de-DE', { minimumFractionDigits: minDigits, maximumFractionDigits: digits }));
/** „1.234,5“ → „1234.5“; leer → null */
export const fromDe = (t: string): string | null => {
  const s = t.trim();
  if (!s) return null;
  const n = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  return /^-?\d+(\.\d+)?$/.test(n) ? n : null;
};

export function NumInput({ value, onChange, className, disabled, digits, minDigits, ...rest }: { value: string | null; onChange: (v: string | null) => void; className?: string; disabled?: boolean; digits?: number; minDigits?: number } & Omit<React.ComponentProps<'input'>, 'value' | 'onChange'>) {
  const [text, setText] = useState(toDe(value, digits, minDigits));
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (!focus) setText(toDe(value, digits, minDigits));
  }, [value, focus, digits, minDigits]);
  return (
    <Input
      {...rest}
      className={cn('num text-right', className)}
      inputMode="decimal"
      disabled={disabled}
      value={text}
      onFocus={() => setFocus(true)}
      onBlur={() => {
        setFocus(false);
        setText(toDe(fromDe(text), digits, minDigits));
      }}
      onChange={(e) => {
        setText(e.target.value);
        const v = fromDe(e.target.value);
        if (v !== null || e.target.value.trim() === '') onChange(v);
      }}
    />
  );
}

export function MoneyInput({ cents, onChange, ...rest }: { cents: number | null; onChange: (c: number | null) => void } & Omit<React.ComponentProps<'input'>, 'value' | 'onChange'>) {
  return <NumInput {...rest} digits={2} minDigits={2} value={cents === null ? null : String(cents / 100)} onChange={(v) => onChange(v === null ? null : Math.round(Number(v) * 100))} />;
}

/* Rubriken-Editor eines Leistungsbilds ------------------------------------------------------------------- */

const KG_GROUPS = ['300', '400', '500', '600'];
const ANLAGENGRUPPEN = [
  ['410', 'Abwasser-, Wasser-, Gasanlagen'],
  ['420', 'Wärmeversorgungsanlagen'],
  ['430', 'Raumlufttechnische Anlagen'],
  ['440', 'Elektrische Anlagen'],
  ['450', 'Kommunikations-, sicherheits- und informationstechnische Anlagen'],
  ['460', 'Förderanlagen'],
  ['470', 'Nutzungsspezifische und verfahrenstechnische Anlagen'],
  ['480', 'Gebäude- und Anlagenautomation'],
] as const;

export interface SourceView {
  id: string;
  stage: CostSourceLike['stage'];
  stageLabel: string;
  date: string;
  lines: { code: string; label: string | null; amountCents: number; mvbCents: number }[];
}

export function ServiceEditor({
  s,
  profile,
  result,
  items,
  sources,
  edit,
  set,
  setItems,
  delivered,
}: {
  s: ServiceDraft;
  profile: Profile;
  result: ServiceResult | null;
  items: ItemDraft[];
  sources: SourceView[];
  edit: boolean;
  set: (patch: Partial<ServiceDraft>) => void;
  setItems: (items: ItemDraft[]) => void;
  delivered: ServiceResult | null;
}) {
  const opts = s.costOptions ?? {};
  const setOpts = (patch: Partial<CostOptions>) => set({ costOptions: { ...opts, ...patch } });
  const tl = profile.teilleistungen;
  const agreed = s.phases ?? profile.phases.map((p) => ({ lp: p.lp, pct: String(p.pct), teilleistungen: null, basis: null }));
  const setPhase = (lp: number, patch: Partial<(typeof agreed)[number]> | null) => {
    const base = profile.phases.map((p) => agreed.find((a) => a.lp === p.lp) ?? null);
    const next = base.map((a, i) => (profile.phases[i]!.lp === lp ? (patch === null ? null : { ...(a ?? { lp, pct: String(profile.phases[i]!.pct), teilleistungen: null, basis: null }), ...patch }) : a));
    set({ phases: next.filter((x): x is NonNullable<typeof x> => !!x) });
  };
  const [openLp, setOpenLp] = useState<number | null>(null);
  const [objQuery, setObjQuery] = useState('');
  const objects = useMemo(() => OBJECT_LISTS.filter((o) => o[0] === s.profileKey), [s.profileKey]);
  const shownObjects = objects.filter((o) => !objQuery || `${o[2]} ${o[3]}`.toLowerCase().includes(objQuery.toLowerCase())).slice(0, 60);
  const src = sources.find((x) => x.id === s.costSourceId) ?? null;
  const kgOptions = useMemo(() => {
    const codes = new Set<string>(KG_GROUPS);
    for (const x of sources) for (const l of x.lines) codes.add(l.code.slice(0, 3));
    return [...codes].sort();
  }, [sources]);
  const points = s.zonePoints ?? {};
  const pointsZone = profile.zoneScheme ? zoneFromPoints(profile.zoneScheme, points) : null;
  const assistant = opts.mvbAssistant ?? null;
  const ownItems = items.filter((i) => i.serviceId === s.id);
  const others = items.filter((i) => i.serviceId !== s.id);
  const setOwn = (list: ItemDraft[]) => setItems([...others, ...list]);
  const ratePreset = RATE_STEPS.find((r) => Number(s.ratePct) === r.pct);

  return (
    <Tabs defaultValue="basis" className="space-y-3">
      <TabsList>
        <TabsTrigger value="basis">Bezugswert{s.basisMode === 'costs' || (s.basis && Number(s.basis) > 0) ? ' ✓' : ''}</TabsTrigger>
        <TabsTrigger value="zone">Zone und Satz</TabsTrigger>
        <TabsTrigger value="phases">Leistungsphasen</TabsTrigger>
        <TabsTrigger value="surcharges">Zuschläge{s.surchargePct || s.adjustPct || s.repairLph8Pct || s.repetition || s.successPct ? ' ✓' : ''}</TabsTrigger>
        <TabsTrigger value="items">Positionen{ownItems.length ? ` (${ownItems.length})` : ''}</TabsTrigger>
        <TabsTrigger value="texts">Kürzel und Texte</TabsTrigger>
      </TabsList>

      {/* 1 Bezugswert -------------------------------------------------------------------------------- */}
      <TabsContent value="basis" className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          {profile.unit === 'eur' && (
            <Field label="Anrechenbare Kosten">
              {(id) => (
                <Select id={id} disabled={!edit} value={s.basisMode} onChange={(e) => set({ basisMode: e.target.value as ServiceDraft['basisMode'] })}>
                  <option value="costs">aus der Kostenermittlung (4.2.2)</option>
                  <option value="manual">vereinbart / von Hand</option>
                </Select>
              )}
            </Field>
          )}
          {s.basisMode === 'costs' && profile.unit === 'eur' ? (
            <Field label="Kostenquelle" hint={!sources.length ? 'Noch keine Kostenermittlung – unten anlegen.' : undefined}>
              {(id) => (
                <Select id={id} disabled={!edit} value={s.costSourceId ?? ''} onChange={(e) => set({ costSourceId: e.target.value || null })}>
                  <option value="">maßgebliche (Kostenberechnung vor -schätzung, § 6)</option>
                  {sources.map((x) => <option key={x.id} value={x.id}>{x.stageLabel}</option>)}
                </Select>
              )}
            </Field>
          ) : (
            <Field label={profile.unitLabel} hint={profile.min === null ? 'Tafel im Katalog noch nicht gepflegt' : `Tafel ${toDe(String(profile.min))} – ${toDe(String(profile.max))}${profile.riftMax ? `, RifT bis ${toDe(String(profile.riftMax))}` : ''}`}>
              {(id) => <NumInput id={id} className="w-44" disabled={!edit} value={s.basis} onChange={(v) => set({ basis: v })} />}
            </Field>
          )}
          <Field label="außerhalb der Tafel">
            {(id) => (
              <Select id={id} disabled={!edit} value={s.outsideMode} onChange={(e) => set({ outsideMode: e.target.value as ServiceDraft['outsideMode'] })}>
                <option value="rift">erweiterte Tafel (RifT), sonst frei</option>
                <option value="extrapolate">Fortschreibung als Vorschlag (nicht HOAI)</option>
                <option value="free">frei vereinbaren</option>
              </Select>
            )}
          </Field>
          <Field label="Grundhonorar frei festlegen (€)" hint="leer = aus der Tafel">
            {(id) => <MoneyInput id={id} className="w-40" disabled={!edit} cents={s.fixedBaseFeeCents} onChange={(c) => set({ fixedBaseFeeCents: c })} />}
          </Field>
        </div>
        {s.basisMode === 'costs' && profile.unit === 'eur' && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-2">
              <h5 className="text-xs font-medium text-muted-foreground">Anrechenbarkeit je Kostengruppe (%){src ? ` – ${src.stageLabel}` : ''}</h5>
              <div className="grid grid-cols-4 gap-2">
                {kgOptions.map((kg) => (
                  <label key={kg} className="flex items-center gap-1.5 text-xs">
                    <span className="num w-8 text-muted-foreground">{kg}</span>
                    <NumInput aria-label={`Anrechenbarkeit KG ${kg}`} className="h-7" disabled={!edit} value={opts.chargeability?.[kg] !== undefined ? String(opts.chargeability[kg]) : null} placeholder="100" onChange={(v) => {
                        const next = { ...(opts.chargeability ?? {}) };
                        if (v === null) delete next[kg];
                        else next[kg] = Math.min(100, Math.max(0, Number(v)));
                        setOpts({ chargeability: next });
                      }} />
                  </label>
                ))}
              </div>
              {['gebaeude', 'innenraeume', 'waermeschutz', 'ingenieurbau', 'verkehr'].includes(s.profileKey) && (
                <Checkbox label="Technische Anlagen vom Auftragnehmer selbst geplant/überwacht (dann voll anrechenbar)" disabled={!edit} checked={!!opts.technikSelbstGeplant} onChange={(e) => setOpts({ technikSelbstGeplant: e.target.checked })} />
              )}
              {s.profileKey === 'tragwerk' && <Checkbox label="Ingenieurbauwerk bzw. hoher Tragwerksanteil (90 % KG 300 + 15 % KG 400, § 50 Abs. 2)" disabled={!edit} checked={!!opts.tragwerkIngenieurbau} onChange={(e) => setOpts({ tragwerkIngenieurbau: e.target.checked })} />}
              {s.profileKey === 'verkehr' && (
                <div className="flex flex-wrap gap-2">
                  <Field label="Erdarbeiten €">{(id) => <MoneyInput id={id} className="w-32" disabled={!edit} cents={opts.earthworksCents ?? null} onChange={(c) => setOpts({ earthworksCents: c ?? 0 })} />}</Field>
                  <Field label="Ingenieurbauwerke € (nicht § 43)">{(id) => <MoneyInput id={id} className="w-32" disabled={!edit} cents={opts.ibwCents ?? null} onChange={(c) => setOpts({ ibwCents: c ?? 0 })} />}</Field>
                  <Field label="Streifen/Gleise">
                    {(id) => (
                      <Select id={id} disabled={!edit} value={String(opts.laneFactor ?? 1)} onChange={(e) => setOpts({ laneFactor: Number(e.target.value) })}>
                        <option value="1">1–2 Streifen (100 %)</option>
                        <option value="0.85">3 Streifen (85 %)</option>
                        <option value="0.7">4 Streifen (70 %)</option>
                        <option value="0.6">mehr als 4 (60 %)</option>
                        <option value="0.9">2 Gleise, gemeinsames Planum (90 %)</option>
                      </Select>
                    )}
                  </Field>
                </div>
              )}
              {s.profileKey === 'tga' && (
                <div className="space-y-1">
                  <p className="text-xs text-muted-foreground">Anlagengruppen dieses Leistungsbilds (§ 54; leer = KG 400 gesamt)</p>
                  <div className="grid grid-cols-2 gap-1">
                    {ANLAGENGRUPPEN.map(([code, name]) => (
                      <Checkbox
                        key={code}
                        className="text-xs"
                        label={`${code} ${name}`}
                        disabled={!edit}
                        checked={(opts.anlagengruppen ?? []).includes(code)}
                        onChange={(e) => setOpts({ anlagengruppen: e.target.checked ? [...(opts.anlagengruppen ?? []), code] : (opts.anlagengruppen ?? []).filter((x) => x !== code) })}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="space-y-2">
              <h5 className="text-xs font-medium text-muted-foreground">Mitzuverarbeitende Bausubstanz (§ 4 Abs. 3)</h5>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Betrag € (in Textform vereinbart)">{(id) => <MoneyInput id={id} className="w-36" disabled={!edit || !!assistant} cents={opts.mvbCents ?? null} onChange={(c) => setOpts({ mvbCents: c ?? 0 })} />}</Field>
                <Checkbox label="Assistent (Wertfaktorenmodell)" disabled={!edit} checked={!!assistant} onChange={(e) => setOpts({ mvbAssistant: e.target.checked ? { rows: [{ label: 'Rohbau Bestand', qty: '0', unitValueCents: 0, valueFactor: '1' }], phaseFactors: {} } : null })} />
              </div>
              {assistant && <MvbAssistant a={assistant} profile={profile} agreed={agreed} edit={edit} onChange={(a, mvbCents) => setOpts({ mvbAssistant: a, mvbCents })} />}
            </div>
          </div>
        )}
        {result && (
          <ul className="space-y-0.5 rounded-md bg-muted/40 p-2 text-xs">
            {result.basis.steps.map((st) => <li key={st}>{st}</li>)}
            <li className="font-medium">
              Bezugswert {toDe(String(result.basis.value), 2)} {profile.unit === 'eur' ? '€' : profile.unit === 'ha' ? 'ha' : 'VE'} ({result.basis.rule})
            </li>
          </ul>
        )}
      </TabsContent>

      {/* 2 Zone und Satz ----------------------------------------------------------------------------- */}
      <TabsContent value="zone" className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Honorarzone ermitteln">
            {(id) => (
              <Select id={id} disabled={!edit} value={s.zoneMode} onChange={(e) => set({ zoneMode: e.target.value as ServiceDraft['zoneMode'] })}>
                <option value="free">frei</option>
                {profile.zoneScheme && <option value="points">nach Punkten</option>}
                {objects.length > 0 && <option value="object">nach Objektliste</option>}
              </Select>
            )}
          </Field>
          {s.zoneMode !== 'points' && (
            <Field label="Zone">
              {(id) => (
                <Select id={id} disabled={!edit || s.zoneMode === 'object'} value={s.zone} onChange={(e) => set({ zone: Number(e.target.value) })}>
                  {profile.zones.map((z, i) => <option key={z} value={i + 1}>{z}</option>)}
                </Select>
              )}
            </Field>
          )}
          {pointsZone && s.zoneMode === 'points' && <Badge>Zone {profile.zones[pointsZone.zone - 1]} ({pointsZone.total} Punkte)</Badge>}
        </div>
        {s.zoneMode === 'points' && profile.zoneScheme && (
          <Table>
            <thead><tr><Th>Bewertungsmerkmal</Th><Th num>max.</Th><Th num className="w-28">Punkte</Th></tr></thead>
            <tbody>
              {profile.zoneScheme.merkmale.map((m) => (
                <Tr key={m.nr}>
                  <Td className="text-sm">{m.text}</Td>
                  <Td num>{m.max}</Td>
                  <Td>
                    <Input type="number" min={0} max={m.max} className="num h-8 text-right" disabled={!edit} aria-label={m.text} value={points[String(m.nr)] ?? ''} onChange={(e) => set({ zonePoints: { ...points, [m.nr]: Math.min(m.max, Math.max(0, Number(e.target.value) || 0)) } })} />
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
        {s.zoneMode === 'object' && (
          <div className="space-y-2">
            <Input placeholder="Objekt suchen (z. B. Kindergarten, Brücke)" value={objQuery} onChange={(e) => setObjQuery(e.target.value)} aria-label="Objekt suchen" />
            {s.objectRef && <p className="text-xs">Gewählt: {s.objectRef.split('|').slice(1).join(' · ')} → Zone {profile.zones[s.zone - 1]}</p>}
            <ul className="max-h-56 divide-y overflow-y-auto rounded-md border text-sm">
              {shownObjects.map((o) => (
                <li key={`${o[1]}|${o[2]}|${o[3]}`} className="flex items-center gap-2 px-2 py-1">
                  <span className="min-w-0 flex-1"><span className="text-xs text-muted-foreground">{o[2]} · </span>{o[3]}</span>
                  {o[4].map((z) => (
                    <Button key={z} size="sm" variant={s.objectRef === `${o[1]}|${o[2]}|${o[3]}` && s.zone === z ? 'default' : 'outline'} className="h-6 px-2" disabled={!edit} onClick={() => set({ objectRef: `${o[1]}|${o[2]}|${o[3]}`, zone: z })}>
                      {profile.zones[z - 1]}
                    </Button>
                  ))}
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Objektlisten HOAI 2021 Anlagen 10.2–15.2 (Bezeichnungen verdichtet; maßgeblich ist der Wortlaut der Anlage).</p>
          </div>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div className="inline-flex flex-wrap rounded-md border p-0.5" role="group" aria-label="Honorarsatz">
            {RATE_STEPS.map((r) => (
              <Button key={r.pct} size="sm" variant={ratePreset?.pct === r.pct ? 'secondary' : 'ghost'} className="h-7" disabled={!edit} onClick={() => set({ ratePct: String(r.pct) })}>
                {r.label}
              </Button>
            ))}
          </div>
          <Field label="Satz in der Spanne %">{(id) => <NumInput id={id} className="w-24" disabled={!edit} value={s.ratePct} onChange={(v) => set({ ratePct: v ?? '0' })} />}</Field>
          <Checkbox label="in Textform vereinbart (§ 7)" disabled={!edit} checked={s.textForm} onChange={(e) => set({ textForm: e.target.checked })} />
        </div>
        {result && (
          <p className="text-sm">
            Tafel {profile.tableSection}, Zone {profile.zones[result.zone - 1]}: von {fmtEuro(result.table.vonCents)} bis {fmtEuro(result.table.bisCents)} →{' '}
            <span className="num font-semibold">Grundhonorar {fmtEuro(result.baseFeeCents)}</span>
            {result.table.source !== 'hoai' && <Badge variant="outline" className="ml-2">{{ rift: 'RifT', extrapolated: 'Fortschreibung', fixed: 'frei festgelegt', none: 'außerhalb', hoai: '' }[result.table.source]}</Badge>}
          </p>
        )}
      </TabsContent>

      {/* 3 Leistungsphasen --------------------------------------------------------------------------- */}
      <TabsContent value="phases" className="space-y-2">
        <Table>
          <thead>
            <tr><Th className="w-10" /><Th>Leistungsphase</Th><Th num>HOAI</Th><Th num className="w-28">vereinbart %</Th><Th num className="w-36 hidden xl:table-cell">eigene Kostenbasis</Th><Th num>Angebot</Th><Th num>erbracht</Th></tr>
          </thead>
          <tbody>
            {profile.phases.map((ph) => {
              const a = agreed.find((x) => x.lp === ph.lp) ?? null;
              const r = result?.phases.find((x) => x.lp === ph.lp);
              const d = delivered?.phases.find((x) => x.lp === ph.lp);
              const span = profile.spans[String(ph.lp)];
              const rows = tl?.[String(ph.lp)] ?? null;
              return (
                <PhaseRows
                  key={ph.lp}
                  ph={ph}
                  a={a}
                  r={r ?? null}
                  d={d ?? null}
                  span={span ?? null}
                  rows={rows}
                  open={openLp === ph.lp}
                  toggleOpen={() => setOpenLp(openLp === ph.lp ? null : ph.lp)}
                  edit={edit}
                  tlSource={profile.teilleistungenChanged ? 'Bewertung des Büros' : profile.custom ? 'Bewertung des Regelwerks' : 'Teilleistungsbewertung nach Siemon'}
                  setPhase={setPhase}
                />
              );
            })}
          </tbody>
        </Table>
        <div className="space-y-1">
          <h5 className="text-xs font-medium text-muted-foreground">Zusatzphasen (z. B. „Winterbau“)</h5>
          {(s.extraPhases ?? []).map((x, i) => (
            <div key={x.key} className="flex items-center gap-2">
              <Input aria-label="Zusatzphase" className="h-8" disabled={!edit} value={x.name} onChange={(e) => set({ extraPhases: (s.extraPhases ?? []).map((y, j) => (j === i ? { ...y, name: e.target.value } : y)) })} />
              <NumInput aria-label="Anteil %" className="h-8 w-24" disabled={!edit} value={x.pct} onChange={(v) => set({ extraPhases: (s.extraPhases ?? []).map((y, j) => (j === i ? { ...y, pct: v ?? '0' } : y)) })} />
              <span className="text-xs">%</span>
              {edit && <Button size="icon-sm" variant="ghost" aria-label="Zusatzphase entfernen" onClick={() => set({ extraPhases: (s.extraPhases ?? []).filter((_, j) => j !== i) })}><Trash2Icon /></Button>}
            </div>
          ))}
          {edit && <Button size="sm" variant="ghost" onClick={() => set({ extraPhases: [...(s.extraPhases ?? []), { key: uuidv7().slice(-8), name: 'Zusatzphase', pct: '1' }] })}><PlusIcon /> Zusatzphase</Button>}
        </div>
      </TabsContent>

      {/* 4 Zuschläge --------------------------------------------------------------------------------- */}
      <TabsContent value="surcharges" className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Umbauzuschlag %" hint={profile.umbauMaxPct ? `Orientierungswert bis ${profile.umbauMaxPct} %; ohne Textform 20 %` : undefined}>
            {(id) => <NumInput id={id} className="w-28" disabled={!edit} value={s.surchargePct} onChange={(v) => set({ surchargePct: v })} />}
          </Field>
          <Field label="Instandsetzung LPH 8 + %" hint="§ 12 Abs. 2: bis 50 % der LPH-8-Bewertung">{(id) => <NumInput id={id} className="w-28" disabled={!edit} value={s.repairLph8Pct} onChange={(v) => set({ repairLph8Pct: v })} />}</Field>
          <Field label="Wiederholung Nr." hint="§ 11: 1.–4. 50 %, 5.–7. 40 %, ab 8. 10 % (LPH 1–6)">
            {(id) => <Input id={id} type="number" min={0} max={99} className="num w-24 text-right" disabled={!edit} value={s.repetition} onChange={(e) => set({ repetition: Math.max(0, Number(e.target.value) || 0) })} />}
          </Field>
          <Field label="Zu-/Abschlag %" hint="frei auf das Grundleistungshonorar">{(id) => <NumInput id={id} className="w-28" disabled={!edit} value={s.adjustPct} onChange={(v) => set({ adjustPct: v })} />}</Field>
          <Field label="Erfolg (+) / Malus (−) %" hint="bis +20 % / −5 % (§ 7 Abs. 6)">{(id) => <NumInput id={id} className="w-28" disabled={!edit} value={s.successPct} onChange={(v) => set({ successPct: v })} />}</Field>
        </div>
        {s.profileKey === 'tga' && (
          <div className="space-y-1">
            <h5 className="text-xs font-medium text-muted-foreground">§ 56 Abs. 4: Anlagengruppe in mehreren Zonen (Kosten je Zone)</h5>
            {(s.tgaZones ?? []).map((z, i) => (
              <div key={i} className="flex items-center gap-2">
                <Select aria-label="Zone" className="h-8 w-24" disabled={!edit} value={z.zone} onChange={(e) => set({ tgaZones: (s.tgaZones ?? []).map((y, j) => (j === i ? { ...y, zone: Number(e.target.value) } : y)) })}>
                  {profile.zones.map((zz, k) => <option key={zz} value={k + 1}>Zone {zz}</option>)}
                </Select>
                <MoneyInput aria-label="Kosten" className="h-8 w-36" disabled={!edit} cents={z.costsCents} onChange={(c) => set({ tgaZones: (s.tgaZones ?? []).map((y, j) => (j === i ? { ...y, costsCents: c ?? 0 } : y)) })} />
                {edit && <Button size="icon-sm" variant="ghost" aria-label="Zone entfernen" onClick={() => set({ tgaZones: (s.tgaZones ?? []).filter((_, j) => j !== i) })}><Trash2Icon /></Button>}
              </div>
            ))}
            {edit && <Button size="sm" variant="ghost" onClick={() => set({ tgaZones: [...(s.tgaZones ?? []), { zone: 2, costsCents: 0 }] })}><PlusIcon /> Zone</Button>}
          </div>
        )}
        {result && (
          <ul className="text-sm">
            {result.lines.filter((l) => l.kind === 'surcharge').map((l) => (
              <li key={l.key} className="flex justify-between"><span>{l.label}</span><span className="num">{fmtEuro(l.agreedCents)}</span></li>
            ))}
          </ul>
        )}
      </TabsContent>

      {/* 5 Positionen -------------------------------------------------------------------------------- */}
      <TabsContent value="items" className="space-y-2">
        <ItemList items={ownItems} edit={edit} onChange={setOwn} serviceId={s.id} lines={result?.lines ?? []} scope="service" profileKey={s.profileKey} profileName={profile.name} lps={agreed.map((a) => a.lp)} />
      </TabsContent>

      {/* 6 Kürzel und Texte -------------------------------------------------------------------------- */}
      <TabsContent value="texts" className="grid gap-3 sm:grid-cols-2">
        <Field label="Zusatzbezeichnung (gedruckt, z. B. „Haus A“)">{(id) => <Input id={id} disabled={!edit} value={s.label ?? ''} onChange={(e) => set({ label: e.target.value || null })} />}</Field>
        <Field label="Kürzel für die Zeiterfassung">{(id) => <Input id={id} maxLength={20} disabled={!edit} value={s.shortCode ?? ''} onChange={(e) => set({ shortCode: e.target.value || null })} />}</Field>
        <Field label="Berechnungshinweis (gedruckt, max. 1.000 Zeichen)" className="sm:col-span-2">{(id) => <Textarea id={id} maxLength={1000} disabled={!edit} value={s.printNote ?? ''} onChange={(e) => set({ printNote: e.target.value || null })} />}</Field>
        <Field label="Interne Bemerkung" className="sm:col-span-2">{(id) => <Textarea id={id} disabled={!edit} value={s.internalNote ?? ''} onChange={(e) => set({ internalNote: e.target.value || null })} />}</Field>
        <Checkbox label="in Angebot und Rechnung drucken" disabled={!edit} checked={s.printService} onChange={(e) => set({ printService: e.target.checked })} />
      </TabsContent>
    </Tabs>
  );
}

function PhaseRows({
  ph,
  a,
  r,
  d,
  span,
  rows,
  open,
  toggleOpen,
  edit,
  tlSource,
  setPhase,
}: {
  ph: { lp: number; name: string; pct: number };
  a: { lp: number; pct: string; teilleistungen: string[] | null; basis: string | null; tlPct?: Record<string, string> | null } | null;
  r: ServiceResult['phases'][number] | null;
  d: ServiceResult['phases'][number] | null;
  span: [number, number] | null;
  rows: readonly (readonly [string, string, number])[] | null;
  open: boolean;
  toggleOpen: () => void;
  edit: boolean;
  tlSource: string;
  setPhase: (lp: number, patch: Partial<{ pct: string; teilleistungen: string[] | null; basis: string | null; tlPct: Record<string, string> | null }> | null) => void;
}) {
  const chosen = a?.teilleistungen ?? null;
  const own = a?.tlPct ?? null;
  const pctOf = (k: string, base: number) => (own?.[k] !== undefined ? Number(own[k]) : base);
  return (
    <>
      <Tr className={cn(!a && 'opacity-60')}>
        <Td>
          <input type="checkbox" className="size-4 accent-[var(--primary)]" aria-label={`LP ${ph.lp} beauftragt`} disabled={!edit} checked={!!a} onChange={(e) => setPhase(ph.lp, e.target.checked ? {} : null)} />
        </Td>
        <Td>
          <span className="num mr-1.5 whitespace-nowrap text-muted-foreground">LP {ph.lp}</span>
          {ph.name}
          {rows && (
            <button type="button" className="ml-2 text-xs text-primary hover:underline" aria-expanded={open} onClick={toggleOpen}>
              Teilleistungen {chosen ? `(${chosen.length}/${rows.length})` : ''} {open ? '▴' : '▾'}
            </button>
          )}
        </Td>
        <Td num className="text-muted-foreground">{ph.pct.toLocaleString('de-DE')} %{span && <span className="block text-[10px]">Spanne {span[0]}–{span[1]}</span>}</Td>
        <Td num>{a && <NumInput aria-label={`Anteil LP ${ph.lp}`} className="h-8" disabled={!edit || !!chosen} value={chosen && r ? String(r.agreedPct) : a.pct} onChange={(v) => setPhase(ph.lp, { pct: v ?? '0' })} />}</Td>
        <Td num className="hidden xl:table-cell">{a && <NumInput aria-label={`Kostenbasis LP ${ph.lp}`} className="h-8" placeholder="—" disabled={!edit} value={a.basis} onChange={(v) => setPhase(ph.lp, { basis: v })} />}</Td>
        <Td num>{r ? fmtEuro(r.agreedCents) : '—'}</Td>
        <Td num className="text-muted-foreground">{d && d.deliveredCents ? fmtEuro(d.deliveredCents) : '—'}</Td>
      </Tr>
      {open && rows && a && (
        <Tr className="bg-muted/30">
          <Td />
          <Td colSpan={6}>
            <div className="space-y-1 py-1">
              <p className="text-xs text-muted-foreground">
                § 8 Abs. 2 – beauftragte Grundleistungen ({tlSource}, % des Gesamthonorars; je Ansatz überschreibbar):
              </p>
              {rows.map(([k, text, pct]) => (
                <div key={k} className="flex items-start gap-2 text-xs">
                  <label className="flex flex-1 items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-3.5 accent-[var(--primary)]"
                      disabled={!edit}
                      checked={!chosen || chosen.includes(k)}
                      onChange={(e) => {
                        const cur = chosen ?? rows.map((x) => x[0]);
                        const next = e.target.checked ? [...cur, k] : cur.filter((x) => x !== k);
                        setPhase(ph.lp, { teilleistungen: next.length === rows.length ? null : next, pct: String(rows.filter((x) => next.includes(x[0])).reduce((s, x) => s + pctOf(x[0], x[2]), 0)) });
                      }}
                    />
                    <span className="num w-5 text-muted-foreground">{k})</span>
                    <span className="flex-1">{text}</span>
                  </label>
                  <NumInput
                    aria-label={`Anteil Teilleistung ${k}`}
                    className={cn('h-6 w-16 text-xs', own?.[k] !== undefined && 'border-primary')}
                    disabled={!edit}
                    title={own?.[k] !== undefined ? `abweichend; Katalog ${pct.toLocaleString('de-DE')} %` : undefined}
                    value={String(pctOf(k, pct))}
                    onChange={(v) => {
                      const next = { ...(own ?? {}) };
                      if (v === null || Number(v) === pct) delete next[k];
                      else next[k] = v;
                      setPhase(ph.lp, { tlPct: Object.keys(next).length ? next : null });
                    }}
                  />
                  <span className="w-3">%</span>
                </div>
              ))}
            </div>
          </Td>
        </Tr>
      )}
    </>
  );
}

function MvbAssistant({ a, profile, agreed, edit, onChange }: { a: NonNullable<CostOptions['mvbAssistant']>; profile: Profile; agreed: { lp: number; pct: string }[]; edit: boolean; onChange: (a: NonNullable<CostOptions['mvbAssistant']>, mvbCents: number) => void }) {
  const calc = (x: typeof a) =>
    mvbAssistant(
      x.rows.map((r) => ({ qty: r.qty || '0', unitValueCents: r.unitValueCents, valueFactor: r.valueFactor || '0' })),
      agreed.map((p) => ({ pct: p.pct, factor: x.phaseFactors[String(p.lp)] ?? '1' })),
    );
  const res = calc(a);
  const update = (x: typeof a) => onChange(x, calc(x).mvbCents);
  return (
    <div className="space-y-2 rounded-md border p-2">
      <Table>
        <thead><tr><Th>Bauteil</Th><Th num>Menge</Th><Th num>Einheitswert €</Th><Th num>Wertfaktor</Th><Th /></tr></thead>
        <tbody>
          {a.rows.map((r, i) => (
            <Tr key={i}>
              <Td><Input className="h-7" aria-label="Bauteil" disabled={!edit} value={r.label} onChange={(e) => update({ ...a, rows: a.rows.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)) })} /></Td>
              <Td><NumInput className="h-7 w-20" aria-label="Menge" disabled={!edit} value={r.qty} onChange={(v) => update({ ...a, rows: a.rows.map((y, j) => (j === i ? { ...y, qty: v ?? '0' } : y)) })} /></Td>
              <Td><MoneyInput className="h-7 w-24" aria-label="Einheitswert" disabled={!edit} cents={r.unitValueCents} onChange={(c) => update({ ...a, rows: a.rows.map((y, j) => (j === i ? { ...y, unitValueCents: c ?? 0 } : y)) })} /></Td>
              <Td><NumInput className="h-7 w-16" aria-label="Wertfaktor" disabled={!edit} value={r.valueFactor} onChange={(v) => update({ ...a, rows: a.rows.map((y, j) => (j === i ? { ...y, valueFactor: v ?? '0' } : y)) })} /></Td>
              <Td>{edit && <Button size="icon-sm" variant="ghost" aria-label="Zeile entfernen" onClick={() => update({ ...a, rows: a.rows.filter((_, j) => j !== i) })}><Trash2Icon /></Button>}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      {edit && <Button size="sm" variant="ghost" onClick={() => update({ ...a, rows: [...a.rows, { label: '', qty: '0', unitValueCents: 0, valueFactor: '1' }] })}><PlusIcon /> Bauteil</Button>}
      <p className="text-xs text-muted-foreground">Leistungsfaktor je Phase (Standard 1,0), gewichtet nach den vereinbarten Phasenprozenten:</p>
      <div className="flex flex-wrap gap-2">
        {profile.phases.filter((p) => agreed.some((x) => x.lp === p.lp)).map((p) => (
          <label key={p.lp} className="flex items-center gap-1 text-xs">
            LP {p.lp}
            <NumInput className="h-7 w-14" aria-label={`Leistungsfaktor LP ${p.lp}`} disabled={!edit} value={a.phaseFactors[String(p.lp)] ?? '1'} onChange={(v) => update({ ...a, phaseFactors: { ...a.phaseFactors, [p.lp]: v ?? '1' } })} />
          </label>
        ))}
      </div>
      <p className="text-sm">
        Wert {fmtEuro(res.valueCents)} × Gesamtleistungsfaktor {res.factor.toDecimalPlaces(4).toString().replace('.', ',')} = <span className="num font-semibold">{fmtEuro(res.mvbCents)}</span>
      </p>
    </div>
  );
}

const PCT_BASIS_LABELS = { base_fee: 'Grundhonorar', lph_sum: 'Summe Leistungsphasen', service_total: 'Summe Leistungsbild', net_total: 'Nettosumme' } as const;
const PRINT_LABELS = { print: 'drucken', no_detail: 'ohne Detailtext', name_only: 'nur Name', hidden: 'nicht drucken' } as const;
export const ITEM_KIND_LABELS: Record<ItemKind, string> = { special: 'Besondere Leistung', surcharge: 'Zuschlag', deduction: 'Abschlag', additional: 'Nebenkosten', flat: 'Pauschalhonorar', time: 'Zeithonorar', special_total: 'Sonderposition' };

export function ItemList({
  items,
  edit,
  onChange,
  serviceId,
  lines,
  scope,
  profileKey = null,
  profileName = null,
  lps = [],
}: {
  items: ItemDraft[];
  edit: boolean;
  onChange: (items: ItemDraft[]) => void;
  serviceId: string | null;
  lines: { key: string; agreedCents: number }[];
  scope: 'service' | 'ansatz';
  profileKey?: string | null;
  profileName?: string | null;
  lps?: number[];
}) {
  const [picker, setPicker] = useState(false);
  const set = (i: number, patch: Partial<ItemDraft>) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const kinds: ItemKind[] = scope === 'service' ? ['special', 'surcharge', 'deduction', 'flat', 'time', 'additional'] : ['special_total', 'flat', 'time', 'additional', 'special'];
  return (
    <div className="space-y-2">
      {items.length === 0 && <p className="text-sm text-muted-foreground">Keine Positionen.</p>}
      {items.map((it, i) => (
        <div key={it.id} className="space-y-2 rounded-md border p-2">
          <div className="flex flex-wrap items-end gap-2">
            <Badge variant="muted">{ITEM_KIND_LABELS[it.kind]}</Badge>
            <Field label="Bezeichnung" className="min-w-48 flex-1">{(id) => <Input id={id} className="h-8" disabled={!edit} value={it.label} onChange={(e) => set(i, { label: e.target.value })} />}</Field>
            <Field label="Berechnung">
              {(id) => (
                <Select id={id} className="h-8" disabled={!edit} value={it.calc} onChange={(e) => set(i, { calc: e.target.value as ItemDraft['calc'] })}>
                  <option value="pct">prozentual</option>
                  <option value="qty">Menge × Einheitspreis</option>
                  <option value="flat">pauschal</option>
                </Select>
              )}
            </Field>
            {it.calc === 'pct' && (
              <>
                <Field label="%">{(id) => <NumInput id={id} className="h-8 w-20" disabled={!edit} value={it.pct} onChange={(v) => set(i, { pct: v })} />}</Field>
                <Field label="von">
                  {(id) => (
                    <Select id={id} className="h-8" disabled={!edit} value={it.pctBasis ?? 'service_total'} onChange={(e) => set(i, { pctBasis: e.target.value as ItemDraft['pctBasis'] })}>
                      {Object.entries(PCT_BASIS_LABELS)
                        .filter(([k]) => scope === 'service' || k === 'net_total')
                        .map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </Select>
                  )}
                </Field>
              </>
            )}
            {it.calc === 'qty' && (
              <>
                <Field label="Menge">{(id) => <NumInput id={id} className="h-8 w-20" disabled={!edit} value={it.qty} onChange={(v) => set(i, { qty: v })} />}</Field>
                <Field label="Einheit">{(id) => <Input id={id} className="h-8 w-16" disabled={!edit} value={it.unit ?? ''} onChange={(e) => set(i, { unit: e.target.value || null })} />}</Field>
                <Field label="Einheitspreis €">{(id) => <MoneyInput id={id} className="h-8 w-28" disabled={!edit} cents={it.unitPriceCents} onChange={(c) => set(i, { unitPriceCents: c })} />}</Field>
              </>
            )}
            {it.calc === 'flat' && <Field label="Betrag €">{(id) => <MoneyInput id={id} className="h-8 w-32" disabled={!edit} cents={it.amountCents} onChange={(c) => set(i, { amountCents: c })} />}</Field>}
            <Field label="Druck">
              {(id) => (
                <Select id={id} className="h-8" disabled={!edit} value={it.printMode} onChange={(e) => set(i, { printMode: e.target.value as ItemDraft['printMode'] })}>
                  {Object.entries(PRINT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              )}
            </Field>
            <Checkbox className="mb-2 text-xs" label="optional" disabled={!edit} checked={it.optional} onChange={(e) => set(i, { optional: e.target.checked })} />
            <span className="num mb-2 ml-auto text-sm font-semibold">{fmtEuro(lines.find((l) => l.key === `item:${it.id}`)?.agreedCents ?? null)}</span>
            {edit && <Button size="icon-sm" variant="ghost" aria-label="Position entfernen" className="mb-1" onClick={() => onChange(items.filter((_, j) => j !== i))}><Trash2Icon /></Button>}
          </div>
          {it.printMode !== 'name_only' && (
            <Textarea aria-label="Detailtext" placeholder="Detailtext (gedruckt)" rows={1} className="min-h-8 text-xs" disabled={!edit} value={it.detailText ?? ''} onChange={(e) => set(i, { detailText: e.target.value || null })} />
          )}
        </div>
      ))}
      {edit && (
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="outline" onClick={() => setPicker(true)}>
            <BookOpenIcon /> Aus Vorlage …
          </Button>
          {kinds.map((k) => (
            <Button key={k} size="sm" variant="ghost" onClick={() => onChange([...items, newItem(k, serviceId)])}><PlusIcon /> {ITEM_KIND_LABELS[k]}</Button>
          ))}
        </div>
      )}
      {picker && <TemplatePicker open onClose={() => setPicker(false)} profileKey={profileKey} profileName={profileName} lps={lps} serviceId={serviceId} onPick={(add) => onChange([...items, ...add])} />}
    </div>
  );
}
