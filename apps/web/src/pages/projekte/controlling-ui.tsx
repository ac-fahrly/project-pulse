/** Gemeinsame Anzeige für Rechenkern und Projektstände (8.3, 9.3): Ampel, Beträge mit Vorzeichen, Fortschrittseingabe. */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Input } from '@/components/ui/basics';
import { api } from '@/lib/api';
import { fmtEuro, fmtHours, today } from '@/lib/format';
import type { RateSource, TrafficLight } from '@/lib/types';
import { cn } from '@/lib/utils';

const LIGHT: Record<TrafficLight, { cls: string; label: string }> = {
  green: { cls: 'bg-emerald-500', label: 'im Rahmen' },
  yellow: { cls: 'bg-amber-500', label: 'Achtung' },
  red: { cls: 'bg-red-500', label: 'überschritten' },
  none: { cls: 'bg-muted-foreground/30', label: 'ohne Budget' },
};

export function TrafficDot({ light, className }: { light: TrafficLight; className?: string }) {
  const l = LIGHT[light];
  return <span role="img" aria-label={`Ampel: ${l.label}`} title={l.label} className={cn('inline-block size-2.5 shrink-0 rounded-full', l.cls, className)} />;
}

/** Betrag in Euro; negative Werte (Kosten, Verlust) dezent rot. */
export function Money({ cents, signed = false, className }: { cents: number | null | undefined; signed?: boolean; className?: string }) {
  if (cents === null || cents === undefined) return <span className={cn('text-muted-foreground', className)}>—</span>;
  return <span className={cn('num', signed && cents < 0 && 'text-red-600 dark:text-red-400', className)}>{fmtEuro(cents)}</span>;
}

export function Hours({ minutes, signed = false }: { minutes: number | null | undefined; signed?: boolean }) {
  if (minutes === null || minutes === undefined) return <span className="text-muted-foreground">—</span>;
  return <span className={cn('num', signed && minutes < 0 && 'text-red-600 dark:text-red-400')}>{fmtHours(minutes)}</span>;
}

export const RATE_SOURCE_LABELS: Record<RateSource, string> = {
  manual: 'von Hand',
  calculated: 'berechnet',
  org_unit_average: 'Durchschnitt OE',
  freelancer: 'vereinbart',
  none: '—',
  missing: 'Satz fehlt',
};

/**
 * Fortschritt direkt editierbar (9.3): speichert eine neue Meldung mit heutigem Datum (5.5, Historie).
 * `phaseId` null = Gesamtwert (Modus „Gesamtwert“).
 */
export function ProgressInput({ projectId, phaseId, value, disabled }: { projectId: string; phaseId: string | null; value: string | null; disabled?: boolean }) {
  const qc = useQueryClient();
  const shown = value === null ? '' : Number(value).toLocaleString('de-DE', { maximumFractionDigits: 1 });
  const [text, setText] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'saving' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const commit = async () => {
    if (text === null || text.trim() === shown) {
      setText(null);
      return;
    }
    const pct = text.trim().replace(',', '.');
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(pct) || Number(pct) > 100) {
      setState('error');
      setError('0 bis 100');
      return;
    }
    setState('saving');
    try {
      await api(`/projects/${projectId}/progress`, { method: 'POST', body: { date: today(), entries: [{ phaseId, pct }] } });
      await Promise.all([qc.invalidateQueries({ queryKey: ['controlling'] }), qc.invalidateQueries({ queryKey: ['projects', projectId] })]);
      setText(null);
      setState('idle');
      setError(null);
    } catch (e) {
      setState('error');
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  if (disabled) return <span className="num">{value === null ? '—' : `${shown} %`}</span>;
  return (
    <span className="inline-flex items-center gap-1">
      <Input
        aria-label="Fortschritt in %"
        title={error ?? 'Fortschritt in % – Enter speichert eine neue Meldung mit heutigem Datum'}
        aria-invalid={state === 'error' || undefined}
        className="num h-7 w-16 px-2 text-right"
        inputMode="decimal"
        disabled={state === 'saving'}
        value={text ?? shown}
        placeholder="—"
        onChange={(e) => {
          setText(e.target.value);
          setState('idle');
        }}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setText(null);
            setState('idle');
          }
        }}
      />
      <span className="text-xs text-muted-foreground">%</span>
    </span>
  );
}
