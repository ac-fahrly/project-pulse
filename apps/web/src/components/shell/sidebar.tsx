/**
 * Seitenleiste (11.1): einklappbar (breit oder nur Symbole), aufklappbare Gruppen – immer nur eine offen –,
 * Zähler für offene Aufgaben, Menüpunkte je nach Rolle, Kontobereich oben mit Firmenwechsler, Nutzer und Version.
 */
import { Link, useRouterState } from '@tanstack/react-router';
import { ChevronDownIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, SearchIcon } from 'lucide-react';
import { Kbd } from '@/components/ui/basics';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/overlays';
import { CURRENT_PHASE, HOME, visibleGroups, type NavItem } from '@/lib/navigation';
import { enabledModules } from '@/lib/modules';
import { useMe } from '@/lib/session';
import { cn } from '@/lib/utils';
import { TenantSwitcher } from './tenant-switcher';

interface SidebarProps {
  collapsed: boolean;
  openGroup: string | null;
  onOpenGroup: (id: string | null) => void;
  onToggleCollapsed?: () => void;
  onOpenCommand: () => void;
  onNavigate?: () => void;
  /** Zähler für offene Aufgaben je Menüpunkt (z. B. Freigaben, ab Phase 4) */
  counters?: Record<string, number>;
}

function ItemLink({
  item,
  active,
  collapsed,
  count,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  count?: number;
  onNavigate?: () => void;
}) {
  const link = (
    <Link
      to={item.path}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-sidebar-foreground/80 outline-none transition-colors duration-[var(--motion-fast)] hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50',
        active && 'bg-accent font-medium text-foreground',
        collapsed && 'w-8 justify-center px-0',
      )}
    >
      <item.icon className="size-4 shrink-0" />
      {!collapsed && (
        <>
          <span className="flex-1 truncate">{item.title}</span>
          {item.phase > CURRENT_PHASE && <span className="text-xs text-muted-foreground/70">P{item.phase}</span>}
          {count ? <span className="num rounded bg-muted px-1.5 text-[11px] font-medium text-foreground">{count}</span> : null}
        </>
      )}
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{item.title}</TooltipContent>
    </Tooltip>
  );
}

export function Sidebar({ collapsed, openGroup, onOpenGroup, onToggleCollapsed, onOpenCommand, onNavigate, counters = {} }: SidebarProps) {
  const me = useMe();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const groups = visibleGroups(me.permissions, enabledModules(me));

  return (
    <nav aria-label="Hauptnavigation" className="flex h-full flex-col gap-2 bg-sidebar text-sidebar-foreground">
      <div className={cn('border-b border-sidebar-border p-2', collapsed && 'px-1.5')}>
        <TenantSwitcher collapsed={collapsed} />
      </div>

      <div className={cn('px-2', collapsed && 'flex justify-center px-1.5')}>
        <button
          type="button"
          onClick={onOpenCommand}
          className={cn(
            'flex h-8 w-full items-center gap-2 rounded-md border bg-card px-2 text-sm text-muted-foreground shadow-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50',
            collapsed && 'w-8 justify-center px-0',
          )}
          aria-label="Befehlssuche öffnen"
        >
          <SearchIcon className="size-4" />
          {!collapsed && (
            <>
              <span className="flex-1 text-left">Suchen …</span>
              <Kbd>⌘K</Kbd>
            </>
          )}
        </button>
      </div>

      <div className={cn('flex-1 space-y-0.5 overflow-y-auto px-2 pb-2', collapsed && 'flex flex-col items-center px-1.5')}>
        <ItemLink item={HOME} active={pathname === '/'} collapsed={collapsed} onNavigate={onNavigate} />

        {groups.map((group) => {
          const open = openGroup === group.id;
          const containsActive = group.items.some((i) => i.path === pathname);
          if (collapsed) {
            return (
              <DropdownMenu key={group.id}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger
                      className={cn(
                        'flex size-8 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50',
                        containsActive && 'bg-accent text-accent-foreground',
                      )}
                      aria-label={group.title}
                    >
                      <group.icon className="size-4" />
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent side="right">{group.title}</TooltipContent>
                </Tooltip>
                <DropdownMenuContent side="right" align="start">
                  <DropdownMenuLabel>{group.title}</DropdownMenuLabel>
                  {group.items.map((item) => (
                    <DropdownMenuItem key={item.id} asChild>
                      <Link to={item.path}>
                        <item.icon />
                        {item.title}
                      </Link>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            );
          }
          return (
            <div key={group.id} className="pt-1">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => onOpenGroup(open ? null : group.id)}
                className={cn(
                  'flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50',
                  containsActive && !open && 'text-primary',
                )}
              >
                <group.icon className="size-4 shrink-0" />
                <span className="flex-1 text-left">{group.title}</span>
                {!open && group.items.some((i) => counters[i.id]) && (
                  <span className="num rounded bg-muted px-1.5 text-[11px] font-medium text-foreground">{group.items.reduce((s, i) => s + (counters[i.id] ?? 0), 0)}</span>
                )}
                <ChevronDownIcon className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-180')} />
              </button>
              {open && (
                <div className="ml-4 mt-0.5 space-y-0.5 border-l border-sidebar-border pl-2">
                  {group.items.map((item) => (
                    <ItemLink
                      key={item.id}
                      item={item}
                      active={pathname === item.path}
                      collapsed={false}
                      count={counters[item.id]}
                      onNavigate={onNavigate}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {onToggleCollapsed && (
        <div className={cn('flex items-center border-t border-sidebar-border p-2', collapsed ? 'justify-center' : 'justify-between')}>
          {!collapsed && <span className="num px-1 text-xs text-muted-foreground">v{me.version}</span>}
          <button
            type="button"
            onClick={onToggleCollapsed}
            className="flex size-8 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
            aria-label={collapsed ? 'Seitenleiste ausklappen' : 'Seitenleiste einklappen'}
          >
            {collapsed ? <PanelLeftOpenIcon className="size-4" /> : <PanelLeftCloseIcon className="size-4" />}
          </button>
        </div>
      )}
    </nav>
  );
}
