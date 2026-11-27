import { Label as LabelPrimitive } from 'radix-ui';
import type * as React from 'react';
import { cn } from '@/lib/utils';

export function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'flex h-8 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm outline-none transition-[border-color,box-shadow] duration-[var(--motion-fast)] ease-[var(--ease-out)] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50 aria-invalid:border-destructive',
        className,
      )}
      {...props}
    />
  );
}

export function Label({ className, ...props }: React.ComponentProps<typeof LabelPrimitive.Root>) {
  return <LabelPrimitive.Root className={cn('text-sm font-medium leading-none select-none', className)} {...props} />;
}

/** Karte: nur für Hero-KPIs im Dashboard. Für Listen und Tabellen bitte keine Karte verwenden (siehe docs/design.md). */
export function Card({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('rounded-md border bg-card text-card-foreground', className)} {...props} />;
}

export function CardHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('flex flex-col gap-1 p-4 pb-3', className)} {...props} />;
}

export function CardTitle({ className, ...props }: React.ComponentProps<'h3'>) {
  return <h3 className={cn('text-base font-semibold leading-tight', className)} {...props} />;
}

export function CardDescription({ className, ...props }: React.ComponentProps<'p'>) {
  return <p className={cn('text-sm text-muted-foreground', className)} {...props} />;
}

export function CardContent({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('p-4 pt-0', className)} {...props} />;
}

/** Zähler, Label, Chip. **Nicht** für Status – dort `<Status>` verwenden.
 *  `default` und `muted` sind visuell gleich (neutral), um alte Aufrufe zu tragen. */
export function Badge({
  className,
  variant = 'muted',
  ...props
}: React.ComponentProps<'span'> & { variant?: 'default' | 'muted' | 'outline' }) {
  return (
    <span
      className={cn(
        'num inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium',
        (variant === 'muted' || variant === 'default') && 'bg-muted text-muted-foreground',
        variant === 'outline' && 'border text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}

/** Status als Textfarbe + Punkt (siehe docs/design.md › Prinzipien 5). */
export function Status({
  tone,
  className,
  children,
  ...props
}: React.ComponentProps<'span'> & { tone: 'success' | 'warning' | 'danger' | 'muted' }) {
  const color = {
    success: 'text-success',
    warning: 'text-warning',
    danger: 'text-destructive',
    muted: 'text-muted-foreground',
  }[tone];
  const dot = {
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-destructive',
    muted: 'bg-muted-foreground/60',
  }[tone];
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-sm font-medium', color, className)} {...props}>
      <span aria-hidden className={cn('size-1.5 rounded-full', dot)} />
      {children}
    </span>
  );
}

export function Kbd({ className, ...props }: React.ComponentProps<'kbd'>) {
  return (
    <kbd
      className={cn(
        'pointer-events-none inline-flex h-5 select-none items-center gap-0.5 rounded border bg-muted px-1.5 font-sans text-[11px] font-medium text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}
