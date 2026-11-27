/**
 * Demo Phase 6: freigegebene Jahresziele 2026 (3.2–3.4), Forecast-Fassungen (5.6) und Angebotsverfolgung (4.2.3).
 * Die Monatsziele hält die API beim ersten Lesen fest (Kap. 3 rechnet die Ziel-FTE aus dem Stamm).
 */
import { and, eq } from 'drizzle-orm';
import type { Tx } from '../client';
import { employee, forecastLine, forecastVersion, offerTracking, project, targetPerFte, targetSet, team } from '../schema/index';

const E = (euros: number) => euros * 100;

export async function seedTargets(tx: Tx, tenantId: string): Promise<void> {
  const teams = await tx.select().from(team).where(eq(team.tenantId, tenantId));
  const teamId = (name: string) => teams.find((t) => t.name === name)!.id;
  const [set] = await tx
    .insert(targetSet)
    .values({ tenantId, year: 2026, versionNo: 1, status: 'released', validFrom: '2026-01-01', releasedAt: new Date('2026-01-15T10:00:00Z') })
    .returning({ id: targetSet.id });
  const perFte: [string, number, number, number][] = [
    // Team, Umsatz, Zahlungseingang, Auftragseingang je FTE und Jahr
    ['Team Hochbau', 150_000, 145_000, 160_000],
    ['Team Städtebau', 140_000, 135_000, 150_000],
    ['Team Leipzig', 140_000, 135_000, 150_000],
  ];
  await tx.insert(targetPerFte).values(
    perFte.flatMap(([name, revenue, payments, intake]) => [
      { tenantId, targetSetId: set!.id, teamId: teamId(name), kpi: 'revenue', amountPerFteCents: E(revenue) },
      { tenantId, targetSetId: set!.id, teamId: teamId(name), kpi: 'payments', amountPerFteCents: E(payments) },
      { tenantId, targetSetId: set!.id, teamId: teamId(name), kpi: 'order_intake', amountPerFteCents: E(intake) },
    ]),
  );

  const projects = await tx.select().from(project).where(eq(project.tenantId, tenantId));
  const pid = (n: string) => projects.find((p) => p.number === n)!.id;
  const forecasts: [string, string, Record<string, number>][] = [
    ['2026-001', '2026-09-28', { '2026-10-01': 40_000, '2026-11-01': 45_000, '2026-12-01': 50_000 }],
    ['2026-001', '2026-10-27', { '2026-11-01': 40_000, '2026-12-01': 55_000, '2027-01-01': 45_000 }],
    ['2026-002', '2026-09-29', { '2026-10-01': 60_000, '2026-11-01': 60_000, '2026-12-01': 70_000 }],
    ['2026-004', '2026-06-26', { '2026-07-01': 80_000, '2026-08-01': 80_000, '2026-09-01': 80_000 }],
    ['2026-004', '2026-09-30', { '2026-10-01': 90_000, '2026-11-01': 90_000, '2026-12-01': 100_000 }],
    ['2026-004', '2026-11-10', { '2026-11-01': 85_000, '2026-12-01': 100_000, '2027-01-01': 90_000, '2027-02-01': 90_000, '2027-03-01': 90_000 }],
  ];
  for (const [number, createdOn, lines] of forecasts) {
    const [v] = await tx.insert(forecastVersion).values({ tenantId, projectId: pid(number), createdOn }).returning({ id: forecastVersion.id });
    await tx.insert(forecastLine).values(Object.entries(lines).map(([month, euros]) => ({ tenantId, versionId: v!.id, month, amountCents: E(euros) })));
  }

  const emp = async (sc: string) => (await tx.select({ id: employee.id }).from(employee).where(and(eq(employee.tenantId, tenantId), eq(employee.shortcode, sc))))[0]!.id;
  await tx.insert(offerTracking).values([
    { tenantId, projectId: pid('2026-003'), probabilityPct: '40', followUpDate: '2026-11-20', responsibleEmployeeId: await emp('LB'), expectedDecisionMonth: '2026-12-01', note: 'Bauherr vergleicht zwei Angebote' },
    { tenantId, projectId: pid('2026-005'), followUpDate: '2026-12-03', responsibleEmployeeId: await emp('AS'), expectedDecisionMonth: '2027-01-01' },
  ]);
}
