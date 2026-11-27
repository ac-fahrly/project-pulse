/**
 * Ersteinrichtung einer leeren Installation (Betrieb ohne Demodaten, 26.11.2026): Firma und erster Zugang mit der
 * Rolle Geschäftsführung. Nur mit dem Einrichtungscode aus der Server-Konfiguration; danach ist die Seite gesperrt.
 */
import { HOLIDAY_REGIONS } from '@pulse/domain';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Input } from '@/components/ui/basics';
import { Button } from '@/components/ui/button';
import { Field, FormError, Select } from '@/components/ui/form';
import { api } from '@/lib/api';
import { meQuery } from '@/lib/session';

const PASSWORD_MIN = 10;

export function SetupForm({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const year = new Date().getFullYear();
  const [c, setC] = useState({ name: '', street: '', postalCode: '', city: '', region: '', firstFiscalYear: String(year) });
  const [a, setA] = useState({ firstName: '', lastName: '', shortcode: '', email: '', password: '', repeat: '' });
  const [setupToken, setSetupToken] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const setup = useMutation({
    mutationFn: () =>
      api('/setup', {
        method: 'POST',
        body: {
          setupToken,
          company: { ...c, street: c.street || null, postalCode: c.postalCode || null, city: c.city || null, firstFiscalYear: Number(c.firstFiscalYear) },
          admin: { firstName: a.firstName, lastName: a.lastName, shortcode: a.shortcode, email: a.email, password: a.password },
        },
      }),
    onSuccess: async () => {
      qc.clear();
      await qc.fetchQuery(meQuery);
      onDone();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (a.password.length < PASSWORD_MIN) return setLocalError(`Das Passwort braucht mindestens ${PASSWORD_MIN} Zeichen.`);
    if (a.password !== a.repeat) return setLocalError('Die beiden Passwörter stimmen nicht überein.');
    setup.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-6">
      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Firma</h3>
        <Field label="Name der Firma">{(id) => <Input id={id} required value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} />}</Field>
        <Field label="Straße und Hausnummer">{(id) => <Input id={id} value={c.street} onChange={(e) => setC({ ...c, street: e.target.value })} />}</Field>
        <div className="grid grid-cols-[8rem_1fr] gap-3">
          <Field label="PLZ">{(id) => <Input id={id} className="num" value={c.postalCode} onChange={(e) => setC({ ...c, postalCode: e.target.value })} />}</Field>
          <Field label="Ort">{(id) => <Input id={id} value={c.city} onChange={(e) => setC({ ...c, city: e.target.value })} />}</Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Bundesland" hint="für die Feiertage">
            {(id) => (
              <Select id={id} required value={c.region} onChange={(e) => setC({ ...c, region: e.target.value })}>
                <option value="">Bitte wählen …</option>
                {(HOLIDAY_REGIONS.DE ?? []).map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Erstes Wirtschaftsjahr" hint="später nicht mehr änderbar">
            {(id) => (
              <Input id={id} className="num" inputMode="numeric" required value={c.firstFiscalYear} onChange={(e) => setC({ ...c, firstFiscalYear: e.target.value })} />
            )}
          </Field>
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Erster Zugang (Geschäftsführung)</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Vorname">{(id) => <Input id={id} required autoComplete="given-name" value={a.firstName} onChange={(e) => setA({ ...a, firstName: e.target.value })} />}</Field>
          <Field label="Nachname">{(id) => <Input id={id} required autoComplete="family-name" value={a.lastName} onChange={(e) => setA({ ...a, lastName: e.target.value })} />}</Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
          <Field label="Kürzel">
            {(id) => <Input id={id} required className="num" maxLength={20} value={a.shortcode} onChange={(e) => setA({ ...a, shortcode: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} />}
          </Field>
          <Field label="E-Mail">{(id) => <Input id={id} required type="email" autoComplete="email" value={a.email} onChange={(e) => setA({ ...a, email: e.target.value })} />}</Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Passwort" hint={`mindestens ${PASSWORD_MIN} Zeichen`}>
            {(id) => <Input id={id} required type="password" autoComplete="new-password" value={a.password} onChange={(e) => setA({ ...a, password: e.target.value })} />}
          </Field>
          <Field label="Passwort wiederholen">
            {(id) => <Input id={id} required type="password" autoComplete="new-password" value={a.repeat} onChange={(e) => setA({ ...a, repeat: e.target.value })} />}
          </Field>
        </div>
      </section>

      <section className="space-y-3">
        <Field label="Einrichtungscode" hint="steht in der Server-Konfiguration (SETUP_TOKEN)">
          {(id) => <Input id={id} required type="password" autoComplete="off" value={setupToken} onChange={(e) => setSetupToken(e.target.value)} />}
        </Field>
      </section>

      {localError ? <p role="alert" className="text-sm text-destructive">{localError}</p> : <FormError error={setup.error} />}
      <Button type="submit" className="w-full" disabled={setup.isPending}>
        {setup.isPending ? 'Einrichten …' : 'Firma einrichten und anmelden'}
      </Button>
      <p className="text-xs text-muted-foreground">
        Danach unter Stammdaten Niederlassungen, Teams und Mitarbeiter anlegen, unter Mitarbeiter → Login Zugänge vergeben und unter
        Einstellungen → Rollen und Rechte weitere Rollen zuweisen.
      </p>
    </form>
  );
}
