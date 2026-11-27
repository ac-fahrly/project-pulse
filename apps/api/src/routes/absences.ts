/**
 * 6.2 Abwesenheiten und Urlaub: Antrag (ein- oder mehrtägig, halbe Tage), Genehmigung nach Rollenmodell
 * (sehen, genehmigen, selbst genehmigen je Geltungsbereich), Urlaubsplan über das Jahr, Urlaubskonto.
 * Nur genehmigte Abwesenheiten werden als Zeiteinträge gebucht (Plan und Zeiterfassung sind gekoppelt).
 */
import { employeeSchedule, holidayRegionResolver, inSeries, orgUnitResolver, schema, syncGeneratedEntries, type Db, type Tx } from '@pulse/db';
import {
  vacationYear,
  absenceDays,
  addDays,
  holidaysFor,
  isoDate,
  monthEnd,
  monthStart,
  vacationEntitlement,
  type Holiday,
  type IsoDate,
  type VacationPeriod,
} from '@pulse/domain';
import { and, asc, eq, gte, inArray, lte, ne } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { employeeTarget, loadOrg, loadTeamAssignments } from '../lib/org';
import { assertMonthsOpen, employeeAccess, type EmployeeAccess } from '../lib/time';
import { IdParams, zDate, zText } from '../lib/validation';

const CreateBody = z
  .object({
    employeeId: z.uuid().optional(),
    absenceTypeId: z.uuid(),
    dateFrom: zDate,
    dateTo: zDate,
    halfDayStart: z.boolean().default(false),
    halfDayEnd: z.boolean().default(false),
    comment: zText(500),
  })
  .strict();

function monthsOf(from: IsoDate, to: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  for (let m = monthStart(from); m <= to; m = addDays(monthEnd(m), 1)) out.push(m);
  return out;
}

export async function holidaysForEmployee(tx: Tx, tenantId: string, employeeId: string, years: number[]): Promise<Holiday[]> {
  const regionAt = await holidayRegionResolver(tx, tenantId);
  const ouAt = await orgUnitResolver(tx, tenantId, employeeId);
  const [opt] = await tx.select().from(schema.tenantOptions);
  return years.flatMap((y) => {
    const r = regionAt(ouAt(isoDate(`${y}-07-01`)), { country: null, region: null });
    return holidaysFor(r.country, r.region, y, { halfDayDec24: opt?.halfDayDec24, halfDayDec31: opt?.halfDayDec31 });
  });
}

export async function vacationPeriods(tx: Tx, tenantId: string, employeeId: string): Promise<VacationPeriod[]> {
  const periods = await employeeSchedule(tx, tenantId, employeeId);
  return periods.map((p) => ({
    validFrom: p.validFrom,
    validTo: p.validTo,
    weekMinutes: p.weekMinutes,
    isFreelancer: p.isFreelancer,
    vacationDaysPerYear: p.vacationDaysPerYear,
    vacationDaysFirstYear: p.vacationDaysFirstYear,
    vacationDaysLastYear: p.vacationDaysLastYear,
    shortDayMode: p.shortDayMode as 'full_day' | 'hours',
  }));
}

/**
 * 10.3 Urlaubsjahr eines Mitarbeiters: Anspruch, Übertrag aus der Urlaubsabrechnung des Vorjahres (Verfall zum dort
 * festgehaltenen Datum), genommen (genehmigt) und beantragt, Sonderurlaub, Rest zum Stichtag (`vacationYear`).
 */
export async function vacationFigures(tx: Tx, tenantId: string, employeeId: string, year: number, asOf: IsoDate) {
  const periods = await vacationPeriods(tx, tenantId, employeeId);
  const holidays = await holidaysForEmployee(tx, tenantId, employeeId, [year]);
  const [rows, [prev]] = await inSeries(
    () =>
      tx
        .select({ a: schema.absence, kind: schema.absenceType.kind })
        .from(schema.absence)
        .innerJoin(schema.absenceType, eq(schema.absenceType.id, schema.absence.absenceTypeId))
        .where(
          and(
            eq(schema.absence.employeeId, employeeId),
            inArray(schema.absenceType.kind, ['vacation', 'special_leave']),
            inArray(schema.absence.status, ['requested', 'approved']),
            lte(schema.absence.dateFrom, `${year}-12-31`),
            gte(schema.absence.dateTo, `${year}-01-01`),
          ),
        ),
    () => tx.select().from(schema.vacationSettlement).where(and(eq(schema.vacationSettlement.employeeId, employeeId), eq(schema.vacationSettlement.year, year - 1))),
  );
  const carriedIn = prev ? Number(prev.carriedOutDays) : 0;
  const carriedExpiresOn = prev?.carriedExpiresOn ? isoDate(prev.carriedExpiresOn) : null;
  const days = (kind: string, status: string, to: IsoDate) =>
    rows
      .filter((r) => r.kind === kind && r.a.status === status)
      .reduce((s, r) => s + Number(absenceDays({ ...r.a, dateFrom: isoDate(r.a.dateFrom), dateTo: isoDate(r.a.dateTo) }, periods, holidays, { from: isoDate(`${year}-01-01`), to })), 0);
  const yearEnd = isoDate(`${year}-12-31`);
  const entitlement = Number(vacationEntitlement(periods, year));
  const taken = days('vacation', 'approved', yearEnd);
  const v = vacationYear({
    entitlement,
    carriedIn,
    carriedExpiresOn,
    taken,
    takenUntilExpiry: carriedExpiresOn ? days('vacation', 'approved', carriedExpiresOn < yearEnd ? carriedExpiresOn : yearEnd) : 0,
    specialDays: days('special_leave', 'approved', yearEnd),
    asOf,
  });
  const employed = periods.some((p) => p.validFrom <= yearEnd && (!p.validTo || p.validTo >= `${year}-01-01`) && !p.isFreelancer);
  return {
    employed,
    entitlement,
    carriedIn,
    carriedExpiresOn,
    taken,
    requested: days('vacation', 'requested', yearEnd),
    specialDays: days('special_leave', 'approved', yearEnd),
    ...v,
  };
}

/** Darf der Nutzer über Anträge dieses Mitarbeiters entscheiden? (genehmigen bzw. selbst genehmigen) */
function canDecide(req: FastifyRequest, a: EmployeeAccess): boolean {
  return a.own ? req.auth.can('absence.self_approve', a.target) : req.auth.can('absence.approve', a.target);
}

async function resync(tx: Tx, tenantId: string, employeeId: string, from: string, to: string) {
  for (const m of monthsOf(isoDate(from), isoDate(to))) await syncGeneratedEntries(tx, tenantId, employeeId, m);
}

export async function absenceRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  app.get('/absence-types', async (req) =>
    req.auth.db((tx) => tx.select().from(schema.absenceType).where(eq(schema.absenceType.active, true)).orderBy(asc(schema.absenceType.name))),
  );

  /** Abwesenheiten eines Jahres: eigene und – mit „Urlaub sehen“ – die des Geltungsbereichs (Urlaubsplan). */
  app.get('/absences', async (req) => {
    const q = z.object({ year: z.coerce.number().int().min(2000).max(2100), employeeId: z.uuid().optional() }).parse(req.query);
    return req.auth.db(async (tx) => {
      const from = `${q.year}-01-01`;
      const to = `${q.year}-12-31`;
      const [rows, emps, org, assignments, types] = await inSeries(
        () =>
          tx
            .select()
            .from(schema.absence)
            .where(and(lte(schema.absence.dateFrom, to), gte(schema.absence.dateTo, from), ne(schema.absence.status, 'cancelled')))
            .orderBy(asc(schema.absence.dateFrom)),
        () => tx.select().from(schema.employee).orderBy(asc(schema.employee.lastName)),
        () => loadOrg(tx),
        () => loadTeamAssignments(tx),
        () => tx.select().from(schema.absenceType),
      );
      const visibleEmps = emps
        .map((e) => ({ e, target: employeeTarget(org, e, assignments.get(e.id), req.auth.today), own: e.userId === req.auth.userId }))
        .filter((x) => (x.own || req.auth.can('absence.view', x.target)) && (!q.employeeId || x.e.id === q.employeeId));
      return {
        employees: visibleEmps.map((x) => ({
          id: x.e.id,
          shortcode: x.e.shortcode,
          name: `${x.e.firstName} ${x.e.lastName}`,
          teamName: org.teams.find((t) => t.id === x.target.teamId)?.name ?? null,
          own: x.own,
        })),
        absences: rows
          .filter((r) => visibleEmps.some((x) => x.e.id === r.employeeId))
          .map((r) => {
            const x = visibleEmps.find((v) => v.e.id === r.employeeId)!;
            const type = types.find((t) => t.id === r.absenceTypeId)!;
            const a = { emp: x.e, target: x.target, own: x.own };
            return {
              ...r,
              typeName: type.name,
              kind: type.kind,
              canDecide: r.status === 'requested' && canDecide(req, a),
              canCancel: (x.own && (r.status === 'requested' || (r.status === 'approved' && r.dateFrom > req.auth.today))) || canDecide(req, a),
            };
          }),
      };
    });
  });

  app.post('/absences', async (req) => {
    const body = CreateBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const a = await employeeAccess(req, tx, body.employeeId);
      if (!a.own && !req.auth.can('absence.approve', a.target)) throw new HttpError(403, 'forbidden', 'Abwesenheiten anderer erfasst, wer sie genehmigen darf.');
      if (body.dateTo < body.dateFrom) throw new HttpError(400, 'validation', 'Das Ende liegt vor dem Beginn.');
      if (body.dateFrom === body.dateTo && body.halfDayStart && body.halfDayEnd) throw new HttpError(400, 'validation', 'Ein Tag ist entweder ganz oder halb.');
      const [type] = await tx.select().from(schema.absenceType).where(eq(schema.absenceType.id, body.absenceTypeId));
      if (!type || !type.active) throw new HttpError(400, 'validation', 'Abwesenheitsart nicht gefunden.');
      const overlap = await tx
        .select()
        .from(schema.absence)
        .where(and(eq(schema.absence.employeeId, a.emp.id), inArray(schema.absence.status, ['requested', 'approved']), lte(schema.absence.dateFrom, body.dateTo), gte(schema.absence.dateTo, body.dateFrom)));
      if (overlap.length > 0) throw new HttpError(409, 'overlap', 'In diesem Zeitraum gibt es bereits eine Abwesenheit.');
      await assertMonthsOpen(tx, a.emp.id, monthsOf(isoDate(body.dateFrom), isoDate(body.dateTo)));
      const periods = await vacationPeriods(tx, req.auth.tenantId, a.emp.id);
      if (periods.length === 0 || !periods.some((p) => p.validFrom <= body.dateTo && (p.validTo === null || p.validTo >= body.dateFrom))) {
        throw new HttpError(400, 'validation', 'Im Zeitraum besteht keine Beschäftigung.');
      }
      if (type.kind === 'vacation' && periods.every((p) => p.isFreelancer)) throw new HttpError(400, 'validation', 'Freie Mitarbeiter haben keinen Urlaubsanspruch (2.1.1).');
      // Status: ohne Genehmigungspflicht, beim Erfassen durch Genehmigende oder mit „selbst genehmigen“ direkt genehmigt
      const approved = !type.requiresApproval || !a.own || req.auth.can('absence.self_approve', a.target);
      const [row] = await tx
        .insert(schema.absence)
        .values({
          tenantId: req.auth.tenantId,
          employeeId: a.emp.id,
          absenceTypeId: type.id,
          dateFrom: body.dateFrom,
          dateTo: body.dateTo,
          halfDayStart: body.halfDayStart,
          halfDayEnd: body.halfDayEnd,
          comment: body.comment ?? null,
          status: approved ? 'approved' : 'requested',
          decidedBy: approved ? req.auth.userId : null,
          decidedAt: approved ? new Date() : null,
        })
        .returning();
      if (approved) await resync(tx, req.auth.tenantId, a.emp.id, body.dateFrom, body.dateTo);
      const holidays = await holidaysForEmployee(tx, req.auth.tenantId, a.emp.id, [Number(body.dateFrom.slice(0, 4)), Number(body.dateTo.slice(0, 4))]);
      return { ...row, days: absenceDays({ ...row!, dateFrom: isoDate(row!.dateFrom), dateTo: isoDate(row!.dateTo) }, periods, holidays) };
    });
  });

  app.post('/absences/:id/decide', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.object({ approve: z.boolean(), comment: zText(500) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const [row] = await tx.select().from(schema.absence).where(eq(schema.absence.id, id));
      if (!row) throw new HttpError(404, 'not_found', 'Abwesenheit nicht gefunden.');
      const a = await employeeAccess(req, tx, row.employeeId);
      if (!canDecide(req, a)) throw new HttpError(403, 'forbidden', 'Dafür fehlt Ihnen die Berechtigung.');
      if (row.status !== 'requested') throw new HttpError(409, 'conflict', 'Der Antrag ist bereits entschieden.');
      if (body.approve) await assertMonthsOpen(tx, a.emp.id, monthsOf(isoDate(row.dateFrom), isoDate(row.dateTo)));
      await tx
        .update(schema.absence)
        .set({ status: body.approve ? 'approved' : 'rejected', decidedBy: req.auth.userId, decidedAt: new Date(), decisionComment: body.comment ?? null })
        .where(eq(schema.absence.id, id));
      if (body.approve) await resync(tx, req.auth.tenantId, a.emp.id, row.dateFrom, row.dateTo);
      return { ok: true };
    });
  });

  app.post('/absences/:id/cancel', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.object({ comment: zText(500) }).strict().parse(req.body ?? {});
    return req.auth.db(async (tx) => {
      const [row] = await tx.select().from(schema.absence).where(eq(schema.absence.id, id));
      if (!row) throw new HttpError(404, 'not_found', 'Abwesenheit nicht gefunden.');
      const a = await employeeAccess(req, tx, row.employeeId);
      const ownAllowed = a.own && (row.status === 'requested' || (row.status === 'approved' && row.dateFrom > req.auth.today));
      if (!ownAllowed && !canDecide(req, a)) throw new HttpError(403, 'forbidden', 'Begonnene Abwesenheiten storniert der Genehmigende.');
      if (row.status === 'cancelled' || row.status === 'rejected') throw new HttpError(409, 'conflict', 'Die Abwesenheit ist nicht mehr aktiv.');
      await assertMonthsOpen(tx, a.emp.id, monthsOf(isoDate(row.dateFrom), isoDate(row.dateTo)));
      await tx.update(schema.absence).set({ status: 'cancelled', decisionComment: body.comment ?? row.decisionComment }).where(eq(schema.absence.id, id));
      await resync(tx, req.auth.tenantId, a.emp.id, row.dateFrom, row.dateTo);
      return { ok: true };
    });
  });

  /** Urlaubskonto eines Jahres: Anspruch, genommen (genehmigt), beantragt, Rest. */
  app.get('/absences/balance', async (req) => {
    const q = z.object({ employeeId: z.uuid().optional(), year: z.coerce.number().int().min(2000).max(2100) }).parse(req.query);
    return req.auth.db(async (tx) => {
      const a = await employeeAccess(req, tx, q.employeeId);
      if (!a.own && !req.auth.can('absence.view', a.target)) throw new HttpError(404, 'not_found', 'Mitarbeiter nicht gefunden.');
      const yearEnd = isoDate(`${q.year}-12-31`);
      const f = await vacationFigures(tx, req.auth.tenantId, a.emp.id, q.year, req.auth.today < yearEnd ? req.auth.today : yearEnd);
      return {
        year: q.year,
        entitlement: f.entitlement,
        carriedIn: f.carriedIn,
        carriedExpiresOn: f.carriedExpiresOn,
        expiredCarry: f.expiredCarry,
        taken: f.taken,
        requested: f.requested,
        specialDays: f.specialDays,
        remaining: Math.round((f.remaining - f.requested) * 100) / 100,
        note: f.carriedIn
          ? `Übertrag aus dem Vorjahr ${f.carriedIn.toLocaleString('de-DE')} Tage${f.carriedExpiresOn ? `, verfällt ungenutzt am ${f.carriedExpiresOn.split('-').reverse().join('.')}` : ''} (Urlaubsabrechnung 10.3).`
          : null,
      };
    });
  });
}
