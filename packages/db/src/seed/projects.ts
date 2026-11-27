/**
 * Demo-Projekte (Phase 3): Angebote, beauftragte Projekte mit Nachtrag, ein abgeschlossenes, ein abgelehntes
 * und interne Gemeinkostenprojekte – mit Phasen nach HOAI, Budgetierung (5.2) und Fortschritt (5.5).
 */
import { budgetPlanMinutes } from '@pulse/domain';
import { eq } from 'drizzle-orm';
import type { Tx } from '../client';
import {
  orderIntake,
  orderIntakeLine,
  phase,
  phaseMarker,
  progressEntry,
  project,
  projectManagerAssignment,
  projectMarker,
  projectMeasure,
  projectStatusHistory,
} from '../schema/index';
import { HOAI_BUILDING_PHASES } from '../tenant-setup';

type Status = (typeof project.$inferInsert)['status'];

export interface ProjectSeed {
  number: string;
  name: string;
  client?: string;
  pm: string;
  pmSince: string;
  history: [NonNullable<Status>, string, string?][];
  feeEuros?: number;
  kind: 'hoai' | 'internal';
  overhead?: boolean;
  /** LP8 in Rohbau/Ausbau unterteilen (5.1.1 Schachtelung) */
  nestedLp8?: boolean;
  markers?: string[];
  phaseMarkers?: Record<string, string[]>;
  progress?: { date: string; pct: Record<string, number> }[];
  addendum?: { date: string; euros: number; phaseCode: string; description: string };
  subcontractorEuros?: Record<string, number>;
  measures?: Record<string, number>;
  site?: { street: string; postalCode: string; city: string };
  construction?: string;
  start?: string;
  end?: string;
  contractType?: string;
}

export interface SeedContext {
  tenantId: string;
  employees: Map<string, string>;
  addresses: Map<string, string>;
  markers: Map<string, string>;
  /** Teamleiter und dessen Projektstundensatz je Projektleiter (über das Team) */
  leaderOf: (pmShortcode: string) => { employeeId: string; rateCents: number } | null;
}

const COMMISSIONED = new Set(['commissioned', 'in_progress', 'paused', 'warranty', 'completed']);

export async function seedProjects(tx: Tx, ctx: SeedContext, specs: ProjectSeed[]): Promise<void> {
  const T = ctx.tenantId;
  for (const s of specs) {
    const status = s.history.at(-1)![0];
    const [p] = await tx
      .insert(project)
      .values({
        tenantId: T,
        number: s.number,
        name: s.name,
        constructionProject: s.construction ?? null,
        startDate: s.start ?? null,
        endDate: s.end ?? null,
        contractType: s.contractType ?? (s.kind === 'hoai' ? 'Architektenvertrag nach HOAI' : null),
        clientAddressId: s.client ? ctx.addresses.get(s.client)! : null,
        siteStreet: s.site?.street ?? null,
        sitePostalCode: s.site?.postalCode ?? null,
        siteCity: s.site?.city ?? null,
        siteCountry: s.site ? 'DE' : null,
        isOverheadProject: s.overhead ?? false,
        status,
        profitMarginPct: '20',
        timeBookingRule: s.kind === 'hoai' ? 'phase_required' : 'project_and_phase',
      })
      .returning({ id: project.id });
    const projectId = p!.id;
    await tx.insert(projectManagerAssignment).values({ tenantId: T, projectId, employeeId: ctx.employees.get(s.pm)!, validFrom: s.pmSince });
    for (const [st, date, reason] of s.history) {
      await tx.insert(projectStatusHistory).values({ tenantId: T, projectId, status: st, effectiveDate: date, rejectionReason: reason ?? null });
    }

    // Phasen
    const phaseIds = new Map<string, string>();
    const leafFees = new Map<string, number>();
    if (s.kind === 'hoai') {
      const total = (s.feeEuros ?? 0) * 100;
      let rest = total;
      HOAI_BUILDING_PHASES.forEach((lp, i) => {
        const fee = i === HOAI_BUILDING_PHASES.length - 1 ? rest : Math.round((total * Number(lp.share)) / 100);
        rest -= fee;
        leafFees.set(lp.code, fee);
      });
      let sort = 0;
      for (const lp of HOAI_BUILDING_PHASES) {
        sort += 1;
        const nested = s.nestedLp8 && lp.code === 'LP8';
        const [row] = await tx
          .insert(phase)
          .values({ tenantId: T, projectId, sort, code: lp.code, name: lp.name, agreedFeeCents: nested ? 0 : leafFees.get(lp.code)! })
          .returning({ id: phase.id });
        phaseIds.set(lp.code, row!.id);
        if (nested) {
          const fee = leafFees.get('LP8')!;
          leafFees.delete('LP8');
          const parts: [string, string, number][] = [
            ['LP8.1', 'Objektüberwachung Rohbau', Math.round(fee * 0.6)],
            ['LP8.2', 'Objektüberwachung Ausbau', fee - Math.round(fee * 0.6)],
          ];
          for (const [i, [code, name, f]] of parts.entries()) {
            const [child] = await tx
              .insert(phase)
              .values({ tenantId: T, projectId, parentId: row!.id, sort: i + 1, code, name, agreedFeeCents: f })
              .returning({ id: phase.id });
            phaseIds.set(code, child!.id);
            leafFees.set(code, f);
          }
        }
      }
    } else {
      for (const [i, name] of ['Organisation', 'Fortbildung', 'Akquise', 'Sonstiges'].entries()) {
        const [row] = await tx
          .insert(phase)
          .values({ tenantId: T, projectId, sort: i + 1, name, inPlanning: false })
          .returning({ id: phase.id });
        phaseIds.set(name, row!.id);
      }
    }

    // 4.3 Auftragseingang bei Beauftragung, Nachtrag zum Annahmedatum
    const commission = s.history.find(([st]) => COMMISSIONED.has(st));
    if (commission && !s.overhead) {
      const total = [...leafFees.values()].reduce((a, b) => a + b, 0);
      await tx.insert(orderIntake).values({ tenantId: T, projectId, date: commission[1], amountCents: total, kind: 'commission' });
    }
    if (s.addendum) {
      const code = s.addendum.phaseCode;
      const cents = s.addendum.euros * 100;
      const [oi] = await tx
        .insert(orderIntake)
        .values({ tenantId: T, projectId, date: s.addendum.date, amountCents: cents, kind: 'addendum', description: s.addendum.description })
        .returning({ id: orderIntake.id });
      leafFees.set(code, (leafFees.get(code) ?? 0) + cents);
      await tx.insert(orderIntakeLine).values({ tenantId: T, orderIntakeId: oi!.id, phaseId: phaseIds.get(code)!, amountCents: cents });
    }

    // 5.2 Budgetierung zum Projektstundensatz des Teamleiters
    const leader = ctx.leaderOf(s.pm);
    for (const [code, fee] of leafFees) {
      const sub = (s.subcontractorEuros?.[code] ?? 0) * 100;
      const values: Partial<typeof phase.$inferInsert> = { agreedFeeCents: fee, subcontractorCents: sub };
      if (leader && fee > 0) {
        const b = budgetPlanMinutes({ agreedFeeCents: fee, subcontractorCents: sub, otherExternalCents: 0, marginPct: '20', rateCents: leader.rateCents });
        Object.assign(values, {
          marginCents: b.marginCents,
          budgetRateCents: leader.rateCents,
          budgetRateDate: commission?.[1] ?? s.history[0]![1],
          budgetTeamLeaderId: leader.employeeId,
          planMinutes: b.planMinutes,
        });
      }
      await tx.update(phase).set(values).where(sqlId(phaseIds.get(code)!));
    }

    for (const m of s.markers ?? []) await tx.insert(projectMarker).values({ tenantId: T, projectId, markerId: ctx.markers.get(m)! });
    for (const [m, codes] of Object.entries(s.phaseMarkers ?? {})) {
      for (const code of codes) await tx.insert(phaseMarker).values({ tenantId: T, phaseId: phaseIds.get(code)!, markerId: ctx.markers.get(m)! });
    }
    for (const [key, value] of Object.entries(s.measures ?? {})) {
      await tx.insert(projectMeasure).values({ tenantId: T, projectId, measureKey: key, value: String(value) });
    }
    for (const entry of s.progress ?? []) {
      for (const [code, pct] of Object.entries(entry.pct)) {
        await tx.insert(progressEntry).values({ tenantId: T, projectId, phaseId: phaseIds.get(code)!, date: entry.date, progressPct: String(pct) });
      }
    }
  }
}

const sqlId = (id: string) => eq(phase.id, id);

export const DEMO_PROJECTS: ProjectSeed[] = [
  {
    number: '2026-001',
    name: 'Neubau Kita Sonnenhof',
    client: 'Landeshauptstadt München',
    pm: 'TW',
    pmSince: '2026-01-10',
    construction: 'Kindertagesstätte, 6 Gruppen',
    start: '2026-02-15',
    end: '2028-06-30',
    site: { street: 'Sonnenhofweg 12', postalCode: '81737', city: 'München' },
    history: [
      ['offer_preparation', '2026-01-10'],
      ['offer_submitted', '2026-01-28'],
      ['commissioned', '2026-02-15'],
      ['in_progress', '2026-03-01'],
    ],
    feeEuros: 420_000,
    kind: 'hoai',
    nestedLp8: true,
    markers: ['Öffentlicher Auftraggeber'],
    phaseMarkers: { 'LP 1–4': ['LP1', 'LP2', 'LP3', 'LP4'], 'LP 5–8': ['LP5', 'LP6', 'LP7', 'LP8'] },
    subcontractorEuros: { LP5: 12_000 },
    measures: { bgf: 1450, bri: 5800 },
    progress: [
      { date: '2026-06-30', pct: { LP1: 100, LP2: 100, LP3: 60 } },
      { date: '2026-10-31', pct: { LP1: 100, LP2: 100, LP3: 100, LP4: 80, LP5: 15 } },
    ],
  },
  {
    number: '2026-002',
    name: 'Wohnanlage Isarauen',
    client: 'Wohnbau Isar GmbH',
    pm: 'JN',
    pmSince: '2026-07-01',
    construction: 'Wohnanlage mit 42 Wohneinheiten und Tiefgarage',
    site: { street: 'Isarauen 4–8', postalCode: '85356', city: 'Freising' },
    history: [
      ['offer_preparation', '2026-03-02'],
      ['offer_submitted', '2026-04-01'],
      ['commissioned', '2026-05-10'],
      ['in_progress', '2026-05-15'],
    ],
    feeEuros: 680_000,
    kind: 'hoai',
    addendum: { date: '2026-09-01', euros: 18_000, phaseCode: 'LP3', description: 'Nachtrag 1: Umplanung Tiefgarage' },
    measures: { bgf: 4800, wfl: 3150 },
    phaseMarkers: { 'LP 1–4': ['LP1', 'LP2', 'LP3', 'LP4'] },
    progress: [{ date: '2026-10-15', pct: { LP1: 100, LP2: 90, LP3: 40 } }],
  },
  {
    number: '2026-003',
    name: 'Umbau Einfamilienhaus Sommer',
    client: 'Familie Sommer',
    pm: 'LB',
    pmSince: '2026-08-01',
    site: { street: 'Am Weiher 3', postalCode: '82049', city: 'Pullach' },
    history: [
      ['offer_preparation', '2026-08-01'],
      ['offer_submitted', '2026-09-15'],
    ],
    feeEuros: 48_000,
    kind: 'hoai',
  },
  {
    number: '2026-004',
    name: 'Klinikum Leipzig-Süd – Erweiterung Haus C',
    client: 'Klinikum Leipzig-Süd gGmbH',
    pm: 'SK',
    pmSince: '2026-01-05',
    site: { street: 'Delitzscher Straße 141', postalCode: '04129', city: 'Leipzig' },
    history: [
      ['offer_submitted', '2026-01-05'],
      ['commissioned', '2026-02-20'],
      ['in_progress', '2026-03-01'],
    ],
    feeEuros: 910_000,
    kind: 'hoai',
    subcontractorEuros: { LP5: 40_000, LP8: 25_000 },
    measures: { bgf: 6200, bri: 26_500 },
    progress: [{ date: '2026-09-30', pct: { LP1: 100, LP2: 100, LP3: 75 } }],
  },
  {
    number: '2026-005',
    name: 'Rahmenplan Quartier Nord',
    client: 'Landeshauptstadt München',
    pm: 'AS',
    pmSince: '2026-10-01',
    history: [['offer_preparation', '2026-10-01']],
    feeEuros: 95_000,
    kind: 'hoai',
    markers: ['Öffentlicher Auftraggeber'],
  },
  {
    number: '2026-006',
    name: 'Wettbewerb Rathausplatz',
    client: 'Landeshauptstadt München',
    pm: 'AS',
    pmSince: '2026-02-01',
    history: [
      ['offer_preparation', '2026-02-01'],
      ['offer_submitted', '2026-03-15'],
      ['rejected', '2026-05-20', 'competitor'],
    ],
    feeEuros: 120_000,
    kind: 'hoai',
    markers: ['Wettbewerb'],
  },
  {
    number: '2025-014',
    name: 'Sanierung Grundschule Am Park',
    client: 'Landeshauptstadt München',
    pm: 'TW',
    pmSince: '2025-02-01',
    history: [
      ['offer_submitted', '2025-02-01'],
      ['commissioned', '2025-03-01'],
      ['in_progress', '2025-03-10'],
      ['completed', '2026-09-30'],
    ],
    feeEuros: 210_000,
    kind: 'hoai',
    progress: [{ date: '2026-09-30', pct: { LP1: 100, LP2: 100, LP3: 100, LP4: 100, LP5: 100, LP6: 100, LP7: 100, LP8: 100, LP9: 100 } }],
  },
  {
    number: '9000',
    name: 'Akquise und Wettbewerbe',
    pm: 'MH',
    pmSince: '2026-01-01',
    history: [['in_progress', '2026-01-01']],
    kind: 'internal',
    overhead: true,
  },
  {
    number: '9001',
    name: 'Büroorganisation',
    pm: 'EH',
    pmSince: '2026-01-01',
    history: [['in_progress', '2026-01-01']],
    kind: 'internal',
    overhead: true,
  },
];
