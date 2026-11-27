/** Eigenes Passwort ändern (Passwort-Anmeldung, Betrieb ohne Demodaten). */
import { useState } from 'react';
import { Input } from '@/components/ui/basics';
import { Field } from '@/components/ui/form';
import { FormDialog } from '@/components/ui/form-dialog';
import { useApiMutation } from '@/lib/mutation';

export function PasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [d, setD] = useState({ currentPassword: '', newPassword: '', repeat: '' });
  const [localError, setLocalError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const change = useApiMutation(() => ({ path: '/me/password', method: 'PUT', body: { currentPassword: d.currentPassword, newPassword: d.newPassword } }), []);
  const close = (o: boolean) => {
    if (!o) {
      setD({ currentPassword: '', newPassword: '', repeat: '' });
      setLocalError(null);
      setDone(false);
      change.reset();
    }
    onOpenChange(o);
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={close}
      title="Passwort ändern"
      description={done ? 'Das neue Passwort gilt ab der nächsten Anmeldung.' : 'Mindestens 10 Zeichen.'}
      submitLabel={done ? 'Schließen' : 'Passwort ändern'}
      pending={change.isPending}
      error={localError ?? change.error}
      onSubmit={() => {
        if (done) return close(false);
        setLocalError(null);
        if (d.newPassword !== d.repeat) return setLocalError('Die beiden neuen Passwörter stimmen nicht überein.');
        change.mutate(undefined, { onSuccess: () => setDone(true) });
      }}
    >
      {!done && (
        <>
          <Field label="Bisheriges Passwort">
            {(id) => <Input id={id} type="password" autoComplete="current-password" required value={d.currentPassword} onChange={(e) => setD({ ...d, currentPassword: e.target.value })} />}
          </Field>
          <Field label="Neues Passwort">
            {(id) => <Input id={id} type="password" autoComplete="new-password" required value={d.newPassword} onChange={(e) => setD({ ...d, newPassword: e.target.value })} />}
          </Field>
          <Field label="Neues Passwort wiederholen">
            {(id) => <Input id={id} type="password" autoComplete="new-password" required value={d.repeat} onChange={(e) => setD({ ...d, repeat: e.target.value })} />}
          </Field>
        </>
      )}
    </FormDialog>
  );
}
