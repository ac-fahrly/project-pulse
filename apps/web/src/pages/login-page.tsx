/**
 * 11.1 Anmeldung: eigene Anmeldeseite. Lokal Dev-Login mit Auswahl des Nutzerkürzels; im Betrieb Kennung (Kürzel oder
 * E-Mail) und Passwort bzw. OIDC (1.5.2). Eine leere Installation zeigt stattdessen die Ersteinrichtung.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { LogInIcon } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from '@/components/ui/basics';
import { ApiError } from '@/lib/api';
import { authConfigQuery, meQuery, useLogin } from '@/lib/session';
import { cn } from '@/lib/utils';
import { SetupForm } from './setup-page';

const OIDC_ERRORS: Record<string, string> = {
  unbekannt: 'Dieses Konto ist in ProjectPulse nicht angelegt.',
  'keine-firma': 'Für dieses Konto ist keine Firma freigeschaltet.',
};

export function AuthCard({ title, description, children, wide }: { title: string; description: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <Card className={cn('w-full', wide ? 'max-w-xl' : 'max-w-sm')}>
        <CardHeader className="items-start gap-3 pb-4">
          <div className="flex items-center gap-2.5">
            <img src="/favicon.svg" alt="" className="size-8" />
            <span className="text-lg font-semibold tracking-tight">ProjectPulse</span>
          </div>
          <div>
            <CardTitle>{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
    </div>
  );
}

export function LoginPage() {
  const config = useQuery(authConfigQuery);
  const login = useLogin();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { redirect?: string; fehler?: string };
  const [shortcode, setShortcode] = useState('');
  const [identity, setIdentity] = useState('');
  const [password, setPassword] = useState('');
  const mode = config.data?.mode;

  const afterLogin = async () => {
    // 11.1 gespeicherte Ansicht: zuletzt geöffnete Seite wieder öffnen
    const me = queryClient.getQueryData(meQuery.queryKey);
    await navigate({ to: search.redirect ?? me?.preferences.lastRoute ?? '/', replace: true });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate(mode === 'password' ? { login: identity, password } : { shortcode, password }, { onSuccess: afterLogin });
  };

  const error =
    login.error instanceof ApiError ? login.error.message : login.error ? 'Anmeldung fehlgeschlagen.' : search.fehler ? OIDC_ERRORS[search.fehler] : null;

  if (mode === 'password' && config.data?.setupRequired) {
    return (
      <AuthCard title="Ersteinrichtung" description="Firma und ersten Zugang anlegen" wide>
        {config.data.setupEnabled ? (
          <SetupForm onDone={() => void navigate({ to: '/', replace: true })} />
        ) : (
          <p className="text-sm text-muted-foreground">
            Diese Installation ist noch leer. Für die Einrichtung im Browser in der Server-Konfiguration einen Einrichtungscode
            (<span className="num">SETUP_TOKEN</span>) setzen und den Server neu starten.
          </p>
        )}
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Anmelden" description="Controlling für Planungsbüros">
      {mode === 'oidc' ? (
        <div className="space-y-4">
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button className="w-full" asChild>
            <a href="/api/v1/auth/oidc/login">
              <LogInIcon />
              Mit Firmenkonto anmelden
            </a>
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {mode === 'password' ? (
            <div className="space-y-2">
              <Label htmlFor="login">Kürzel oder E-Mail</Label>
              <Input id="login" autoComplete="username" autoFocus value={identity} onChange={(e) => setIdentity(e.target.value)} aria-invalid={!!error} />
            </div>
          ) : (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Kürzel</legend>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Nutzerkürzel">
                {config.data?.users?.map((u) => (
                  <button
                    key={u.shortcode}
                    type="button"
                    role="radio"
                    aria-checked={shortcode === u.shortcode}
                    title={u.displayName}
                    onClick={() => setShortcode(u.shortcode)}
                    className={cn(
                      'num h-9 min-w-12 rounded-md border px-3 text-sm font-medium outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50',
                      shortcode === u.shortcode && 'border-primary bg-primary text-primary-foreground hover:bg-primary/90',
                    )}
                  >
                    {u.shortcode}
                  </button>
                ))}
              </div>
              {shortcode && <p className="text-xs text-muted-foreground">{config.data?.users?.find((u) => u.shortcode === shortcode)?.displayName}</p>}
            </fieldset>
          )}
          <div className="space-y-2">
            <Label htmlFor="password">Passwort</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={!!error}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={!(mode === 'password' ? identity : shortcode) || !password || login.isPending}>
            {login.isPending ? 'Anmelden …' : 'Anmelden'}
          </Button>
          {mode === 'dev' && <p className="text-xs text-muted-foreground">Lokale Entwicklung: Passwort „demo“.</p>}
          {mode === 'password' && <p className="text-xs text-muted-foreground">Passwort vergessen? Die Verwaltung setzt es unter Stammdaten → Mitarbeiter → Login neu.</p>}
        </form>
      )}
    </AuthCard>
  );
}
