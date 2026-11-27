import { describe, expect, it } from 'vitest';
import { PERMISSION_CODES } from '../authz/permissions';
import {
  disabledModuleForApiPath,
  disabledPermissions,
  isNavEnabled,
  isProjectTabEnabled,
  MODULE_IDS,
  MODULES,
  resolveModules,
} from './modules';

describe('MVP Modulkatalog (Zuschnitt 26.11.2026)', () => {
  it('liest die Einstellung PULSE_MODULES', () => {
    expect(resolveModules('mvp')).toEqual([]);
    expect(resolveModules('all')).toEqual(MODULE_IDS);
    expect(resolveModules('')).toEqual([]);
    expect(resolveModules(' travel , time ')).toEqual(['time', 'travel']);
    expect(() => resolveModules('time,hoai')).toThrow(/hoai/);
  });

  it('sperrt API-Pfade abgeschalteter Module, der Kern bleibt offen', () => {
    const mvp = resolveModules('mvp');
    expect(disabledModuleForApiPath('/time/month', mvp)).toBe('time');
    expect(disabledModuleForApiPath('/travel/reports/123', mvp)).toBe('travel');
    expect(disabledModuleForApiPath('/projects/:id/controlling', mvp)).toBe('controlling');
    expect(disabledModuleForApiPath('/projects/0193-abc/fees/apply', mvp)).toBe('fees');
    expect(disabledModuleForApiPath('/dunnings/1', mvp)).toBe('dunning');
    // Kern: Projekte, Rechnungen, Freigaben, Zähler, Ziele, Forecast, Quartalsplan
    for (const path of ['/projects', '/projects/:id', '/projects/:id/closing-check', '/projects/:id/forecast', '/invoices/1', '/settings/dunning', '/approvals', '/counters', '/targets/2026', '/dashboard', '/taskplan', '/absences']) {
      expect(disabledModuleForApiPath(path, mvp), path).toBeNull();
    }
    // Segmentgenau: /costs-lookups gehört zu Kosten, /time-xyz nicht zur Zeiterfassung
    expect(disabledModuleForApiPath('/costs-lookups', mvp)).toBe('costs');
    expect(disabledModuleForApiPath('/timeline', mvp)).toBeNull();
    expect(resolveModules('all').every((id) => disabledModuleForApiPath(MODULES[id].api[0] ?? '/x', resolveModules('all')) === null)).toBe(true);
  });

  it('lässt gemeinsam genutzte Pfade offen, solange ein Modul aktiv ist', () => {
    expect(disabledModuleForApiPath('/documents', [])).not.toBeNull();
    expect(disabledModuleForApiPath('/documents', ['travel'])).toBeNull();
    expect(disabledModuleForApiPath('/documents/1', ['subcontracts'])).toBeNull();
  });

  it('blendet Menüpunkte und Projekt-Reiter abgeschalteter Module aus', () => {
    expect(isNavEnabled('quartalsplan', [])).toBe(true);
    expect(isNavEnabled('forecast', [])).toBe(true);
    expect(isNavEnabled('zeiterfassung', [])).toBe(false);
    expect(isNavEnabled('zeiterfassung', ['time'])).toBe(true);
    expect(isProjectTabEnabled('phasen', [])).toBe(true);
    expect(isProjectTabEnabled('honorar', [])).toBe(false);
    expect(isProjectTabEnabled('foto', ['projectExtras'])).toBe(true);
  });

  it('nimmt Rechte abgeschalteter Module weg, Kernrechte nie', () => {
    const off = disabledPermissions([]);
    expect([...off].sort()).toEqual(
      ['closing.manage', 'closing.unlock', 'costs.book', 'invoice_in.approve', 'invoice_in.approve_large', 'subcontract.manage', 'time.correct', 'time.own', 'timesheet.approve', 'travel.approve', 'travel.manage'].sort(),
    );
    for (const core of ['absence.approve', 'invoice_out.approve', 'payments.manage', 'targets.edit', 'forecast.edit', 'taskplan.edit', 'users.manage'] as const) {
      expect(off.has(core)).toBe(false);
    }
    expect(disabledPermissions(MODULE_IDS).size).toBe(0);
    expect([...off].every((p) => PERMISSION_CODES.includes(p))).toBe(true);
  });

  it('jeder Menüpunkt und Reiter gehört höchstens zu einem Modul', () => {
    for (const key of ['nav', 'projectTabs'] as const) {
      const all = MODULE_IDS.flatMap((id) => MODULES[id][key] as readonly string[]);
      expect(new Set(all).size).toBe(all.length);
    }
  });
});
