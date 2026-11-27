/**
 * Phase 8 / Punkt 2: Honorarmodul (4.2) – Ansätze mit Honorarpositionen nach HOAI 2021 (alle Leistungsbilder inkl.
 * Anlage 1), Pauschal- und Zeithonorar; Kostenermittlung nach DIN 276 (4.2.2); Honorarzuordnung (5.1.2) über
 * `phase.fee_key`.
 */
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { auditColumns, pk } from './common';
import { employee } from './masterdata';
import { tenant } from './platform';
import { project } from './projects';

const tenantRef = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenant.id, { onDelete: 'cascade' });

/** 4.2.1 Ansatz: alles, was in eine gemeinsame Schlussrechnung gehört; ein USt-Satz je Ansatz. */
export const feeCalculation = pgTable(
  'fee_calculation',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    name: text('name').notNull(),
    basis: text('basis').notNull().default('hoai2021'),
    vatRatePct: numeric('vat_rate_pct', { precision: 5, scale: 2 }).notNull().default('19'),
    retentionPct: numeric('retention_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    /** 5.1.2: none = Honorar von Hand an den Phasen; auto = je Honorarposition eine Phase */
    mappingMode: text('mapping_mode').notNull().default('none'),
    distributeSurcharges: boolean('distribute_surcharges').notNull().default(true),
    sort: integer('sort').notNull().default(0),
    note: text('note'),
    /** 4.2.1 Rundung als eigene Position: auf Schritt (Cent, z. B. 1000 = 10 €) oder auf festen Nettobetrag */
    roundingStepCents: bigint('rounding_step_cents', { mode: 'number' }),
    roundingTargetCents: bigint('rounding_target_cents', { mode: 'number' }),
    /** 7.1 Sicherheitseinbehalt: none / cumulative (% Leistung brutto kumuliert) / invoice (% Rechnungsbetrag) / flat */
    retentionMode: text('retention_mode').notNull().default('none'),
    retentionFlatCents: bigint('retention_flat_cents', { mode: 'number' }).notNull().default(0),
    /** 4.3 Art: Hauptvertrag oder Nachtrag (eigene Nummer, eigener Status, eigene Rechnungsfolge) */
    kind: text('kind').notNull().default('main'),
    addendumNo: integer('addendum_no'),
    number: text('number'),
    reason: text('reason'),
    status: text('status'),
    offeredOn: date('offered_on'),
    acceptedOn: date('accepted_on'),
    /** 2.4 „Auftrag fest“: beim Beauftragen festgehaltene Katalogwerte (Tafeln, Teilleistungen, Regelwerk-Leistungsbilder) */
    catalogSnapshot: jsonb('catalog_snapshot'),
    /** 7.1 offene Beträge aus Vorrechnungen (inkl. unbezahlter durchlaufender Posten) in jeder Folgerechnung erneut ausweisen */
    carryOpenItems: boolean('carry_open_items').notNull().default(false),
    ...auditColumns(),
  },
  (t) => [
    unique('fee_calculation_tenant_id_uq').on(t.tenantId, t.id),
    unique('fee_calculation_addendum_no_uq').on(t.tenantId, t.projectId, t.addendumNo),
    check('fee_calculation_kind_ck', sql`${t.kind} in ('main','addendum')`),
    check(
      'fee_calculation_addendum_ck',
      sql`(${t.kind} = 'addendum') = (${t.addendumNo} is not null and ${t.number} is not null and ${t.status} is not null)`,
    ),
    check('fee_calculation_status_ck', sql`${t.status} is null or ${t.status} in ('draft','sent','commissioned','rejected','withdrawn')`),
    check('fee_calculation_reason_ck', sql`${t.reason} is null or ${t.reason} in ('planning_change','extension','time_extension','special_service','other')`),
    check('fee_calculation_retention_ck', sql`${t.retentionMode} in ('none','cumulative','invoice','flat') and ${t.retentionFlatCents} >= 0`),
    foreignKey({ name: 'fee_calculation_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }).onDelete('cascade'),
    check('fee_calculation_basis_ck', sql`${t.basis} in ('hoai2021','free')`),
    check('fee_calculation_mapping_ck', sql`${t.mappingMode} in ('none','auto')`),
    check('fee_calculation_pct_ck', sql`${t.vatRatePct} between 0 and 100 and ${t.retentionPct} between 0 and 100`),
  ],
);

/** 4.2.1 Honorarposition: HOAI-Leistungsbild, Pauschale, besondere Leistung, Zeithonorar oder Nebenkosten. */
export const feePosition = pgTable(
  'fee_position',
  {
    id: pk(),
    tenantId: tenantRef(),
    calculationId: uuid('calculation_id').notNull(),
    sort: integer('sort').notNull().default(0),
    kind: text('kind').notNull(),
    label: text('label'),
    profileKey: text('profile_key'),
    /** anrechenbare Kosten in Euro bzw. Fläche (ha) / Verrechnungseinheiten */
    basis: numeric('basis', { precision: 16, scale: 2 }),
    /** Herkunft der anrechenbaren Kosten: manual oder aus der Kostenermittlung (4.2.2) */
    basisSource: text('basis_source').notNull().default('manual'),
    zone: integer('zone'),
    ratePct: numeric('rate_pct', { precision: 6, scale: 2 }),
    /** vereinbarte Anteile je Leistungsphase [{lp, pct}] – null = Leistungsbild vollständig */
    phases: jsonb('phases'),
    surchargePct: numeric('surcharge_pct', { precision: 6, scale: 2 }),
    adjustPct: numeric('adjust_pct', { precision: 6, scale: 2 }),
    amountCents: bigint('amount_cents', { mode: 'number' }),
    hours: numeric('hours', { precision: 10, scale: 2 }),
    rateCents: bigint('rate_cents', { mode: 'number' }),
    pctOfFee: numeric('pct_of_fee', { precision: 6, scale: 2 }),
    /* Stufe 2a (Spec-Update 25.11.2026): Positionen gehören zu einem Leistungsbild (service_id) oder zum Ansatz */
    serviceId: uuid('service_id'),
    calc: text('calc'),
    pct: numeric('pct', { precision: 9, scale: 4 }),
    pctBasis: text('pct_basis'),
    qty: numeric('qty', { precision: 14, scale: 3 }),
    unit: text('unit'),
    unitPriceCents: bigint('unit_price_cents', { mode: 'number' }),
    optional: boolean('optional').notNull().default(false),
    /** Druckoption: print / no_detail / name_only / hidden (optional = nicht summiert über `optional`) */
    printMode: text('print_mode').notNull().default('print'),
    detailText: text('detail_text'),
    /* Rubriken eines Leistungsbilds (kind = hoai) */
    basisMode: text('basis_mode').notNull().default('manual'),
    costSourceId: uuid('cost_source_id'),
    /** Anrechenbarkeit je KG, Technik selbst geplant, mvB, Sonderregeln (Tragwerk, Verkehrsanlagen, TGA-Anlagengruppen), mvB-Assistent */
    costOptions: jsonb('cost_options'),
    zoneMode: text('zone_mode').notNull().default('free'),
    zonePoints: jsonb('zone_points'),
    objectRef: text('object_ref'),
    fixedBaseFeeCents: bigint('fixed_base_fee_cents', { mode: 'number' }),
    outsideMode: text('outside_mode').notNull().default('rift'),
    extraPhases: jsonb('extra_phases'),
    repairLph8Pct: numeric('repair_lph8_pct', { precision: 6, scale: 2 }),
    repetition: integer('repetition').notNull().default(0),
    successPct: numeric('success_pct', { precision: 6, scale: 2 }),
    tgaZones: jsonb('tga_zones'),
    textForm: boolean('text_form').notNull().default(false),
    /** Kürzel für die Zeiterfassung, gedruckter Berechnungshinweis, interne Bemerkung, im Beleg drucken */
    shortCode: text('short_code'),
    printNote: text('print_note'),
    internalNote: text('internal_note'),
    printService: boolean('print_service').notNull().default(true),
    ...auditColumns(),
  },
  (t) => [
    unique('fee_position_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'fee_position_calculation_fk', columns: [t.tenantId, t.calculationId], foreignColumns: [feeCalculation.tenantId, feeCalculation.id] }).onDelete('cascade'),
    index('fee_position_calc_idx').on(t.tenantId, t.calculationId),
    check('fee_position_kind_ck', sql`${t.kind} in ('hoai','flat','special','time','additional','surcharge','deduction','special_total')`),
    foreignKey({ name: 'fee_position_service_fk', columns: [t.tenantId, t.serviceId], foreignColumns: [t.tenantId, t.id] }).onDelete('cascade'),
    check('fee_position_calc_ck', sql`${t.calc} is null or ${t.calc} in ('pct','qty','flat')`),
    check('fee_position_print_ck', sql`${t.printMode} in ('print','no_detail','name_only','hidden')`),
    check('fee_position_zone_mode_ck', sql`${t.zoneMode} in ('free','points','object') and ${t.basisMode} in ('manual','costs') and ${t.outsideMode} in ('free','rift','extrapolate')`),
    check('fee_position_source_ck', sql`${t.basisSource} in ('manual','cost_estimate')`),
    check('fee_position_hoai_ck', sql`${t.kind} <> 'hoai' or (${t.profileKey} is not null and ${t.basis} is not null and ${t.zone} between 1 and 5 and ${t.ratePct} between 0 and 100)`),
  ],
);

/** 4.2.2 Kostenermittlung nach DIN 276 je Stand (Schätzung, Berechnung, Anschlag, Feststellung). */
export const costEstimate = pgTable(
  'cost_estimate',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    stage: text('stage').notNull(),
    date: date('date').notNull(),
    note: text('note'),
    /** DIN 276 Fassung (Entscheidung Stufe 2a: 2018) */
    dinVersion: text('din_version').notNull().default('2018'),
    ...auditColumns(),
  },
  (t) => [
    unique('cost_estimate_tenant_id_uq').on(t.tenantId, t.id),
    unique('cost_estimate_stage_uq').on(t.tenantId, t.projectId, t.stage),
    foreignKey({ name: 'cost_estimate_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }).onDelete('cascade'),
    check('cost_estimate_stage_ck', sql`${t.stage} in ('estimate','calculation','tender','final')`),
  ],
);

export const costEstimateLine = pgTable(
  'cost_estimate_line',
  {
    tenantId: tenantRef(),
    estimateId: uuid('estimate_id').notNull(),
    code: text('code').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** eigene Untergruppen (4. Ebene), Menge × Einheitspreis, mitzuverarbeitende Bausubstanz je KG */
    label: text('label'),
    qty: numeric('qty', { precision: 14, scale: 3 }),
    unit: text('unit'),
    unitPriceCents: bigint('unit_price_cents', { mode: 'number' }),
    mvbCents: bigint('mvb_cents', { mode: 'number' }).notNull().default(0),
  },
  (t) => [
    primaryKey({ name: 'cost_estimate_line_pk', columns: [t.tenantId, t.estimateId, t.code] }),
    foreignKey({ name: 'cost_estimate_line_estimate_fk', columns: [t.tenantId, t.estimateId], foreignColumns: [costEstimate.tenantId, costEstimate.id] }).onDelete('cascade'),
    check('cost_estimate_line_code_ck', sql`${t.code} ~ '^[1-8][0-9]{2}([.][0-9]{1,2})?$'`),
    check('cost_estimate_line_amount_ck', sql`${t.amountCents} >= 0`),
  ],
);

/* 2.4 Vorlagen und Kataloge des Honorarmoduls (Spec-Update 25.11.2026, Stufe 2b) ------------------------------- */

/**
 * Bürowerte statt der zentralen Vorlage: Honorartafel (`table`, Schlüssel = Tafel), erweiterte Tafel (`rift`, Schlüssel =
 * Leistungsbild) oder Teilleistungsbewertung (`teilleistungen`, Schlüssel = Leistungsbild). Zurücksetzen = Zeile löschen.
 */
export const feeCatalogOverride = pgTable(
  'fee_catalog_override',
  {
    id: pk(),
    tenantId: tenantRef(),
    kind: text('kind').notNull(),
    key: text('key').notNull(),
    data: jsonb('data').notNull(),
    ...auditColumns(),
  },
  (t) => [
    unique('fee_catalog_override_tenant_id_uq').on(t.tenantId, t.id),
    unique('fee_catalog_override_key_uq').on(t.tenantId, t.kind, t.key),
    check('fee_catalog_override_kind_ck', sql`${t.kind} in ('table','rift','teilleistungen')`),
  ],
);

/** Weiteres Regelwerk (AHO-Hefte, BDVI, VSB, AKBW, eigene); vorbelegte Regelwerke tragen `builtin_key`. */
export const feeRuleSet = pgTable(
  'fee_rule_set',
  {
    id: pk(),
    tenantId: tenantRef(),
    builtinKey: text('builtin_key'),
    name: text('name').notNull(),
    note: text('note'),
    /** entspricht einem HOAI-Leistungsbild (AHO Heft 3, 23) */
    hoaiProfile: text('hoai_profile'),
    sort: integer('sort').notNull().default(0),
    ...auditColumns(),
  },
  (t) => [unique('fee_rule_set_tenant_id_uq').on(t.tenantId, t.id), unique('fee_rule_set_builtin_uq').on(t.tenantId, t.builtinKey)],
);

/** Leistungsbild eines weiteren Regelwerks mit Phasen und Tafel (vom Büro gepflegt) */
export const feeRuleProfile = pgTable(
  'fee_rule_profile',
  {
    id: pk(),
    tenantId: tenantRef(),
    ruleSetId: uuid('rule_set_id').notNull(),
    /** Schlüssel in `fee_position.profile_key` (eindeutig je Mandant) */
    key: text('key').notNull(),
    section: text('section').notNull(),
    name: text('name').notNull(),
    unit: text('unit').notNull().default('eur'),
    unitLabel: text('unit_label'),
    zones: integer('zones').notNull().default(3),
    costKgs: jsonb('cost_kgs'),
    phases: jsonb('phases').notNull(),
    rows: jsonb('rows').notNull(),
    unchecked: boolean('unchecked').notNull().default(false),
    sort: integer('sort').notNull().default(0),
    ...auditColumns(),
  },
  (t) => [
    unique('fee_rule_profile_tenant_id_uq').on(t.tenantId, t.id),
    unique('fee_rule_profile_key_uq').on(t.tenantId, t.key),
    foreignKey({ name: 'fee_rule_profile_rule_set_fk', columns: [t.tenantId, t.ruleSetId], foreignColumns: [feeRuleSet.tenantId, feeRuleSet.id] }).onDelete('cascade'),
    check('fee_rule_profile_unit_ck', sql`${t.unit} in ('eur','ha','ve')`),
    check('fee_rule_profile_zones_ck', sql`${t.zones} between 1 and 5`),
  ],
);

/**
 * Eigene Leistungstext-Vorlage (Besondere Leistung, Zu-/Abschlag, Pauschal-, Zeithonorar, Nebenkosten); `parent_id` für
 * Hierarchien (z. B. „Machbarkeitsstudie“ mit Ingenieur- und Zeichnerstunden). Mitgelieferte Texte kommen aus dem Code.
 */
export const feeTextTemplate = pgTable(
  'fee_text_template',
  {
    id: pk(),
    tenantId: tenantRef(),
    parentId: uuid('parent_id'),
    category: text('category').notNull(),
    kind: text('kind').notNull(),
    label: text('label').notNull(),
    detailText: text('detail_text'),
    calc: text('calc').notNull().default('flat'),
    pct: numeric('pct', { precision: 9, scale: 4 }),
    pctBasis: text('pct_basis'),
    qty: numeric('qty', { precision: 14, scale: 3 }),
    unit: text('unit'),
    unitPriceCents: bigint('unit_price_cents', { mode: 'number' }),
    amountCents: bigint('amount_cents', { mode: 'number' }),
    /** Filter: Leistungsbilder (leer = alle) und Leistungsphasen (leer = alle) */
    profileKeys: jsonb('profile_keys'),
    lps: jsonb('lps'),
    sort: integer('sort').notNull().default(0),
    ...auditColumns(),
  },
  (t) => [
    unique('fee_text_template_tenant_id_uq').on(t.tenantId, t.id),
    foreignKey({ name: 'fee_text_template_parent_fk', columns: [t.tenantId, t.parentId], foreignColumns: [t.tenantId, t.id] }).onDelete('cascade'),
    check('fee_text_template_kind_ck', sql`${t.kind} in ('special','surcharge','deduction','additional','flat','time','special_total')`),
    check('fee_text_template_calc_ck', sql`${t.calc} in ('pct','qty','flat')`),
    index('fee_text_template_category_ix').on(t.tenantId, t.category),
  ],
);

/**
 * 4.2.3 Angebotsbeleg je Ansatz (Spec-Update 25.11.2026, Stufe 3a): Versionen; „versendet“ vergibt die Nummer und hält
 * Berechnung, Empfänger, Absender und Kopf fest (GoBD, 7.5); danach ändern sich nur Status, Ergebnis und Datum.
 * Status: Entwurf → versendet → erledigt (Ergebnis beauftragt / abgelehnt / Korrekturauftrag) → abgeschlossen.
 */
export const offer = pgTable(
  'offer',
  {
    id: pk(),
    tenantId: tenantRef(),
    projectId: uuid('project_id').notNull(),
    calculationId: uuid('calculation_id').notNull(),
    version: integer('version').notNull(),
    correctionOfId: uuid('correction_of_id'),
    number: text('number'),
    status: text('status').notNull().default('draft'),
    outcome: text('outcome'),
    offerDate: date('offer_date').notNull(),
    validUntil: date('valid_until').notNull(),
    title: text('title').notNull(),
    reference: text('reference'),
    contactEmployeeId: uuid('contact_employee_id'),
    intro: text('intro'),
    closing: text('closing'),
    attachments: text('attachments'),
    /** frei definierbare Zusatzfelder [{label, value}], z. B. „Ihr Zeichen“ */
    extraFields: jsonb('extra_fields'),
    /** wahlweise mitgedruckt: Kostenermittlung, Rechenweg, Honorarzonenermittlung */
    printCosts: boolean('print_costs').notNull().default(false),
    printCalcPath: boolean('print_calc_path').notNull().default(true),
    printZone: boolean('print_zone').notNull().default(false),
    /** beim Versand festgehalten */
    content: jsonb('content'),
    recipient: jsonb('recipient'),
    issuer: jsonb('issuer'),
    netCents: bigint('net_cents', { mode: 'number' }).notNull().default(0),
    vatCents: bigint('vat_cents', { mode: 'number' }).notNull().default(0),
    grossCents: bigint('gross_cents', { mode: 'number' }).notNull().default(0),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    sentBy: uuid('sent_by'),
    decidedOn: date('decided_on'),
    decisionNote: text('decision_note'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    ...auditColumns(),
  },
  (t) => [
    unique('offer_tenant_id_uq').on(t.tenantId, t.id),
    unique('offer_version_uq').on(t.tenantId, t.calculationId, t.version),
    unique('offer_number_uq').on(t.tenantId, t.number),
    foreignKey({ name: 'offer_project_fk', columns: [t.tenantId, t.projectId], foreignColumns: [project.tenantId, project.id] }),
    foreignKey({ name: 'offer_calculation_fk', columns: [t.tenantId, t.calculationId], foreignColumns: [feeCalculation.tenantId, feeCalculation.id] }),
    foreignKey({ name: 'offer_correction_fk', columns: [t.tenantId, t.correctionOfId], foreignColumns: [t.tenantId, t.id] }),
    foreignKey({ name: 'offer_contact_fk', columns: [t.tenantId, t.contactEmployeeId], foreignColumns: [employee.tenantId, employee.id] }),
    check('offer_status_ck', sql`${t.status} in ('draft','sent','done','closed')`),
    check('offer_outcome_ck', sql`${t.outcome} is null or ${t.outcome} in ('commissioned','rejected','correction')`),
    check('offer_outcome_status_ck', sql`(${t.status} in ('draft','sent')) = (${t.outcome} is null)`),
    check('offer_number_ck', sql`(${t.status} = 'draft') = (${t.number} is null)`),
    check('offer_valid_ck', sql`${t.validUntil} >= ${t.offerDate}`),
    index('offer_project_ix').on(t.tenantId, t.projectId),
  ],
);
