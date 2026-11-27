/** Gemeinsame Anzeige für Ziele, Zielkontrolle und Dashboard (Kap. 3, 8.5, 9.1, 9.2). */
import { AlertTriangleIcon, CheckCircle2Icon, MinusCircleIcon, XCircleIcon } from 'lucide-react';
import { Select } from '@/components/ui/form';
import { fmtEuro } from '@/lib/format';
import type { Deviation, Light } from '@/lib/types';
import { cn } from '@/lib/utils';

const STATUS: Record<Light, { label: string; cls: string; Icon: typeof CheckCircle2Icon }> = {
  green: { label: 'auf Kurs', cls: 'text-emerald-700 dark:text-emerald-400', Icon: CheckCircle2Icon },
  yellow: { label: 'knapp', cls: 'text-amber-700 dark:text-amber-400', Icon: AlertTriangleIcon },
  red: { label: 'unter Ziel', cls: 'text-red-700 dark:text-red-400', Icon: XCircleIcon },
  none: { label: '—', cls: 'text-muted-foreground', Icon: MinusCircleIcon },
};

/** 9.2 Ampel: Symbol + Text, nie Farbe allein. */
export function StatusLight({ light, label, compact }: { light: Light; label?: string; compact?: boolean }) {
  const s = STATUS[light];
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs font-medium', s.cls)} title={label ?? s.label}>
      <s.Icon className="size-3.5 shrink-0" aria-hidden />
      {compact ? <span className="sr-only">{label ?? s.label}</span> : (label ?? s.label)}
    </span>
  );
}

/** Abweichung: positiv = besser als geplant (8.5), in Euro und Prozent. */
export function DeviationText({ d, className }: { d: Deviation | null; className?: string }) {
  if (!d) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={cn('num whitespace-nowrap', className)}>
      {d.cents > 0 ? '+' : ''}
      {fmtEuro(d.cents)}
      {d.pct !== null && <span className="ml-1 text-xs text-muted-foreground">({Number(d.pct) > 0 ? '+' : ''}{Number(d.pct).toLocaleString('de-DE')} %)</span>}
    </span>
  );
}

/**
 * Bullet-Balken: Ist als Balken, Ziel als Markierung (gleiche Skala). Werte stehen als Text daneben,
 * die Farbe trägt keine Information allein.
 */
export function BulletBar({ actual, target, max, label }: { actual: number; target: number; max?: number; label: string }) {
  const scale = Math.max(max ?? 0, actual, target, 1);
  const w = (v: number) => `${Math.max(0, Math.min(100, (v / scale) * 100))}%`;
  return (
    <div className="relative h-3 w-full rounded-sm bg-muted" role="img" aria-label={`${label}: Ist ${fmtEuro(actual)}, Ziel ${fmtEuro(target)}`} title={`Ist ${fmtEuro(actual)} · Ziel ${fmtEuro(target)}`}>
      <div className="h-full rounded-r-[4px] bg-primary/80" style={{ width: w(actual) }} />
      <div className="absolute -top-0.5 h-4 w-0.5 rounded-sm bg-foreground" style={{ left: `calc(${w(target)} - 1px)` }} />
    </div>
  );
}

export function YearSelect({ year, onChange }: { year: number; onChange: (y: number) => void }) {
  const now = new Date().getFullYear();
  const years = [now - 2, now - 1, now, now + 1];
  return (
    <Select className="h-8 w-auto" value={year} onChange={(e) => onChange(Number(e.target.value))} aria-label="Jahr">
      {years.map((y) => <option key={y} value={y}>{y}</option>)}
    </Select>
  );
}

export const monthLabel = (m: string) => ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'][Number(m.slice(5, 7)) - 1]!;
