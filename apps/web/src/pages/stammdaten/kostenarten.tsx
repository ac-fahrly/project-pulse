/** 2.2 Kostenrahmen nach PeP-7 (verbindlich) mit eigenen Unterkonten. Keine sichtbaren Kostenstellennummern. */
import { useQuery } from '@tanstack/react-query';
import { LockIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { Badge, Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, FormError, Table, Td, Th, Tr } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { useApiMutation } from '@/lib/mutation';
import { q } from '@/lib/queries';
import type { CostType } from '@/lib/types';
import { PageBody } from '@/pages/page-body';

const KPI_LABELS: Record<string, string> = {
  personnel: 'Personal',
  material: 'Sachkosten',
  subcontractor: 'Fremdleister',
  pass_through: 'durchlaufend',
  revenue: 'Leistungen',
};

export function CostTypesPage() {
  const types = useQuery(q.costTypes);
  const [draft, setDraft] = useState<{ id?: string; parent: CostType; number: string; name: string; isImputed: boolean; isPassThrough: boolean; active: boolean } | null>(null);
  const del = useApiMutation((id: string) => ({ path: `/master/cost-types/${id}`, method: 'DELETE' }), [['cost-types']]);
  const all = types.data ?? [];

  // Baum: Wurzeln nach Nummer, Kinder darunter
  const ordered: { row: CostType; depth: number }[] = [];
  const walk = (parentId: string | null, depth: number) =>
    all
      .filter((t) => t.parentId === parentId)
      .sort((a, b) => a.number - b.number)
      .forEach((t) => {
        ordered.push({ row: t, depth });
        walk(t.id, depth + 1);
      });
  walk(null, 0);

  return (
    <PageBody>
      <p className="text-sm text-muted-foreground">
        Jede Buchung hängt an genau einer Kostenstelle (Organisationseinheit oder Projekt) und einer Kostenart (2.2). Der
        Kostenrahmen nach PeP-7 ist für alle Mandanten verbindlich; eigene Unterkonten verdichten sich auf dessen Kostenarten.
        Kosten sind negativ, Leistungen positiv.
      </p>
      <FormError error={del.error} />
      <Table>
        <thead>
          <tr>
            <Th className="w-24">Nr.</Th>
            <Th>Kostenart</Th>
            <Th className="hidden sm:table-cell">Typ</Th>
            <Th>Schalter</Th>
            <Th className="w-28" />
          </tr>
        </thead>
        <tbody>
          {ordered.map(({ row: t, depth }) => (
            <Tr key={t.id} className={!t.active ? 'text-muted-foreground' : undefined}>
              <Td className="num" style={{ paddingLeft: `${0.75 + depth * 1}rem` }}>{t.number}</Td>
              <Td className={depth === 0 ? 'font-medium' : undefined}>
                {t.name}
                {t.templateNumber !== null && <LockIcon className="ml-1.5 inline size-3 text-muted-foreground" aria-label="Kostenrahmen PeP-7" />}
              </Td>
              <Td className="hidden text-muted-foreground sm:table-cell">{KPI_LABELS[t.kpiType] ?? t.kpiType}</Td>
              <Td className="space-x-1">
                {t.isImputed && <Badge variant="outline">kalkulatorisch</Badge>}
                {t.isPassThrough && <Badge variant="outline">durchlaufend</Badge>}
                {t.excludedFromRate && <Badge variant="muted">nicht im Stundensatz</Badge>}
                {!t.active && <Badge variant="muted">inaktiv</Badge>}
              </Td>
              <Td className="whitespace-nowrap text-right">
                {t.kpiType !== 'revenue' && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Unterkonto zu ${t.number} anlegen`}
                    title="Unterkonto anlegen"
                    onClick={() => setDraft({ parent: t, number: '', name: '', isImputed: t.isImputed, isPassThrough: t.isPassThrough, active: true })}
                  >
                    <PlusIcon />
                  </Button>
                )}
                {t.templateNumber === null && (
                  <>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`${t.name} bearbeiten`}
                      onClick={() => setDraft({ id: t.id, parent: all.find((p) => p.id === t.parentId)!, number: String(t.number), name: t.name, isImputed: t.isImputed, isPassThrough: t.isPassThrough, active: t.active })}
                    >
                      <PencilIcon />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`${t.name} löschen`} onClick={() => del.mutate(t.id)}>
                      <Trash2Icon />
                    </Button>
                  </>
                )}
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      {draft && <SubAccountDialog draft={draft} onClose={() => setDraft(null)} />}
    </PageBody>
  );
}

function SubAccountDialog({
  draft,
  onClose,
}: {
  draft: { id?: string; parent: CostType; number: string; name: string; isImputed: boolean; isPassThrough: boolean; active: boolean };
  onClose: () => void;
}) {
  const [d, setD] = useState(draft);
  const save = useApiMutation(
    () =>
      d.id
        ? { path: `/master/cost-types/${d.id}`, method: 'PATCH', body: { name: d.name, isImputed: d.isImputed, isPassThrough: d.isPassThrough, active: d.active } }
        : { path: '/master/cost-types', method: 'POST', body: { parentId: d.parent.id, number: Number(d.number), name: d.name, isImputed: d.isImputed, isPassThrough: d.isPassThrough } },
    [['cost-types']],
  );
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={d.id ? 'Unterkonto bearbeiten' : `Unterkonto zu ${d.parent.number} ${d.parent.name}`}
      description="Unterkonten erben den Typ ihrer Kostenart und verdichten sich darauf (2.2)."
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}
      pending={save.isPending}
      error={save.error}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Nummer">
          {(id) => <Input id={id} className="num" required disabled={!!d.id} inputMode="numeric" value={d.number} onChange={(e) => setD({ ...d, number: e.target.value.replace(/\D/g, '') })} />}
        </Field>
        <Field label="Bezeichnung" className="sm:col-span-2">{(id) => <Input id={id} required value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />}</Field>
      </div>
      <Checkbox label="kalkulatorisch (Kosten ohne echte Ausgabe, z. B. kalkulatorische Miete)" checked={d.isImputed} disabled={draft.parent.isImputed} onChange={(e) => setD({ ...d, isImputed: e.target.checked })} />
      <Checkbox label="durchlaufend (ohne Einfluss auf den Stundensatz)" checked={d.isPassThrough} disabled={draft.parent.isPassThrough} onChange={(e) => setD({ ...d, isPassThrough: e.target.checked })} />
      {d.id && <Checkbox label="aktiv" checked={d.active} onChange={(e) => setD({ ...d, active: e.target.checked })} />}
    </FormDialog>
  );
}
