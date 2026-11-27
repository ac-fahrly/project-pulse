/** 1.5.2 Firmenwechsler im Kontobereich der Seitenleiste; der Name der aktiven Firma ist immer sichtbar. */
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Building2Icon, CheckIcon, ChevronsUpDownIcon, KeyRoundIcon, LogOutIcon } from 'lucide-react';
import { useState } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/overlays';
import { authConfigQuery, useLogout, useMe, useSwitchTenant } from '@/lib/session';
import { PasswordDialog } from './password-dialog';
import { cn } from '@/lib/utils';

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter((w) => /^[A-ZÄÖÜ]/.test(w))
    .slice(0, 2)
    .map((w) => w[0])
    .join('');
}

export function TenantSwitcher({ collapsed }: { collapsed: boolean }) {
  const me = useMe();
  const switchTenant = useSwitchTenant();
  const logout = useLogout();
  const navigate = useNavigate();
  const active = me.tenants.find((t) => t.id === me.activeTenantId);
  const auth = useQuery(authConfigQuery);
  const [passwordOpen, setPasswordOpen] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            'flex w-full items-center gap-2.5 rounded-md p-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50',
            collapsed && 'justify-center',
          )}
          aria-label={`Aktive Firma: ${active?.name ?? ''}. Firma wechseln`}
          title={collapsed ? active?.name : undefined}
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground">
            {initials(active?.name ?? '?')}
          </span>
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold leading-tight">{active?.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {me.user.shortcode} · {me.user.displayName}
                </span>
              </span>
              <ChevronsUpDownIcon className="size-4 shrink-0 text-muted-foreground" />
            </>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side={collapsed ? 'right' : 'bottom'} className="w-64">
          <DropdownMenuLabel>Firma</DropdownMenuLabel>
          {me.tenants.map((t) => (
            <DropdownMenuItem
              key={t.id}
              disabled={switchTenant.isPending}
              onSelect={() => {
                if (t.id !== me.activeTenantId) {
                  switchTenant.mutate(t.id, {
                    onSuccess: () => void navigate({ to: '/' }),
                  });
                }
              }}
            >
              <Building2Icon />
              <span className="flex-1 truncate">{t.name}</span>
              {t.isDemo && <span className="text-xs text-muted-foreground">Demo</span>}
              {t.id === me.activeTenantId && <CheckIcon />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          {auth.data && auth.data.mode !== 'oidc' && (
            <DropdownMenuItem onSelect={() => setPasswordOpen(true)}>
              <KeyRoundIcon />
              Passwort ändern
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={async () => {
              await logout();
              await navigate({ to: '/anmelden' });
            }}
          >
            <LogOutIcon />
            Abmelden
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="font-normal">
            ProjectPulse <span className="num">v{me.version}</span>
          </DropdownMenuLabel>
        </DropdownMenuContent>
      </DropdownMenu>
      <PasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />
    </>
  );
}
