/**
 * Filter- und Such-Primitives (siehe docs/design.md › Komponentenbar, docs/audits/2026-11-27-standardisierung.md).
 * Jede Seite nutzt dieselben Bausteine: SearchInput, FilterBar, ColumnCheckboxes.
 */
import { SearchIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Checkbox } from './form';

/** Suchfeld mit linkem Icon und einheitlicher Höhe. Optional Debounce (nur bei Ergebnismengen > ~1 000 Zeilen nötig). */
export function SearchInput({
  value,
  onChange,
  placeholder = 'Suchen …',
  'aria-label': ariaLabel = 'Suchen',
  className,
  autoFocus,
  debounceMs,
  disabled,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  'aria-label'?: string;
  className?: string;
  autoFocus?: boolean;
  /** Warte in ms vor `onChange`. `undefined` = sofort. */
  debounceMs?: number;
  disabled?: boolean;
}) {
  const [local, setLocal] = useState(value);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { setLocal(value); }, [value]);
  const handle = (next: string) => {
    setLocal(next);
    if (!debounceMs) return onChange(next);
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => onChange(next), debounceMs);
  };
  return (
    <div className={cn('relative min-w-56', className)}>
      <SearchIcon aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        value={local}
        onChange={(e) => handle(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        autoFocus={autoFocus}
        disabled={disabled}
        className="flex h-8 w-full min-w-0 rounded-md border border-input bg-background pl-8 pr-3 text-sm outline-none transition-[border-color,box-shadow] duration-[var(--motion-fast)] ease-[var(--ease-out)] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50"
      />
    </div>
  );
}

/** Reihe mit Filtern, Selects, Checkboxen. Umbricht, bündig zur Baseline. */
export function FilterBar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-3', className)}>
      {children}
    </div>
  );
}

/** Spaltenwahl per Checkbox-Reihe, persistiert in `localStorage` unter `storageKey`. */
export function ColumnCheckboxes<T extends string>({
  columns,
  value,
  onChange,
  labels,
  storageKey,
  className,
}: {
  columns: readonly T[];
  value: readonly T[];
  onChange: (next: T[]) => void;
  labels: Record<T, string>;
  /** Wenn gesetzt, synchronisiert diese Komponente den Zustand mit `localStorage`. */
  storageKey?: string;
  className?: string;
}) {
  useEffect(() => {
    if (!storageKey) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(value));
    } catch { /* quota or private mode */ }
  }, [storageKey, value]);
  const toggle = (c: T) => {
    const next = value.includes(c) ? value.filter((x) => x !== c) : [...value, c];
    onChange(next as T[]);
  };
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-1', className)}>
      {columns.map((c) => (
        <Checkbox key={c} checked={value.includes(c)} onChange={() => toggle(c)} label={labels[c]} />
      ))}
    </div>
  );
}

/** Lese Spaltenauswahl beim Start aus `localStorage`. Fällt auf `fallback` zurück, wenn ungültig. */
export function loadColumns<T extends string>(storageKey: string, allowed: readonly T[], fallback: readonly T[]): T[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [...fallback] as T[];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...fallback] as T[];
    const filtered = parsed.filter((x): x is T => typeof x === 'string' && (allowed as readonly string[]).includes(x));
    return filtered.length > 0 ? filtered : [...fallback] as T[];
  } catch {
    return [...fallback] as T[];
  }
}
