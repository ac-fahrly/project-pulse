/**
 * 2.4 Leistungstext-Vorlagen (Spec-Update 25.11.2026, Stufe 2b): mitgelieferte Texte (Besondere Leistungen der HOAI 2021,
 * Anlagen 9–15; Nebenkosten nach § 14) und eigene Vorlagen des Büros mit Unterpositionen; Kategorien, Stichwortsuche,
 * Filter nach Leistungsbild und Leistungsphase; Übernahme als Positionen eines Leistungsbilds oder des Ansatzes.
 */
import { HOAI_SPECIAL_SERVICES, NEBENKOSTEN_TEXTS } from '@pulse/domain';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, FormError, Select } from '@/components/ui/form';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/overlays';
import { api } from '@/lib/api';
import { fmtEuro } from '@/lib/format';
import { uuidv7 } from '@/lib/uuid';
import { ITEM_KIND_LABELS, type ItemDraft, type ItemKind } from './fee-editor';

export interface OwnTemplate {
  id: string;
  parentId: string | null;
  category: string;
  kind: ItemKind;
  label: string;
  detailText: string | null;
  calc: 'pct' | 'qty' | 'flat';
  pct: string | null;
  pctBasis: ItemDraft['pctBasis'];
  qty: string | null;
  unit: string | null;
  unitPriceCents: number | null;
  amountCents: number | null;
  profileKeys: string[] | null;
  lps: number[] | null;
  sort: number;
}

export interface TextTemplate extends Omit<OwnTemplate, 'sort'> {
  builtin: boolean;
  /** Herkunft, z. B. „HOAI 2021 Anlage 10.1“ */
  source: string;
  children: TextTemplate[];
}

/** Bezeichnung höchstens 200 Zeichen (Position); längerer Gesetzestext wandert in den Detailtext */
function labelOf(text: string): { label: string; detailText: string | null } {
  if (text.length <= 200) return { label: text, detailText: null };
  const cut = text.slice(0, 196);
  return { label: `${cut.slice(0, cut.lastIndexOf(' '))} …`, detailText: text };
}

export const BUILTIN_TEMPLATES: TextTemplate[] = [
  ...HOAI_SPECIAL_SERVICES.map(([id, anlage, profiles, lp, section, text]) => ({
    id,
    parentId: null,
    builtin: true,
    source: `HOAI 2021 Anlage ${anlage}`,
    category: anlage === '9' ? `Flächenplanung – ${section}` : section.replace(/^Anlage [\d.]+ – /, ''),
    kind: 'special' as const,
    ...labelOf(text),
    calc: 'flat' as const,
    pct: null,
    pctBasis: null,
    qty: null,
    unit: null,
    unitPriceCents: null,
    amountCents: 0,
    profileKeys: [...profiles],
    lps: lp ? [lp] : null,
    children: [],
  })),
  ...NEBENKOSTEN_TEXTS.map(([id, text]) => ({
    id,
    parentId: null,
    builtin: true,
    source: 'Nebenkosten § 14 HOAI',
    category: 'Nebenkosten',
    kind: 'additional' as const,
    label: text,
    detailText: null,
    calc: id === 'nk:pauschal' ? ('pct' as const) : ('flat' as const),
    pct: null,
    pctBasis: id === 'nk:pauschal' ? ('service_total' as const) : null,
    qty: null,
    unit: null,
    unitPriceCents: null,
    amountCents: id === 'nk:pauschal' ? null : 0,
    profileKeys: null,
    lps: null,
    children: [],
  })),
];

export function useTextTemplates() {
  const own = useQuery({ queryKey: ['fee-text-templates'], queryFn: () => api<{ canEdit: boolean; templates: OwnTemplate[] }>('/fee-text-templates'), staleTime: 60_000 });
  const tree = useMemo(() => {
    const list = own.data?.templates ?? [];
    const toTpl = (t: OwnTemplate): TextTemplate => ({ ...t, builtin: false, source: 'eigene Vorlage', children: list.filter((c) => c.parentId === t.id).map(toTpl) });
    return list.filter((t) => !t.parentId).map(toTpl);
  }, [own.data]);
  return { own: tree, ownRaw: own.data?.templates ?? [], canEdit: own.data?.canEdit ?? false, error: own.error, builtin: BUILTIN_TEMPLATES };
}

export function templateMatches(t: TextTemplate, f: { query: string; category: string; lp: number | null; profileKey: string | null }) {
  if (f.category && t.category !== f.category) return false;
  if (f.lp && t.lps && !t.lps.includes(f.lp)) return false;
  if (f.profileKey && t.profileKeys && t.profileKeys.length && !t.profileKeys.includes(f.profileKey)) return false;
  if (f.query) {
    const q = f.query.toLowerCase();
    const hay = `${t.label} ${t.detailText ?? ''} ${t.category} ${t.children.map((c) => c.label).join(' ')}`.toLowerCase();
    if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  return true;
}

/** Vorlage (mit Unterpositionen) → Positionen; die übergeordnete Vorlage wird zur Position, Unterpositionen folgen */
export function itemsFromTemplate(t: TextTemplate, serviceId: string | null): ItemDraft[] {
  const one = (x: TextTemplate): ItemDraft => ({
    id: uuidv7(),
    serviceId,
    kind: serviceId ? x.kind : x.kind === 'surcharge' || x.kind === 'deduction' ? 'special_total' : x.kind,
    label: x.label,
    detailText: x.detailText,
    calc: x.calc,
    pct: x.pct,
    pctBasis: x.calc === 'pct' ? (serviceId ? (x.pctBasis ?? 'service_total') : 'net_total') : null,
    qty: x.qty,
    unit: x.unit,
    unitPriceCents: x.unitPriceCents,
    amountCents: x.amountCents,
    optional: false,
    printMode: 'print',
  });
  // Hierarchie: übergeordnete Vorlage ohne eigenen Betrag nur als Überschrift im Detailtext der Unterpositionen
  if (t.children.length && t.calc === 'flat' && !t.amountCents) return t.children.map((c) => ({ ...one(c), label: `${t.label}: ${c.label}`.slice(0, 200) }));
  return [one(t), ...t.children.map(one)];
}

export function templateValue(t: TextTemplate) {
  if (t.calc === 'pct') return t.pct ? `${Number(t.pct).toLocaleString('de-DE')} %` : '%';
  if (t.calc === 'qty') return `${Number(t.qty ?? 0).toLocaleString('de-DE')} ${t.unit ?? ''} × ${fmtEuro(t.unitPriceCents)}`;
  return t.amountCents ? fmtEuro(t.amountCents) : '';
}

/** Auswahl einer Vorlage im Honorar-Editor */
export function TemplatePicker({ open, onClose, profileKey, profileName, lps, serviceId, onPick }: { open: boolean; onClose: () => void; profileKey: string | null; profileName: string | null; lps: number[]; serviceId: string | null; onPick: (items: ItemDraft[]) => void }) {
  const { own, builtin, error } = useTextTemplates();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [lp, setLp] = useState<number | null>(null);
  const [onlyProfile, setOnlyProfile] = useState(!!profileKey);
  const all = useMemo(() => [...own, ...builtin], [own, builtin]);
  const categories = useMemo(() => [...new Set(all.filter((t) => !onlyProfile || !profileKey || !t.profileKeys?.length || t.profileKeys.includes(profileKey)).map((t) => t.category))].sort(), [all, onlyProfile, profileKey]);
  const shown = all.filter((t) => templateMatches(t, { query, category, lp, profileKey: onlyProfile ? profileKey : null }));
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[4%] max-w-3xl">
        <div className="flex max-h-[88dvh] flex-col">
          <div className="space-y-2 border-b p-4">
            <DialogTitle className="text-base font-semibold">Position aus Vorlage</DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">Mitgelieferte Texte (HOAI 2021 Anlagen 9–15, Nebenkosten § 14) und eigene Vorlagen des Büros; der Betrag wird in der Position festgelegt.</DialogDescription>
            <div className="flex flex-wrap items-center gap-2">
              <Input autoFocus aria-label="Stichwort" placeholder="Stichwort, z. B. Bestandsaufnahme" className="h-8 min-w-48 flex-1" value={query} onChange={(e) => setQuery(e.target.value)} />
              <Select aria-label="Kategorie" className="h-8 max-w-60" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">alle Kategorien</option>
                {categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
              <Select aria-label="Leistungsphase" className="h-8 w-28" value={lp ?? ''} onChange={(e) => setLp(e.target.value ? Number(e.target.value) : null)}>
                <option value="">alle LPH</option>
                {(lps.length ? lps : [1, 2, 3, 4, 5, 6, 7, 8, 9]).map((x) => <option key={x} value={x}>LPH {x}</option>)}
              </Select>
              {profileKey && <Checkbox className="text-xs" label={`nur ${profileName ?? 'dieses Leistungsbild'}`} checked={onlyProfile} onChange={(e) => setOnlyProfile(e.target.checked)} />}
            </div>
          </div>
          <FormError error={error} />
          <ul className="min-h-40 flex-1 divide-y overflow-y-auto">
            {shown.slice(0, 150).map((t) => (
              <li key={t.id} className="flex items-start gap-3 px-4 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p>{t.label}</p>
                  {t.children.length > 0 && <p className="text-xs text-muted-foreground">mit {t.children.map((c) => c.label).join(', ')}</p>}
                  <p className="text-xs text-muted-foreground">
                    {t.category} · {ITEM_KIND_LABELS[t.kind]}
                    {t.lps && ` · LPH ${t.lps.join(', ')}`}
                    {templateValue(t) && ` · ${templateValue(t)}`}
                  </p>
                </div>
                <Badge variant={t.builtin ? 'muted' : 'default'}>{t.builtin ? t.source.replace('HOAI 2021 ', '') : 'eigen'}</Badge>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    onPick(itemsFromTemplate(t, serviceId));
                    onClose();
                  }}
                >
                  übernehmen
                </Button>
              </li>
            ))}
            {shown.length === 0 && <li className="p-4 text-sm text-muted-foreground">Keine passende Vorlage.</li>}
            {shown.length > 150 && <li className="p-4 text-xs text-muted-foreground">{shown.length - 150} weitere – Suche verfeinern.</li>}
          </ul>
          <div className="flex justify-end border-t p-3">
            <Button variant="ghost" onClick={onClose}>Schließen</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
