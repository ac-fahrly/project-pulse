/** Befehlssuche ⌘K (11.1): Seiten anspringen, Hell-/Dunkelmodus umschalten, Firma wechseln, abmelden. */
import { useNavigate } from '@tanstack/react-router';
import {
  Building2Icon,
  CalendarOffIcon,
  ClockIcon,
  FileSignatureIcon,
  FolderPlusIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  PlaneIcon,
  ReceiptIcon,
  SunIcon,
} from 'lucide-react';
import type { PermissionCode } from '@pulse/domain';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/overlays';
import type { Theme } from '@/lib/api';
import { HOME, visibleGroups } from '@/lib/navigation';
import { enabledModules } from '@/lib/modules';
import { useLogout, useMe, useSavePreferences, useSwitchTenant } from '@/lib/session';
import { applyTheme, resolveDark } from '@/lib/theme';

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const me = useMe();
  const navigate = useNavigate();
  const logout = useLogout();
  const savePrefs = useSavePreferences();
  const switchTenant = useSwitchTenant();
  const groups = visibleGroups(me.permissions, enabledModules(me));

  const run = (fn: () => void | Promise<void>) => {
    onOpenChange(false);
    void fn();
  };
  const setTheme = (theme: Theme) => {
    applyTheme(theme);
    savePrefs({ theme });
  };
  const isDark = resolveDark(me.preferences.theme);

  // ⌘K-Verben (siehe docs/design.md › Prinzipien 3). Verben springen zur Zielseite.
  type Verb = { id: string; label: string; icon: typeof FolderPlusIcon; path: string; perm: PermissionCode | null };
  const allVerbs: Verb[] = [
    { id: 'project-create', label: 'Projekt anlegen', icon: FolderPlusIcon, path: '/projekte', perm: 'project.create' },
    { id: 'invoice-create', label: 'Rechnung erstellen', icon: ReceiptIcon, path: '/abrechnung/rechnungen', perm: 'invoice_out.create' },
    { id: 'offer-create', label: 'Angebot erstellen', icon: FileSignatureIcon, path: '/projekte/angebote', perm: 'fee.view' },
    { id: 'time-entry', label: 'Zeit erfassen', icon: ClockIcon, path: '/erfassung/zeiten', perm: 'time.own' },
    { id: 'absence-request', label: 'Abwesenheit beantragen', icon: CalendarOffIcon, path: '/erfassung/abwesenheiten', perm: null },
    { id: 'travel-create', label: 'Reisekosten erfassen', icon: PlaneIcon, path: '/erfassung/reisekosten', perm: 'time.own' },
  ];
  const verbs = allVerbs.filter((v) => v.perm === null || me.permissions.includes(v.perm));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="overflow-hidden p-0">
        <DialogTitle className="sr-only">Befehlssuche</DialogTitle>
        <DialogDescription className="sr-only">Seiten anspringen oder Befehle ausführen</DialogDescription>
        <Command loop>
          <CommandInput placeholder="Seite oder Befehl suchen …" />
          <CommandList>
            <CommandEmpty>Nichts gefunden.</CommandEmpty>
            {verbs.length > 0 && (
              <CommandGroup heading="Aktionen">
                {verbs.map((v) => (
                  <CommandItem key={v.id} value={v.label} onSelect={() => run(() => navigate({ to: v.path }))}>
                    <v.icon />
                    {v.label}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            <CommandGroup heading="Seiten">
              <CommandItem value={HOME.title} onSelect={() => run(() => navigate({ to: HOME.path }))}>
                <HOME.icon />
                {HOME.title}
              </CommandItem>
              {groups.flatMap((g) =>
                g.items.map((item) => (
                  <CommandItem
                    key={item.id}
                    value={`${g.title} ${item.title}`}
                    onSelect={() => run(() => navigate({ to: item.path }))}
                  >
                    <item.icon />
                    <span className="flex-1">{item.title}</span>
                    <span className="text-xs text-muted-foreground">{g.title}</span>
                  </CommandItem>
                )),
              )}
            </CommandGroup>
            <CommandGroup heading="Darstellung">
              <CommandItem value="Dunkelmodus Hellmodus umschalten Theme" onSelect={() => run(() => setTheme(isDark ? 'light' : 'dark'))}>
                {isDark ? <SunIcon /> : <MoonIcon />}
                {isDark ? 'Hellmodus einschalten' : 'Dunkelmodus einschalten'}
              </CommandItem>
              <CommandItem value="Darstellung wie System" onSelect={() => run(() => setTheme('system'))}>
                <MonitorIcon />
                Darstellung wie System
              </CommandItem>
            </CommandGroup>
            {me.tenants.length > 1 && (
              <CommandGroup heading="Firma wechseln">
                {me.tenants
                  .filter((t) => t.id !== me.activeTenantId)
                  .map((t) => (
                    <CommandItem
                      key={t.id}
                      value={`Firma wechseln ${t.name}`}
                      onSelect={() => run(() => switchTenant.mutate(t.id, { onSuccess: () => void navigate({ to: '/' }) }))}
                    >
                      <Building2Icon />
                      {t.name}
                    </CommandItem>
                  ))}
              </CommandGroup>
            )}
            <CommandGroup heading="Konto">
              <CommandItem
                value="Abmelden Logout"
                onSelect={() =>
                  run(async () => {
                    await logout();
                    await navigate({ to: '/anmelden' });
                  })
                }
              >
                <LogOutIcon />
                Abmelden
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
