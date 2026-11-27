/**
 * App-Shell (11.1): drei Bereiche – Seitenleiste, Kopfzeile, Inhaltsbereich – plus Befehlssuche.
 * Keine Baumspalte, keine Symbolleiste, keine Fußzeile. Auf schmalen Bildschirmen wird die Seitenleiste zum Overlay.
 */
import { useQuery } from '@tanstack/react-query';
import { Outlet, useRouterState } from '@tanstack/react-router';
import { MenuIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, TooltipProvider } from '@/components/ui/overlays';
import { findItem, groupOf } from '@/lib/navigation';
import { q } from '@/lib/queries';
import { useMe, useSavePreferences } from '@/lib/session';
import { useModule } from '@/lib/modules';
import { qTaskCounters } from '@/pages/projekte/quartalsplan';
import { cn } from '@/lib/utils';
import { CommandPalette } from './command-palette';
import { HeaderActionsContext } from './header-actions';
import { Sidebar } from './sidebar';

export function AppShell() {
  const me = useMe();
  const savePrefs = useSavePreferences();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [commandOpen, setCommandOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [actionsEl, setActionsEl] = useState<HTMLDivElement | null>(null);
  const collapsed = me.preferences.sidebarCollapsed;
  const openGroup = me.preferences.sidebarOpenGroup;
  const item = findItem(pathname);
  const title = item?.title ?? 'Seite nicht gefunden';

  // Befehlssuche mit ⌘K / Strg+K
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setCommandOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Gespeicherte Ansicht: zuletzt geöffnete Seite merken; Gruppe der aktiven Seite aufklappen
  useEffect(() => {
    const patch: { lastRoute?: string; sidebarOpenGroup?: string } = {};
    if (item && pathname !== me.preferences.lastRoute) patch.lastRoute = pathname;
    const group = groupOf(pathname);
    if (group && group.id !== me.preferences.sidebarOpenGroup) patch.sidebarOpenGroup = group.id;
    if (Object.keys(patch).length > 0) savePrefs(patch);
    // nur bei Seitenwechsel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    document.title = `${title} · ProjectPulse`;
  }, [title]);

  // 11.1 Zähler für offene Aufgaben (Freigaben 6.1/6.2, Meldungen 9.3)
  const counters = useQuery({ ...q.counters, enabled: me.permissions.includes('timesheet.approve') || me.permissions.includes('absence.approve') });
  // 9.3 offene Meldungen an mich (Projektleiter; Teamleiter nach einer Woche ohne Reaktion)
  const controllingOn = useModule('controlling');
  const warnings = useQuery({ ...q.warningCount, enabled: controllingOn && me.permissions.includes('project.view') });
  // 7.1 offene Rechnungsfreigaben
  const invoiceApprovals = useQuery({ ...q.invoiceCount, enabled: me.permissions.includes('invoice_out.approve') });
  // 5.4.3 offene Freigaben von Eingangsrechnungen (Nachunternehmer)
  const incomingApprovals = useQuery({ ...q.incomingCount, enabled: me.permissions.includes('invoice_in.approve') || me.permissions.includes('invoice_in.approve_large') });
  // Quartalsplan: Fertigmeldungen an mich und offene Vermerke (Teamleiter, Projektleiter, GF)
  const taskCounters = useQuery({ ...qTaskCounters, enabled: me.permissions.includes('taskplan.edit') || me.permissions.includes('taskplan.approve') });
  const sidebarProps = {
    counters: { freigaben: counters.data?.freigaben ?? 0, meldungen: warnings.data?.mine ?? 0, rechnungen: invoiceApprovals.data?.approvals ?? 0, eingangsrechnungen: incomingApprovals.data?.approvals ?? 0, quartalsplan: (taskCounters.data?.approvals ?? 0) + (taskCounters.data?.notes ?? 0) },
    openGroup,
    onOpenGroup: (id: string | null) => savePrefs({ sidebarOpenGroup: id }),
    onOpenCommand: () => {
      setMobileOpen(false);
      setCommandOpen(true);
    },
  };

  return (
    <TooltipProvider delayDuration={300}>
      <div className="flex h-dvh overflow-hidden print:block print:h-auto print:overflow-visible">
        <aside
          className={cn(
            'hidden shrink-0 border-r border-sidebar-border transition-[width] duration-150 md:block print:hidden',
            collapsed ? 'w-14' : 'w-64',
          )}
        >
          <Sidebar
            {...sidebarProps}
            collapsed={collapsed}
            onToggleCollapsed={() => savePrefs({ sidebarCollapsed: !collapsed })}
          />
        </aside>

        <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
          <DialogContent side="left" className="p-0">
            <DialogTitle className="sr-only">Navigation</DialogTitle>
            <DialogDescription className="sr-only">Hauptnavigation</DialogDescription>
            <Sidebar {...sidebarProps} collapsed={false} onNavigate={() => setMobileOpen(false)} />
          </DialogContent>
        </Dialog>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-background px-4 md:px-6 print:hidden">
            <Button variant="ghost" size="icon-sm" className="md:hidden" onClick={() => setMobileOpen(true)} aria-label="Navigation öffnen">
              <MenuIcon />
            </Button>
            <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{title}</h1>
            <div ref={setActionsEl} className="flex items-center gap-2" />
          </header>
          <main className="min-h-0 flex-1 overflow-y-auto print:overflow-visible">
            <HeaderActionsContext.Provider value={actionsEl}>
              <Outlet />
            </HeaderActionsContext.Provider>
          </main>
        </div>
      </div>
      <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
    </TooltipProvider>
  );
}
