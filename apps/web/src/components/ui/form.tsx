import { Tabs as TabsPrimitive } from 'radix-ui';
import { useCallback, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import type * as React from 'react';
import { cn } from '@/lib/utils';
import { Label } from './basics';

const control =
  'w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm outline-none transition-[border-color,box-shadow] duration-[var(--motion-fast)] ease-[var(--ease-out)] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60 aria-invalid:border-destructive';

export function Select({ className, children, ...props }: React.ComponentProps<'select'>) {
  return (
    <select className={cn(control, 'h-8 pr-8', className)} {...props}>
      {children}
    </select>
  );
}

/** Mehrzeiliges Textfeld. Startet mit einer Zeile und wächst mit dem Inhalt (globale Regel, siehe docs/design.md › Formulare). */
export function Textarea({ className, onInput, value, defaultValue, ...props }: React.ComponentProps<'textarea'>) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const resize = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  useLayoutEffect(() => { resize(ref.current); }, [resize, value, defaultValue]);
  return (
    <textarea
      ref={ref}
      rows={1}
      className={cn(control, 'resize-none py-1.5 leading-5 overflow-hidden', className)}
      value={value}
      defaultValue={defaultValue}
      onInput={(e) => {
        resize(e.currentTarget);
        onInput?.(e);
      }}
      {...props}
    />
  );
}

export function Checkbox({ label, className, ...props }: React.ComponentProps<'input'> & { label: ReactNode }) {
  const id = useId();
  return (
    <label htmlFor={id} className={cn('inline-flex cursor-pointer select-none items-center gap-2 text-sm', className)}>
      <input id={id} type="checkbox" className="size-4 accent-[var(--primary)]" {...props} />
      {label}
    </label>
  );
}

/** Beschriftetes Feld; das Kind erhält die id über eine Render-Funktion. */
export function Field({
  label,
  hint,
  className,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn('space-y-1', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {error instanceof Error ? error.message : String(error)}
    </p>
  );
}

export const Tabs = TabsPrimitive.Root;

export function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn('flex w-full gap-1 overflow-x-auto border-b', className)}
      {...props}
    />
  );
}

export function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        '-mb-px whitespace-nowrap border-b-2 border-transparent px-3 py-2 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=active]:border-primary data-[state=active]:text-foreground',
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn('pt-4 outline-none', className)} {...props} />;
}

/* Tabelle – flach, Haarlinie, kein Karten-Rahmen (siehe docs/design.md › Tabellenregeln) ------------ */
export function Table({ className, ...props }: React.ComponentProps<'table'>) {
  return (
    <div className="w-full overflow-x-auto">
      <table className={cn('w-full caption-bottom border-collapse text-sm', className)} {...props} />
    </div>
  );
}
export function Th({ className, num, ...props }: React.ComponentProps<'th'> & { num?: boolean }) {
  return (
    <th
      className={cn('h-8 whitespace-nowrap border-b border-border px-3 text-left text-xs font-medium text-muted-foreground', num && 'text-right', className)}
      {...props}
    />
  );
}
export function Td({ className, num, ...props }: React.ComponentProps<'td'> & { num?: boolean }) {
  return <td className={cn('border-b border-border px-3 py-2 align-middle', num && 'num whitespace-nowrap text-right', className)} {...props} />;
}
export function Tr({ className, ...props }: React.ComponentProps<'tr'>) {
  return <tr className={cn('last:[&>td]:border-b-0 transition-colors duration-[var(--motion-fast)] hover:bg-accent/60', className)} {...props} />;
}

export function EmptyState({ action, children }: { action?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-md border border-dashed border-border p-6 text-sm text-muted-foreground">
      <p>{children}</p>
      {action}
    </div>
  );
}

export function Section({ title, actions, children, className }: { title: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('space-y-3', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
