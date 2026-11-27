/** Soll-Arbeitszeit je Wochentag (2.1.2), Eingabe in Stunden (dezimal oder hh:mm). */
import { WEEKDAY_LABELS } from '@pulse/domain';
import { useId } from 'react';
import { Input } from '@/components/ui/basics';
import { fmtHours, parseHours } from '@/lib/format';

export function WeekInputs({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const id = useId();
  const total = value.map(parseHours).reduce<number>((s, m) => s + (m ?? 0), 0);
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium">Soll-Arbeitszeit (Stunden je Tag)</legend>
      <div className="grid grid-cols-7 gap-1.5">
        {WEEKDAY_LABELS.map((label, i) => (
          <div key={label} className="space-y-1">
            <label htmlFor={`${id}-${i}`} className="block text-center text-xs text-muted-foreground">
              {label}
            </label>
            <Input
              id={`${id}-${i}`}
              className="num px-1 text-center"
              inputMode="decimal"
              value={value[i] ?? ''}
              aria-invalid={parseHours(value[i] ?? '') === null}
              onChange={(e) => onChange(value.map((v, j) => (j === i ? e.target.value : v)))}
            />
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Summe <span className="num">{fmtHours(total)}</span> h/Woche
      </p>
    </fieldset>
  );
}

export const minutesToInputs = (week: number[]) => week.map((m) => fmtHours(m));
