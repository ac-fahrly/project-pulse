import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import { Button } from './button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './overlays';
import { FormError } from './form';

/** Dialog mit Formular, Speichern/Abbrechen und Fehlermeldung der API.
 *  Reihenfolge der Aktionen (links → rechts): destruktiv · Fehler · Abbrechen · Primär (siehe docs/design.md › Formulare).
 *  Shortcut: ⌘/Ctrl + Enter löst Primär aus. */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  onSubmit,
  pending,
  error,
  submitLabel = 'Speichern',
  children,
  size = 'md',
  wide,
  destructive,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  onSubmit: () => void;
  pending?: boolean;
  error?: unknown;
  submitLabel?: string;
  children: ReactNode;
  /** 480 / 640 / 800 px – andere Breiten nicht erlaubt (siehe design.md › Raum). */
  size?: 'sm' | 'md' | 'lg';
  /** @deprecated nutze `size="lg"` */
  wide?: boolean;
  /** Destruktive Aktion (links unten); z. B. „Löschen“. */
  destructive?: { label: string; onClick: () => void; disabled?: boolean };
}) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !pending) {
      e.preventDefault();
      onSubmit();
    }
  };
  const effective = wide ? 'lg' : size;
  const width = { sm: 'w-[480px]', md: 'w-[640px]', lg: 'w-[800px]' }[effective];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`max-w-[calc(100vw-2rem)] ${width}`}>
        <form onSubmit={submit} onKeyDown={onKey} className="flex max-h-[85dvh] flex-col">
          <div className="space-y-1 border-b border-border p-4">
            <DialogTitle className="text-base font-semibold">{title}</DialogTitle>
            {description ? (
              <DialogDescription className="text-sm text-muted-foreground">{description}</DialogDescription>
            ) : (
              <DialogDescription className="sr-only">{title}</DialogDescription>
            )}
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">{children}</div>
          <div className="flex flex-wrap items-center gap-2 border-t border-border p-3">
            {destructive && (
              <Button type="button" variant="destructive" onClick={destructive.onClick} disabled={destructive.disabled || pending}>
                {destructive.label}
              </Button>
            )}
            <div className="min-w-0 flex-1">
              <FormError error={error} />
            </div>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Abbrechen
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? 'Wird gespeichert' : submitLabel}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
