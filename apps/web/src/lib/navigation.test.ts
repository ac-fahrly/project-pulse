import { disabledPermissions, MODULE_IDS, MODULES, MVP_MODULES, PERMISSION_CODES, SYSTEM_ROLES } from '@pulse/domain';
import { describe, expect, it } from 'vitest';
import { ALL_ITEMS, NAV_GROUPS, visibleGroups } from './navigation';

const perms = (key: string) => [...SYSTEM_ROLES.find((r) => r.key === key)!.permissions];

describe('11.1 Seitenleiste: Menüpunkte je nach Rolle (1.4)', () => {
  it('Geschäftsführung sieht alle Gruppen', () => {
    expect(visibleGroups(PERMISSION_CODES).map((g) => g.id)).toEqual(NAV_GROUPS.map((g) => g.id));
  });

  it('Mitarbeiter sieht nur Quartalsplan (Leseansicht), Erfassung (mit Reisekosten 6.4) und Organisation', () => {
    const groups = visibleGroups(perms('employee'));
    expect(groups.map((g) => g.id)).toEqual(['projekte', 'erfassung', 'stammdaten']);
    expect(groups.find((g) => g.id === 'projekte')!.items.map((i) => i.id)).toEqual(['quartalsplan']);
    expect(groups.find((g) => g.id === 'stammdaten')!.items.map((i) => i.id)).toEqual(['organisation']);
    expect(groups.find((g) => g.id === 'erfassung')!.items.map((i) => i.id)).toEqual(['zeiterfassung', 'abwesenheiten', 'reisekosten', 'arbeitszeit']);
  });

  it('Teamleiter sieht Freigaben und Zielkontrolle, aber keine Einstellungen', () => {
    const ids = visibleGroups(perms('team_lead')).flatMap((g) => g.items.map((i) => i.id));
    expect(ids).toContain('freigaben');
    expect(ids).toContain('zielkontrolle');
    expect(ids).not.toContain('rollen');
  });

  it('Pfade sind eindeutig und jeder Menüpunkt nennt sein Kapitel', () => {
    const paths = ALL_ITEMS.map((i) => i.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(ALL_ITEMS.every((i) => /^\d+(\.\d+)*$/.test(i.chapter))).toBe(true);
  });
});

describe('MVP Zuschnitt (26.11.2026): Menü nur mit aktiven Modulen', () => {
  // wie /me: Rechte abgeschalteter Module gelten nicht
  const mvpPerms = (codes: readonly (typeof PERMISSION_CODES)[number][]) => codes.filter((p) => !disabledPermissions(MVP_MODULES).has(p));
  const mvpIds = (codes: readonly (typeof PERMISSION_CODES)[number][]) => visibleGroups(mvpPerms(codes), MVP_MODULES).flatMap((g) => g.items.map((i) => i.id));

  it('Geschäftsführung sieht genau den MVP-Kern', () => {
    expect(visibleGroups(mvpPerms(PERMISSION_CODES), MVP_MODULES).map((g) => g.id)).toEqual(['ziele', 'projekte', 'erfassung', 'abrechnung', 'auswertung', 'stammdaten', 'einstellungen']);
    expect(mvpIds(PERMISSION_CODES)).toEqual([
      'zielkontrolle', 'jahresziele',
      'quartalsplan', 'projektliste', 'forecast',
      'abwesenheiten', 'freigaben',
      'rechnungen', 'offene-posten',
      'dashboard',
      'organisation', 'mitarbeiter', 'adressen',
      'rollen', 'einrichtung',
    ]);
  });

  it('Mitarbeiter sieht Quartalsplan, Abwesenheiten und Organisation', () => {
    expect(mvpIds(perms('employee'))).toEqual(['quartalsplan', 'abwesenheiten', 'organisation']);
  });

  it('mit allen Modulen bleibt das Menü unverändert', () => {
    expect(visibleGroups(PERMISSION_CODES, MODULE_IDS)).toEqual(visibleGroups(PERMISSION_CODES));
  });

  it('jeder Menüpunkt im Modulkatalog existiert', () => {
    const ids = new Set(ALL_ITEMS.map((i) => i.id));
    for (const m of MODULE_IDS) for (const nav of MODULES[m].nav) expect(ids.has(nav), `${m}: ${nav}`).toBe(true);
  });
});
