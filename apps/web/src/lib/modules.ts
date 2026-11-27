/**
 * MVP-Zuschnitt (26.11.2026): aktive Module aus /me. Abgeschaltete Module verschwinden aus Menü, Reitern und
 * Abschnitten; die API sperrt ihre Pfade zusätzlich (404 `module_disabled`).
 */
import { MODULE_IDS, type ModuleId } from '@pulse/domain';
import type { Me } from './api';
import { useMe } from './session';

/** Ohne Angabe (ältere Demo-Snapshots) gelten alle Module. */
export function enabledModules(me: Pick<Me, 'modules'>): readonly ModuleId[] {
  return me.modules ?? MODULE_IDS;
}

export function useModules(): readonly ModuleId[] {
  return enabledModules(useMe());
}

export function useModule(id: ModuleId): boolean {
  return useModules().includes(id);
}
