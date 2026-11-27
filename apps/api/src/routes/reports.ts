/**
 * 9.5 Auswertungen (Spec-Update 25.11.2026, Stufe 4b): Honorarstatistik projektübergreifend nach Leistungsbildern und
 * Leistungsphasen, vereinbart und erbracht, mit Honorarsumme je Projekt.
 * Es zählen der Hauptvertrag (dem Controlling zugeordnete Ansätze, sonst alle Hauptansätze) und beauftragte Nachträge
 * beauftragter Projekte; wahlweise Angebote (Projekte in Angebotsbearbeitung/abgegeben). Erbracht = Leistungsstand.
 * Recht: „Honorare sehen“ je Projekt.
 */
import { schema, inSeries, type Db } from '@pulse/db';
import { AFTER_COMMISSION, feeStatistics, resolveProfile, type FeeStatInput, type ProjectStatus } from '@pulse/domain';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate } from '../context';
import { loadFeeCatalog } from '../lib/fee-catalog';
import { loadProjectScope, projectPlacement, projectTarget } from '../lib/projects';
import { loadCalculations } from './fees';

const RUNNING: readonly ProjectStatus[] = ['commissioned', 'in_progress', 'paused', 'warranty'];
const OFFERS: readonly string[] = ['offer_preparation', 'offer_submitted'];

const Query = z.object({
  status: z.enum(['running', 'completed', 'all']).default('all'),
  offers: z.enum(['true', 'false']).default('false'),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  teamId: z.uuid().optional(),
  orgUnitId: z.uuid().optional(),
});

export async function reportRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  app.get('/reports/fee-statistics', async (req) => {
    req.auth.requireAnywhere('fee.view');
    const f = Query.parse(req.query);
    return req.auth.db(async (tx) => {
      const [projects, intakes, scope, catalog] = await inSeries(
        () => tx.select().from(schema.project).where(sql`${schema.project.systemKind} is null`),
        () => tx.select({ projectId: schema.orderIntake.projectId, date: schema.orderIntake.date, kind: schema.orderIntake.kind }).from(schema.orderIntake),
        () => loadProjectScope(tx),
        () => loadFeeCatalog(tx),
      );
      const commissionedOn = new Map<string, string>();
      for (const i of intakes) if (i.kind !== 'addendum' && (!commissionedOn.has(i.projectId) || i.date < commissionedOn.get(i.projectId)!)) commissionedOn.set(i.projectId, i.date);

      const chosen = projects.filter((p) => {
        if (!req.auth.can('fee.view', projectTarget(scope, p.id, req.auth.today))) return false;
        const place = projectPlacement(scope, p.id, req.auth.today);
        if (f.teamId && place.team?.id !== f.teamId) return false;
        if (f.orgUnitId && !place.orgUnitPath.includes(f.orgUnitId)) return false;
        const status = p.status as ProjectStatus;
        if (OFFERS.includes(status)) return f.offers === 'true' && (!f.year || req.auth.today.startsWith(String(f.year)));
        if (!AFTER_COMMISSION.includes(status)) return false;
        if (f.status === 'running' && !RUNNING.includes(status)) return false;
        if (f.status === 'completed' && status !== 'completed') return false;
        return !f.year || (commissionedOn.get(p.id) ?? '').startsWith(String(f.year));
      });
      const calcs = await loadCalculations(
        tx,
        chosen.map((p) => p.id),
      );
      const inputs: FeeStatInput[] = [];
      for (const p of chosen) {
        const own = calcs.filter((c) => c.calc.projectId === p.id);
        const mains = own.filter((c) => c.calc.kind === 'main');
        const assigned = mains.filter((c) => c.calc.mappingMode !== 'none');
        const counted = [...(assigned.length ? assigned : mains), ...own.filter((c) => c.calc.kind === 'addendum' && c.calc.status === 'commissioned')];
        for (const c of counted) {
          inputs.push({
            projectId: p.id,
            services: c.result.services.map((s) => ({ profileKey: s.profileKey, profileName: resolveProfile(s.profileKey, catalog)?.profile.name ?? s.label, lines: s.lines })),
            otherLines: c.result.lines.filter((l) => l.serviceId === null && l.agreedCents !== 0),
          });
        }
      }
      const stats = feeStatistics(inputs);
      const byId = new Map(chosen.map((p) => [p.id, p]));
      return {
        ...stats,
        projects: stats.projects.map((s) => {
          const p = byId.get(s.projectId)!;
          const place = projectPlacement(scope, p.id, req.auth.today);
          return { ...s, number: p.number, name: p.name, status: p.status, teamName: place.team?.name ?? null, commissionedOn: commissionedOn.get(p.id) ?? null };
        }),
        teams: scope.org.teams.map((t) => ({ id: t.id, name: t.name })),
        orgUnits: scope.org.units.map((u) => ({ id: u.id, name: u.name })),
      };
    });
  });
}
