/**
 * Anlage eines Mandanten mit Grundausstattung (1.1, 1.2, 1.4, 11.2):
 * oberste Organisationseinheit (= Firma), vorbelegte Rollen, Optionen, erstes Wirtschaftsjahr, Module.
 * Wird vom Seed (Demo-Mandant) und später vom Einrichtungsassistenten genutzt.
 * Muss mit gesetztem Mandantenkontext oder als pulse_owner laufen.
 */
import { DEFAULT_DUNNING_LEVELS, DOMESTIC_TRAVEL_RATE, RULE_SET_SCAFFOLD, SYSTEM_ROLES, type SystemRoleKey } from '@pulse/domain';
import { and, eq, sql } from 'drizzle-orm';
import type { Db, Tx } from './client';
import { SYSTEM_PROJECTS } from './services/generated';
import {
  feeRuleProfile,
  feeRuleSet,
  baseInterestRate,
  dunningLevel,
  interestBaseRate,
  absenceType,
  costType,
  costTypeTemplate,
  employeeCategory,
  fiscalYear,
  moduleActivation,
  orgUnit,
  phaseTemplate,
  phaseTemplateItem,
  project,
  role,
  rolePermission,
  tenant,
  tenantOptions,
  travelRate,
  tenantProfile,
  workTimeStandard,
} from './schema/index';

/** 2.1.1 Vorbelegte Kategorien. */
export const SYSTEM_CATEGORIES = [
  { systemKey: 'operative', name: 'Operativ', countsAs: 'operative', isFreelancer: false },
  { systemKey: 'overhead', name: 'Overhead', countsAs: 'overhead', isFreelancer: false },
  { systemKey: 'freelancer', name: 'Freier Mitarbeiter', countsAs: 'none', isFreelancer: true },
] as const;

/**
 * 2.2 Kostenrahmen nach PeP-7 in den Mandanten übernehmen bzw. abgleichen: fehlende Kostenarten der Vorlage
 * anlegen, Name und Schalter aus der Vorlage übernehmen. Eigene Unterkonten bleiben unberührt.
 */
export async function syncCostTypes(tx: Tx | Db, tenantId: string): Promise<void> {
  const templates = await tx.select().from(costTypeTemplate).orderBy(costTypeTemplate.number);
  const existing = await tx.select().from(costType).where(eq(costType.tenantId, tenantId));
  const idByNumber = new Map(existing.filter((c) => c.templateNumber !== null).map((c) => [c.templateNumber!, c.id]));
  for (const t of templates) {
    const values = {
      name: t.name,
      kpiType: t.kpiType,
      isImputed: t.isImputed,
      isPassThrough: t.isPassThrough,
      excludedFromRate: t.excludedFromRate,
      parentId: t.parentNumber !== null ? (idByNumber.get(t.parentNumber) ?? null) : null,
    };
    const id = idByNumber.get(t.number);
    if (id) {
      await tx.update(costType).set(values).where(and(eq(costType.tenantId, tenantId), eq(costType.id, id)));
    } else {
      const [row] = await tx
        .insert(costType)
        .values({ tenantId, templateNumber: t.number, number: t.number, ...values })
        .returning({ id: costType.id });
      idByNumber.set(t.number, row!.id);
    }
  }
}

/** 6.2 Vorbelegte Abwesenheitsarten; Krankheit und „Kind krank“ ohne Genehmigung. */
export const SYSTEM_ABSENCE_TYPES = [
  { systemKey: 'vacation', name: 'Urlaub', kind: 'vacation', requiresApproval: true },
  { systemKey: 'sick', name: 'Krankheit', kind: 'sick', requiresApproval: false },
  { systemKey: 'training', name: 'Fortbildung', kind: 'training', requiresApproval: true },
  { systemKey: 'special_leave', name: 'Sonderurlaub', kind: 'special_leave', requiresApproval: true },
  { systemKey: 'overtime_compensation', name: 'Überstundenausgleich', kind: 'overtime_compensation', requiresApproval: true },
  { systemKey: 'child_sick', name: 'Kind krank', kind: 'child_sick', requiresApproval: false },
] as const;

/**
 * 6.1/6.2 Sonderprojekte (Gemeinzeit, Überstundenausgleich, Kind krank) und Abwesenheitsarten anlegen,
 * falls sie fehlen – für neue und bestehende Mandanten.
 */
export async function ensureTimeSystemData(db: Tx | Db, tenantId: string): Promise<void> {
  const projects = await db.select({ kind: project.systemKind }).from(project).where(eq(project.tenantId, tenantId));
  for (const sp of SYSTEM_PROJECTS) {
    if (projects.some((p) => p.kind === sp.kind)) continue;
    await db.insert(project).values({
      tenantId,
      number: sp.number,
      name: sp.name,
      systemKind: sp.kind,
      isOverheadProject: true,
      status: 'in_progress',
      profitMarginPct: '0',
    });
  }
  const types = await db.select({ key: absenceType.systemKey }).from(absenceType).where(eq(absenceType.tenantId, tenantId));
  for (const t of SYSTEM_ABSENCE_TYPES) {
    if (types.some((x) => x.key === t.systemKey)) continue;
    await db.insert(absenceType).values({ tenantId, ...t });
  }
}

/** 5.1.1 Leistungsphasen nach HOAI 2021 (Gebäude, § 34) mit Honoraranteilen in % als Vorschlag. */
export const HOAI_BUILDING_PHASES = [
  { code: 'LP1', name: 'Grundlagenermittlung', share: '2' },
  { code: 'LP2', name: 'Vorplanung', share: '7' },
  { code: 'LP3', name: 'Entwurfsplanung', share: '15' },
  { code: 'LP4', name: 'Genehmigungsplanung', share: '3' },
  { code: 'LP5', name: 'Ausführungsplanung', share: '25' },
  { code: 'LP6', name: 'Vorbereitung der Vergabe', share: '10' },
  { code: 'LP7', name: 'Mitwirkung bei der Vergabe', share: '4' },
  { code: 'LP8', name: 'Objektüberwachung', share: '32' },
  { code: 'LP9', name: 'Objektbetreuung', share: '2' },
] as const;

/** 5.1.1 Vorgegebene Phasenvorlagen eines neuen Mandanten. */
export async function createDefaultPhaseTemplates(tx: Tx, tenantId: string): Promise<void> {
  const [hoai] = await tx.insert(phaseTemplate).values({ tenantId, name: 'Leistungsphasen Gebäude (HOAI 2021)' }).returning({ id: phaseTemplate.id });
  await tx.insert(phaseTemplateItem).values(
    HOAI_BUILDING_PHASES.map((p, i) => ({ tenantId, templateId: hoai!.id, sort: i + 1, code: p.code, name: p.name, feeSharePct: p.share })),
  );
  const [internal] = await tx.insert(phaseTemplate).values({ tenantId, name: 'Internes Projekt' }).returning({ id: phaseTemplate.id });
  await tx.insert(phaseTemplateItem).values(
    ['Organisation', 'Fortbildung', 'Akquise', 'Sonstiges'].map((name, i) => ({ tenantId, templateId: internal!.id, sort: i + 1, name })),
  );
}

/**
 * 1.4 Vorbelegte Rollen um neu eingeführte Einzelrechte ergänzen (z. B. „Zielmarge festlegen“ ab Phase 3).
 * Entfernt nichts – vom Mandanten angepasste Rollen bleiben erhalten.
 */
export async function syncSystemRoles(db: Tx | Db, tenantId: string): Promise<void> {
  let roles = await db.select().from(role).where(eq(role.tenantId, tenantId));
  // neu eingeführte vorbelegte Rollen anlegen (z. B. „Verwaltung“ ab Phase 3)
  for (const def of SYSTEM_ROLES) {
    if (!roles.some((r) => r.systemKey === def.key)) {
      await db.insert(role).values({ tenantId, name: def.name, systemKey: def.key, defaultScopeType: def.defaultScope }).onConflictDoNothing();
    }
  }
  roles = await db.select().from(role).where(eq(role.tenantId, tenantId));
  const existing = await db.select().from(rolePermission).where(eq(rolePermission.tenantId, tenantId));
  for (const def of SYSTEM_ROLES) {
    const r = roles.find((x) => x.systemKey === def.key);
    if (!r) continue;
    const missing = def.permissions.filter((code) => !existing.some((e) => e.roleId === r.id && e.permissionCode === code));
    if (missing.length > 0) await db.insert(rolePermission).values(missing.map((permissionCode) => ({ tenantId, roleId: r.id, permissionCode })));
  }
}

/**
 * 2.4 Weitere Regelwerke des Honorarmoduls (Stufe 2b): fehlende vorbelegte Regelwerke mit ihrem Gerüst anlegen (Namen,
 * Bezugsgröße, Phasenbezeichnungen; ohne Werte, „bitte prüfen“). Vorhandene bleiben unverändert – das Büro pflegt sie.
 */
export async function ensureFeeRuleSets(db: Tx | Db, tenantId: string): Promise<void> {
  const existing = await db.select({ key: feeRuleSet.builtinKey }).from(feeRuleSet).where(eq(feeRuleSet.tenantId, tenantId));
  for (const [i, def] of RULE_SET_SCAFFOLD.entries()) {
    if (existing.some((e) => e.key === def.key)) continue;
    const [rs] = await db
      .insert(feeRuleSet)
      .values({ tenantId, builtinKey: def.key, name: def.name, note: def.note, hoaiProfile: def.hoaiProfile, sort: i + 1 })
      .onConflictDoNothing()
      .returning({ id: feeRuleSet.id });
    if (!rs) continue;
    for (const [j, p] of def.profiles.entries()) {
      await db
        .insert(feeRuleProfile)
        .values({ tenantId, ruleSetId: rs.id, key: p.key, section: p.section, name: p.name, unit: p.unit, unitLabel: p.unitLabel, zones: p.zones, costKgs: p.costKgs, phases: p.phases, rows: [], unchecked: true, sort: j + 1 })
        .onConflictDoNothing();
    }
  }
}

/** 6.4/2.4 Länderliste Reisekosten: Inlandssätze vorbelegen („bitte prüfen“), wenn für DE noch keine Zeile existiert. */
export async function ensureTravelRates(db: Tx | Db, tenantId: string): Promise<void> {
  const r = DOMESTIC_TRAVEL_RATE;
  await db
    .insert(travelRate)
    .values({ tenantId, country: r.country, validFrom: r.validFrom, fullDayCents: r.fullDayCents, partialDayCents: r.partialDayCents, overnightCents: r.overnightCents, checked: false })
    .onConflictDoNothing();
}

export const MODULES = ['fee_calc', 'resource_planning', 'e_invoice', 'travel', 'subcontractor', 'group'] as const;

export interface NewTenant {
  name: string;
  country: string;
  region: string | null;
  firstFiscalYear: number;
  isDemo?: boolean;
  city?: string;
}

export interface CreatedTenant {
  tenantId: string;
  rootOrgUnitId: string;
  roleIds: Record<SystemRoleKey, string>;
}

export async function createTenant(tx: Tx, input: NewTenant): Promise<CreatedTenant> {
  const [t] = await tx
    .insert(tenant)
    .values({
      name: input.name,
      country: input.country,
      region: input.region,
      firstFiscalYear: input.firstFiscalYear,
      isDemo: input.isDemo ?? false,
    })
    .returning({ id: tenant.id });
  return initTenant(tx, t!.id, input);
}

/**
 * Grundausstattung eines bereits angelegten Mandanten (Organisation, Rollen, Optionen, Vorlagen).
 * Läuft auch als pulse_app, z. B. bei der Ersteinrichtung nach `pulse_create_first_tenant()`.
 */
export async function initTenant(tx: Tx, tenantId: string, input: NewTenant): Promise<CreatedTenant> {
  // Für die folgenden Zeilen den Mandantenkontext setzen (wirkt auch, wenn als pulse_app ausgeführt).
  await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);

  const [root] = await tx
    .insert(orgUnit)
    .values({ tenantId, name: input.name, city: input.city ?? null, country: input.country })
    .returning({ id: orgUnit.id });

  const roleIds = {} as Record<SystemRoleKey, string>;
  for (const def of SYSTEM_ROLES) {
    const [r] = await tx
      .insert(role)
      .values({ tenantId, name: def.name, systemKey: def.key, defaultScopeType: def.defaultScope })
      .returning({ id: role.id });
    roleIds[def.key] = r!.id;
    await tx
      .insert(rolePermission)
      .values(def.permissions.map((permissionCode) => ({ tenantId, roleId: r!.id, permissionCode })));
  }

  await tx.insert(tenantOptions).values({ tenantId });
  // 7.4 Vorschlag der Mahnstufen
  await tx.insert(dunningLevel).values(DEFAULT_DUNNING_LEVELS.map((l) => ({ tenantId, ...l })));
  // 7.4 Basiszinssatz: Startwerte aus der zentralen Vorlage; danach pflegt die Verwaltung jedes Halbjahr
  const rates = await tx.select().from(baseInterestRate);
  if (rates.length) await tx.insert(interestBaseRate).values(rates.map((r) => ({ tenantId, validFrom: r.validFrom, ratePct: r.ratePct })));
  await tx.insert(tenantProfile).values({ tenantId, city: input.city ?? null });
  await tx.insert(workTimeStandard).values({ tenantId, validFrom: `${input.firstFiscalYear}-01-01`, weeklyMinutes: 2400 });
  await tx.insert(employeeCategory).values(SYSTEM_CATEGORIES.map((c) => ({ tenantId, ...c })));
  await syncCostTypes(tx, tenantId);
  await createDefaultPhaseTemplates(tx, tenantId);
  await ensureTimeSystemData(tx, tenantId);
  await ensureFeeRuleSets(tx, tenantId);
  await ensureTravelRates(tx, tenantId);
  await tx.insert(fiscalYear).values({ tenantId, year: input.firstFiscalYear });
  await tx.insert(moduleActivation).values(MODULES.map((module) => ({ tenantId, module, active: false })));

  return { tenantId, rootOrgUnitId: root!.id, roleIds };
}
