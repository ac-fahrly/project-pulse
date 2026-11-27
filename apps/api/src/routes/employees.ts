/**
 * Mitarbeiter (2.1): Stammblatt, Kontakt und Foto, Login (1.5.2), Team „gültig ab“ (2.1.1),
 * Beschäftigungszeiträume (2.1.2), Lohnkosten (2.1.3), Stundensätze (2.1.4).
 * Sichtbarkeit: „Mitarbeiter sehen“ im Geltungsbereich; Lohnkosten und interne Sätze nur mit
 * „Stammdaten pflegen“ (Entscheidung Phase 2); externe Sätze zusätzlich mit „Honorare sehen“.
 */
import { hashPassword, inSeries, schema, syncSalaryPostings, type Db, type Tx } from '@pulse/db';
import {
  assignmentAt,
  employmentKind,
  isoDate,
  monthStart,
  periodAt,
  periodFte,
  validateEmploymentTerms,
  type BreakModel,
  type IsoDate,
  type Target,
  type WeekMinutes,
} from '@pulse/domain';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { employeeTarget, loadOrg, loadTeamAssignments, lockedThrough, teamAt, type OrgSnapshot } from '../lib/org';
import { planAppend, planEnd, planRemove, type PeriodRow } from '../lib/periods';
import { assertHolidayRegion, conflictFrom, IdParams, zCents, zDate, zName, zPassword, zText } from '../lib/validation';

const EMPLOYEE_CONFLICTS = {
  employee_shortcode_uq: 'Dieses Kürzel ist in der Firma bereits vergeben.',
  employee_personnel_no_uq: 'Diese Personalnummer ist bereits vergeben.',
  employee_user_uq: 'Dieses Login ist bereits mit einem anderen Mitarbeiter verknüpft.',
};

const zWeek = z.array(z.number().int().min(0).max(1440)).length(7);
const zBreakModel = z
  .object({
    statutory: z.boolean(),
    windows: z.array(
      z.object({
        start: z.string().regex(/^\d{2}:\d{2}$/),
        end: z.string().regex(/^\d{2}:\d{2}$/),
        minMinutes: z.number().int().min(0),
        maxMinutes: z.number().int().min(0),
      }),
    ),
  })
  .nullable();
const zDecimal = z
  .string()
  .regex(/^\d{1,4}([.,]\d{1,2})?$/, 'Zahl mit höchstens zwei Nachkommastellen')
  .transform((v) => v.replace(',', '.'))
  .nullable();

const GeneralBody = z
  .object({
    shortcode: z.string().trim().min(1).max(10).transform((v) => v.toUpperCase()),
    personnelNo: zText(30),
    firstName: zName(100),
    lastName: zName(100),
    title: zText(50),
    businessEmail: zText(200),
    businessPhone: zText(50),
    businessMobile: zText(50),
    privateStreet: zText(),
    privatePostalCode: zText(20),
    privateCity: zText(),
    privatePhone: zText(50),
    privateEmail: zText(200),
    notes: zText(4000),
  })
  .partial()
  .strict();

const EmploymentBody = z
  .object({
    validFrom: zDate,
    validTo: zDate.nullable().default(null),
    categoryId: z.uuid(),
    weekMinutes: zWeek,
    vacationDaysPerYear: zDecimal.default(null),
    vacationDaysFirstYear: zDecimal.default(null),
    vacationDaysLastYear: zDecimal.default(null),
    shortDayMode: z.enum(['full_day', 'hours']).default('full_day'),
    overtimeModel: z.enum(['none', 'fixed_inclusive', 'percent_inclusive']).default('none'),
    overtimeInclusiveValue: zDecimal.default(null),
    overtimeCapMinutes: z.number().int().min(0).nullable().default(null),
    breakModel: zBreakModel.default(null),
    holidayCountry: zText(2),
    holidayRegion: zText(10),
  })
  .strict();

const CreateBody = z
  .object({
    shortcode: z.string().trim().min(1).max(10).transform((v) => v.toUpperCase()),
    personnelNo: zText(30),
    firstName: zName(100),
    lastName: zName(100),
    teamId: z.uuid(),
    entryDate: zDate,
    categoryId: z.uuid(),
    weekMinutes: zWeek,
    vacationDaysPerYear: zDecimal.default(null),
  })
  .strict();

const LoginBody = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('link'), loginShortcode: z.string().trim().min(1).max(20) }).strict(),
  z
    .object({
      mode: z.literal('create'),
      loginShortcode: z.string().trim().min(1).max(20),
      email: zText(200),
      // Mindestlänge je Anmeldeart im Handler (Betrieb 10, Dev-Login 8)
      password: z.string().max(200).optional(),
    })
    .strict(),
]);

const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

const weekOf = (p: typeof schema.employmentPeriod.$inferSelect): WeekMinutes => [
  p.minutesMon,
  p.minutesTue,
  p.minutesWed,
  p.minutesThu,
  p.minutesFri,
  p.minutesSat,
  p.minutesSun,
];

async function loadStandards(tx: Tx) {
  const rows = await tx.select().from(schema.workTimeStandard).orderBy(asc(schema.workTimeStandard.validFrom));
  const list = rows.map((r) => ({ validFrom: isoDate(r.validFrom), weeklyMinutes: r.weeklyMinutes }));
  /** Firmenstandard am Datum; vor dem ersten Eintrag gilt der erste */
  return (date: IsoDate) => (assignmentAt(list, date) ?? list[0])?.weeklyMinutes ?? 2400;
}

function statusOf(periods: PeriodRow[], today: IsoDate): 'aktiv' | 'künftig' | 'ausgetreten' | 'ohne Zeitraum' {
  if (periods.length === 0) return 'ohne Zeitraum';
  if (periodAt(periods.map((p) => ({ ...p, validFrom: isoDate(p.validFrom), validTo: p.validTo ? isoDate(p.validTo) : null })), today)) return 'aktiv';
  if (periods.some((p) => p.validFrom > today)) return 'künftig';
  return 'ausgetreten';
}

interface EmployeeAccess {
  org: OrgSnapshot;
  emp: typeof schema.employee.$inferSelect;
  target: Target;
}

async function loadEmployee(req: FastifyRequest, tx: Tx, id: string): Promise<EmployeeAccess> {
  const [emp] = await tx.select().from(schema.employee).where(eq(schema.employee.id, id));
  if (!emp) throw new HttpError(404, 'not_found', 'Mitarbeiter nicht gefunden.');
  const org = await loadOrg(tx);
  const assignments = await loadTeamAssignments(tx);
  const target = employeeTarget(org, emp, assignments.get(id), req.auth.today);
  if (!req.auth.can('employee.view', target) && !req.auth.can('master.edit', target)) {
    throw new HttpError(404, 'not_found', 'Mitarbeiter nicht gefunden.');
  }
  return { org, emp, target };
}

async function categoryOf(tx: Tx, id: string) {
  const [c] = await tx.select().from(schema.employeeCategory).where(eq(schema.employeeCategory.id, id));
  if (!c) throw new HttpError(400, 'validation', 'Kategorie nicht gefunden.');
  return c;
}

function validateTerms(body: z.infer<typeof EmploymentBody>, isFreelancer: boolean): void {
  assertHolidayRegion(body.holidayCountry, body.holidayRegion);
  const errors = validateEmploymentTerms({
    weekMinutes: body.weekMinutes as unknown as WeekMinutes,
    isFreelancer,
    vacationDaysPerYear: body.vacationDaysPerYear,
    vacationDaysFirstYear: body.vacationDaysFirstYear,
    vacationDaysLastYear: body.vacationDaysLastYear,
    shortDayMode: body.shortDayMode,
    overtimeModel: body.overtimeModel,
    overtimeInclusiveValue: body.overtimeInclusiveValue,
    overtimeCapMinutes: body.overtimeCapMinutes,
    breakModel: body.breakModel as BreakModel | null,
  });
  if (errors.length > 0) throw new HttpError(400, 'validation', errors.join(' '));
}

function employmentValues(body: z.infer<typeof EmploymentBody>) {
  const [mon, tue, wed, thu, fri, sat, sun] = body.weekMinutes as [number, number, number, number, number, number, number];
  return {
    validFrom: body.validFrom,
    validTo: body.validTo,
    categoryId: body.categoryId,
    minutesMon: mon,
    minutesTue: tue,
    minutesWed: wed,
    minutesThu: thu,
    minutesFri: fri,
    minutesSat: sat,
    minutesSun: sun,
    vacationDaysPerYear: body.vacationDaysPerYear,
    vacationDaysFirstYear: body.vacationDaysFirstYear,
    vacationDaysLastYear: body.vacationDaysLastYear,
    shortDayMode: body.shortDayMode,
    overtimeModel: body.overtimeModel,
    overtimeInclusiveValue: body.overtimeInclusiveValue,
    overtimeCapMinutes: body.overtimeCapMinutes,
    breakModel: body.breakModel,
    holidayCountry: body.holidayCountry ?? null,
    holidayRegion: body.holidayRegion ?? null,
  };
}

/* Versionierte Bereiche außer Beschäftigungszeitraum: gleiche Mechanik, eigene Felder ------------------ */

type PeriodTable = typeof schema.salaryPeriod;

interface PeriodKind {
  table: PeriodTable;
  /** Felder der neuen Version (ohne validFrom/validTo) */
  body: z.ZodType<Record<string, unknown>>;
  /** Versionen gruppieren (z. B. je Satzart und OE) */
  group: (row: Record<string, unknown>) => string;
  /** Sichtbar/änderbar für … */
  canSee: (req: FastifyRequest, target: Target) => boolean;
  canEdit: (req: FastifyRequest, target: Target) => boolean;
  prepare?: (tx: Tx, body: Record<string, unknown>, emp: EmployeeAccess) => Promise<void>;
}

const masterEdit = (req: FastifyRequest, t: Target) => req.auth.can('master.edit', t);

const PERIOD_KINDS: Record<string, PeriodKind> = {
  'salary-periods': {
    table: schema.salaryPeriod,
    body: z.object({ grossMonthlyCents: zCents, employerSocialMonthlyCents: zCents }).strict(),
    group: () => 'all',
    canSee: masterEdit,
    canEdit: masterEdit,
  },
  'freelancer-rates': {
    table: schema.freelancerRatePeriod as unknown as PeriodTable,
    body: z.object({ agreedRateCents: zCents.min(1), addOverheadShare: z.boolean() }).strict(),
    group: () => 'all',
    canSee: masterEdit,
    canEdit: masterEdit,
  },
  'hourly-rates': {
    table: schema.hourlyRate as unknown as PeriodTable,
    body: z.object({ kind: z.enum(['project', 'employee_cost']), orgUnitId: z.uuid().nullable(), rateCents: zCents.min(1) }).strict(),
    group: (r) => `${r.kind as string}:${(r.orgUnitId as string | null) ?? ''}`,
    canSee: masterEdit,
    canEdit: masterEdit,
    prepare: async (_tx, body, { org }) => {
      if (body.orgUnitId && !org.units.some((u) => u.id === body.orgUnitId)) throw new HttpError(400, 'validation', 'Organisationseinheit nicht gefunden.');
    },
  },
  'external-rates': {
    table: schema.externalRate as unknown as PeriodTable,
    body: z.object({ rateCents: zCents.min(1) }).strict(),
    // nur Sätze aus dem Mitarbeiterstamm; Projekt-/Phasensätze (scope ≠ employee) kommen mit Phase 3
    group: (r) => String(r.scope),
    canSee: (req, t) => req.auth.can('master.edit', t) || req.auth.can('fee.view', t),
    canEdit: masterEdit,
  },
};

const extraValues = (kind: string, body: Record<string, unknown>) => (kind === 'external-rates' ? { ...body, scope: 'employee' } : body);

export async function employeeRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  const { config, db } = opts;
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  /** Liste mit aktuellem Team, Kategorie und FTE zum Stichtag. */
  app.get('/employees', async (req) => {
    // sichtbar mit „Mitarbeiter sehen“ oder „Stammdaten pflegen“ im jeweiligen Geltungsbereich
    if (!req.auth.subject.grants.some((g) => g.permission === 'master.edit')) req.auth.requireAnywhere('employee.view');
    return req.auth.db(async (tx) => {
      const today = req.auth.today;
      const [emps, org, assignments, periods, cats, standardAt] = await inSeries(
        () => tx.select().from(schema.employee).orderBy(asc(schema.employee.lastName), asc(schema.employee.firstName)),
        () => loadOrg(tx),
        () => loadTeamAssignments(tx),
        () => tx.select().from(schema.employmentPeriod),
        () => tx.select().from(schema.employeeCategory),
        () => loadStandards(tx));
      return emps
        .map((e) => ({ e, target: employeeTarget(org, e, assignments.get(e.id), today) }))
        .filter(({ target }) => req.auth.can('employee.view', target) || req.auth.can('master.edit', target))
        .map(({ e, target }) => {
          const own = periods.filter((p) => p.employeeId === e.id);
          const current =
            periodAt(own.map((p) => ({ ...p, validFrom: isoDate(p.validFrom), validTo: p.validTo ? isoDate(p.validTo) : null })), today) ??
            [...own].sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0];
          const team = org.teams.find((t) => t.id === target.teamId);
          const unit = org.units.find((u) => u.id === team?.orgUnitId);
          const cat = cats.find((c) => c.id === current?.categoryId);
          const fte = current ? periodFte(weekOf(current), standardAt(today)) : null;
          return {
            id: e.id,
            shortcode: e.shortcode,
            firstName: e.firstName,
            lastName: e.lastName,
            personnelNo: e.personnelNo,
            teamId: team?.id ?? null,
            teamName: team?.name ?? null,
            orgUnitId: unit?.id ?? null,
            orgUnitName: unit?.name ?? null,
            categoryName: cat?.name ?? null,
            fte: fte ? fte.toFixed(2) : null,
            employmentKind: fte ? employmentKind(fte) : null,
            status: statusOf(own, today),
            hasLogin: e.userId !== null,
            canEdit: req.auth.can('master.edit', target),
          };
        });
    });
  });

  app.post('/employees', async (req) => {
    const body = CreateBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const org = await loadOrg(tx);
      const team = org.teams.find((t) => t.id === body.teamId);
      if (!team || !team.active) throw new HttpError(400, 'validation', 'Team nicht gefunden oder inaktiv.');
      req.auth.require('master.edit', { teamId: team.id, orgUnitIds: org.pathOf(team.orgUnitId) });
      const cat = await categoryOf(tx, body.categoryId);
      const terms = EmploymentBody.parse({
        validFrom: body.entryDate,
        categoryId: body.categoryId,
        weekMinutes: body.weekMinutes,
        vacationDaysPerYear: cat.isFreelancer ? null : (body.vacationDaysPerYear ?? '30'),
        breakModel: cat.isFreelancer ? null : { statutory: true, windows: [] },
      });
      validateTerms(terms, cat.isFreelancer);
      const tenantId = req.auth.tenantId;
      try {
        const [e] = await tx
          .insert(schema.employee)
          .values({ tenantId, shortcode: body.shortcode, personnelNo: body.personnelNo ?? null, firstName: body.firstName, lastName: body.lastName })
          .returning({ id: schema.employee.id });
        await tx.insert(schema.employeeTeamAssignment).values({ tenantId, employeeId: e!.id, teamId: team.id, validFrom: body.entryDate });
        await tx.insert(schema.employmentPeriod).values({ tenantId, employeeId: e!.id, ...employmentValues(terms) });
        return e;
      } catch (err) {
        conflictFrom(err, EMPLOYEE_CONFLICTS);
      }
    });
  });

  app.get('/employees/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const access = await loadEmployee(req, tx, id);
      const { emp, org, target } = access;
      const today = req.auth.today;
      const canEdit = req.auth.can('master.edit', target);
      const [teams, periods, cats, quals, standardAt] = await inSeries(
        () => tx.select().from(schema.employeeTeamAssignment).where(eq(schema.employeeTeamAssignment.employeeId, id)).orderBy(asc(schema.employeeTeamAssignment.validFrom)),
        () => tx.select().from(schema.employmentPeriod).where(eq(schema.employmentPeriod.employeeId, id)).orderBy(asc(schema.employmentPeriod.validFrom)),
        () => tx.select().from(schema.employeeCategory),
        () => tx.select().from(schema.employeeQualification).where(eq(schema.employeeQualification.employeeId, id)),
        () => loadStandards(tx));
      const user = emp.userId
        ? (await tx
            .select({ loginShortcode: schema.userAccount.loginShortcode, displayName: schema.userAccount.displayName, email: schema.userAccount.email })
            .from(schema.userAccount)
            .where(eq(schema.userAccount.id, emp.userId)))[0] ?? null
        : null;

      const versions: Record<string, unknown[] | null> = {};
      for (const [key, kind] of Object.entries(PERIOD_KINDS)) {
        versions[key] = kind.canSee(req, target)
          ? await tx.select().from(kind.table).where(eq(kind.table.employeeId, id)).orderBy(asc(kind.table.validFrom))
          : null;
      }

      // Hinweise zur Konsistenz (1.3: Overhead-Mitarbeiter gehören einem Overhead-Team an)
      const warnings: string[] = [];
      const currentPeriod = periodAt(periods.map((p) => ({ ...p, validFrom: isoDate(p.validFrom), validTo: p.validTo ? isoDate(p.validTo) : null })), today);
      const currentCat = cats.find((c) => c.id === currentPeriod?.categoryId);
      const currentTeam = org.teams.find((t) => t.id === teamAt(teams.map((t) => ({ ...t, validFrom: isoDate(t.validFrom) })), today));
      if (currentCat?.countsAs === 'overhead' && currentTeam && !currentTeam.isOverhead) {
        warnings.push('Overhead-Mitarbeiter sollten einem Overhead-Team ihrer Organisationseinheit angehören (1.3).');
      }
      if (currentCat?.countsAs === 'operative' && currentTeam?.isOverhead) {
        warnings.push('Operative Mitarbeiter in einem Overhead-Team zählen nicht in die FTE eines Ziel-Teams (3.1).');
      }
      if (currentCat?.isFreelancer && versions['freelancer-rates'] && versions['freelancer-rates'].length === 0) {
        warnings.push('Für freie Mitarbeiter fehlt der vereinbarte Stundensatz (2.1.1).');
      }

      return {
        ...emp,
        qualificationGroupIds: quals.map((q) => q.qualificationGroupId),
        user,
        status: statusOf(periods, today),
        teamAssignments: teams.map((a) => {
          const t = org.teams.find((x) => x.id === a.teamId);
          return { id: a.id, teamId: a.teamId, teamName: t?.name, orgUnitName: org.units.find((u) => u.id === t?.orgUnitId)?.name, validFrom: a.validFrom };
        }),
        employmentPeriods: periods.map((p) => {
          const fte = periodFte(weekOf(p), standardAt(isoDate(p.validFrom)));
          const cat = cats.find((c) => c.id === p.categoryId);
          return {
            ...p,
            weekMinutes: weekOf(p),
            categoryName: cat?.name,
            isFreelancer: cat?.isFreelancer ?? false,
            fte: fte.toFixed(4),
            employmentKind: employmentKind(fte),
          };
        }),
        salaryPeriods: versions['salary-periods'],
        freelancerRates: versions['freelancer-rates'],
        hourlyRates: versions['hourly-rates'],
        externalRates: versions['external-rates'],
        warnings,
        access: {
          canEdit,
          canSeeSalary: canEdit,
          canSeeExternalRates: versions['external-rates'] !== null,
          canManageLogin: req.auth.can('users.manage', {}),
        },
      };
    });
  });

  app.patch('/employees/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = GeneralBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const { target } = await loadEmployee(req, tx, id);
      req.auth.require('master.edit', target);
      try {
        await tx.update(schema.employee).set(body).where(eq(schema.employee.id, id));
      } catch (err) {
        conflictFrom(err, EMPLOYEE_CONFLICTS);
      }
      return { ok: true };
    });
  });

  app.put('/employees/:id/qualifications', async (req) => {
    const { id } = IdParams.parse(req.params);
    const { ids } = z.object({ ids: z.array(z.uuid()).max(20) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const { target } = await loadEmployee(req, tx, id);
      req.auth.require('master.edit', target);
      await tx.delete(schema.employeeQualification).where(eq(schema.employeeQualification.employeeId, id));
      if (ids.length > 0) {
        try {
          await tx
            .insert(schema.employeeQualification)
            .values([...new Set(ids)].map((q) => ({ tenantId: req.auth.tenantId, employeeId: id, qualificationGroupId: q })));
        } catch (err) {
          conflictFrom(err, {});
        }
      }
      return { ok: true };
    });
  });

  /** 2.1 Foto, im Browser verkleinert (max. ~300 kB) */
  app.put('/employees/:id/photo', { bodyLimit: 600_000 }, async (req) => {
    const { id } = IdParams.parse(req.params);
    const { photo } = z.object({ photo: z.string().max(400_000).regex(PHOTO_RE, 'Ungültiges Bildformat').nullable() }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const { target } = await loadEmployee(req, tx, id);
      req.auth.require('master.edit', target);
      await tx.update(schema.employee).set({ photo }).where(eq(schema.employee.id, id));
      return { ok: true };
    });
  });

  /* 2.1.1 Teamzuordnung „gültig ab“ ---------------------------------------------------------------- */
  app.post('/employees/:id/team-assignments', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = z.object({ teamId: z.uuid(), validFrom: zDate }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const { target, org } = await loadEmployee(req, tx, id);
      req.auth.require('master.edit', target);
      const team = org.teams.find((t) => t.id === body.teamId);
      if (!team || !team.active) throw new HttpError(400, 'validation', 'Team nicht gefunden oder inaktiv.');
      req.auth.require('master.edit', { teamId: team.id, orgUnitIds: org.pathOf(team.orgUnitId) });
      const existing = await tx.select().from(schema.employeeTeamAssignment).where(eq(schema.employeeTeamAssignment.employeeId, id));
      planAppend(existing.map((e) => ({ id: e.id, validFrom: e.validFrom, validTo: null })), isoDate(body.validFrom), null, await lockedThrough(tx, id));
      const [row] = await tx
        .insert(schema.employeeTeamAssignment)
        .values({ tenantId: req.auth.tenantId, employeeId: id, teamId: body.teamId, validFrom: body.validFrom })
        .returning({ id: schema.employeeTeamAssignment.id });
      // Kostenstelle der Lohnkosten folgt der OE (über das Team)
      await syncSalaryPostings(tx, req.auth.tenantId, id, monthStart(req.auth.today));
      return row;
    });
  });

  app.delete('/employees/:id/team-assignments/:vid', async (req) => {
    const { id, vid } = z.object({ id: z.uuid(), vid: z.uuid() }).parse(req.params);
    return req.auth.db(async (tx) => {
      const { target } = await loadEmployee(req, tx, id);
      req.auth.require('master.edit', target);
      const existing = await tx.select().from(schema.employeeTeamAssignment).where(eq(schema.employeeTeamAssignment.employeeId, id));
      if (existing.length <= 1) throw new HttpError(409, 'conflict', 'Die einzige Teamzuordnung kann nicht gelöscht werden.');
      planRemove(existing.map((e) => ({ id: e.id, validFrom: e.validFrom, validTo: null })), vid, req.auth.today);
      await tx.delete(schema.employeeTeamAssignment).where(eq(schema.employeeTeamAssignment.id, vid));
      return { ok: true };
    });
  });

  /* 2.1.2 Beschäftigungszeiträume ------------------------------------------------------------------- */
  app.post('/employees/:id/employment-periods', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = EmploymentBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const { target } = await loadEmployee(req, tx, id);
      req.auth.require('master.edit', target);
      const cat = await categoryOf(tx, body.categoryId);
      validateTerms(body, cat.isFreelancer);
      const existing = await tx.select().from(schema.employmentPeriod).where(eq(schema.employmentPeriod.employeeId, id));
      const plan = planAppend(existing, isoDate(body.validFrom), body.validTo ? isoDate(body.validTo) : null, await lockedThrough(tx, id));
      try {
        if (plan.end) await tx.update(schema.employmentPeriod).set({ validTo: plan.end.validTo }).where(eq(schema.employmentPeriod.id, plan.end.id));
        const [row] = await tx
          .insert(schema.employmentPeriod)
          .values({ tenantId: req.auth.tenantId, employeeId: id, ...employmentValues(body) })
          .returning({ id: schema.employmentPeriod.id });
        return row;
      } catch (err) {
        conflictFrom(err, {});
      }
    });
  });

  /** Austritt bzw. Ende eines Zeitraums setzen (null = wieder offen). */
  app.patch('/employees/:id/employment-periods/:vid/end', async (req) => {
    const { id, vid } = z.object({ id: z.uuid(), vid: z.uuid() }).parse(req.params);
    const { validTo } = z.object({ validTo: zDate.nullable() }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const { target } = await loadEmployee(req, tx, id);
      req.auth.require('master.edit', target);
      const existing = await tx.select().from(schema.employmentPeriod).where(eq(schema.employmentPeriod.employeeId, id));
      const row = existing.find((p) => p.id === vid);
      if (!row) throw new HttpError(404, 'not_found', 'Zeitraum nicht gefunden.');
      planEnd(row, validTo ? isoDate(validTo) : isoDate('9999-12-31'), await lockedThrough(tx, id), existing);
      try {
        await tx.update(schema.employmentPeriod).set({ validTo }).where(eq(schema.employmentPeriod.id, vid));
      } catch (err) {
        conflictFrom(err, {});
      }
      return { ok: true };
    });
  });

  app.delete('/employees/:id/employment-periods/:vid', async (req) => {
    const { id, vid } = z.object({ id: z.uuid(), vid: z.uuid() }).parse(req.params);
    return req.auth.db(async (tx) => {
      const { target } = await loadEmployee(req, tx, id);
      req.auth.require('master.edit', target);
      const existing = await tx.select().from(schema.employmentPeriod).where(eq(schema.employmentPeriod.employeeId, id));
      if (existing.length <= 1) throw new HttpError(409, 'conflict', 'Der einzige Beschäftigungszeitraum kann nicht gelöscht werden.');
      const plan = planRemove(existing, vid, req.auth.today);
      await tx.delete(schema.employmentPeriod).where(eq(schema.employmentPeriod.id, vid));
      if (plan.reopenId) await tx.update(schema.employmentPeriod).set({ validTo: null }).where(eq(schema.employmentPeriod.id, plan.reopenId));
      return { ok: true };
    });
  });

  /* 2.1.3 / 2.1.4 Lohnkosten und Stundensätze ------------------------------------------------------- */
  for (const [path, kind] of Object.entries(PERIOD_KINDS)) {
    app.post(`/employees/:id/${path}`, async (req) => {
      const { id } = IdParams.parse(req.params);
      const base = z.object({ validFrom: zDate, validTo: zDate.nullable().default(null) }).loose().parse(req.body);
      const { validFrom, validTo, ...rest } = base;
      const fields = kind.body.parse(rest);
      return req.auth.db(async (tx) => {
        const access = await loadEmployee(req, tx, id);
        if (!kind.canEdit(req, access.target)) throw new HttpError(403, 'forbidden', 'Dafür fehlt Ihnen die Berechtigung.');
        await kind.prepare?.(tx, fields, access);
        const all = await tx.select().from(kind.table).where(eq(kind.table.employeeId, id));
        const group = kind.group(extraValues(path, fields));
        const sameGroup = all.filter((r) => kind.group(r as unknown as Record<string, unknown>) === group);
        const plan = planAppend(sameGroup, isoDate(validFrom), validTo ? isoDate(validTo) : null, await lockedThrough(tx, id));
        try {
          if (plan.end) await tx.update(kind.table).set({ validTo: plan.end.validTo }).where(eq(kind.table.id, plan.end.id));
          const [row] = await tx
            .insert(kind.table)
            .values({ tenantId: req.auth.tenantId, employeeId: id, validFrom, validTo, ...extraValues(path, fields) } as never)
            .returning({ id: kind.table.id });
          // 2.1.3 Lohnkosten als Buchung ins Hauptbuch
          if (path === 'salary-periods') await syncSalaryPostings(tx, req.auth.tenantId, id, monthStart(req.auth.today));
          return row;
        } catch (err) {
          conflictFrom(err, {});
        }
      });
    });

    app.delete(`/employees/:id/${path}/:vid`, async (req) => {
      const { id, vid } = z.object({ id: z.uuid(), vid: z.uuid() }).parse(req.params);
      return req.auth.db(async (tx) => {
        const access = await loadEmployee(req, tx, id);
        if (!kind.canEdit(req, access.target)) throw new HttpError(403, 'forbidden', 'Dafür fehlt Ihnen die Berechtigung.');
        const all = await tx.select().from(kind.table).where(eq(kind.table.employeeId, id));
        const row = all.find((r) => r.id === vid);
        if (!row) throw new HttpError(404, 'not_found', 'Eintrag nicht gefunden.');
        const group = kind.group(row as unknown as Record<string, unknown>);
        const plan = planRemove(all.filter((r) => kind.group(r as unknown as Record<string, unknown>) === group), vid, req.auth.today);
        await tx.delete(kind.table).where(eq(kind.table.id, vid));
        if (plan.reopenId) await tx.update(kind.table).set({ validTo: null }).where(eq(kind.table.id, plan.reopenId));
        if (path === 'salary-periods') await syncSalaryPostings(tx, req.auth.tenantId, id, monthStart(req.auth.today));
        return { ok: true };
      });
    });
  }

  /* 1.5.2 Login verknüpfen: ein Login für alle Firmen, je Firma ein Mitarbeiter-Datensatz ------------- */
  app.post('/employees/:id/login', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = LoginBody.parse(req.body);
    req.auth.require('users.manage', {});
    return req.auth.db(async (tx) => {
      const { emp } = await loadEmployee(req, tx, id);
      if (emp.userId) throw new HttpError(409, 'conflict', 'Der Mitarbeiter ist bereits mit einem Login verknüpft.');
      const shortcode = body.loginShortcode.toUpperCase();
      let userId: string;
      if (body.mode === 'link') {
        const [u] = await tx.select({ id: schema.userAccount.id }).from(schema.userAccount).where(eq(schema.userAccount.loginShortcode, shortcode));
        if (!u) throw new HttpError(404, 'not_found', 'Kein Login mit diesem Kürzel gefunden.');
        userId = u.id;
      } else {
        if (config.AUTH_MODE === 'dev' && !body.password) throw new HttpError(400, 'validation', 'Für den lokalen Login ist ein Passwort nötig.');
        if (config.AUTH_MODE === 'password') zPassword.parse(body.password ?? '');
        if (config.AUTH_MODE === 'dev' && body.password && body.password.length < 8) throw new HttpError(400, 'validation', 'Das Passwort braucht mindestens 8 Zeichen.');
        try {
          const [u] = await tx
            .insert(schema.userAccount)
            .values({
              loginShortcode: shortcode,
              displayName: `${emp.firstName} ${emp.lastName}`,
              email: body.email ?? emp.businessEmail,
              devPasswordHash: body.password ? await hashPassword(body.password) : null,
            })
            .returning({ id: schema.userAccount.id });
          userId = u!.id;
        } catch (err) {
          conflictFrom(err, { user_account_login_shortcode_unique: 'Dieses Login-Kürzel ist bereits vergeben.' });
        }
      }
      try {
        await tx.update(schema.employee).set({ userId }).where(eq(schema.employee.id, id));
      } catch (err) {
        conflictFrom(err, EMPLOYEE_CONFLICTS);
      }
      // Mitgliedschaft in dieser Firma, mit Rolle „Mitarbeiter“ für die eigenen Daten
      const [membership] = await tx
        .select()
        .from(schema.tenantMembership)
        .where(and(eq(schema.tenantMembership.userId, userId), eq(schema.tenantMembership.tenantId, req.auth.tenantId)));
      let membershipId = membership?.id;
      if (!membership) {
        const [m] = await tx.insert(schema.tenantMembership).values({ tenantId: req.auth.tenantId, userId }).returning({ id: schema.tenantMembership.id });
        membershipId = m!.id;
      } else if (!membership.active) {
        await tx.update(schema.tenantMembership).set({ active: true }).where(eq(schema.tenantMembership.id, membership.id));
      }
      const [employeeRole] = await tx.select().from(schema.role).where(eq(schema.role.systemKey, 'employee'));
      const existingSelf = await tx
        .select()
        .from(schema.roleAssignment)
        .where(and(eq(schema.roleAssignment.membershipId, membershipId!), eq(schema.roleAssignment.roleId, employeeRole!.id)));
      if (existingSelf.length === 0) {
        await tx.insert(schema.roleAssignment).values({
          tenantId: req.auth.tenantId,
          membershipId: membershipId!,
          roleId: employeeRole!.id,
          scopeType: 'self',
          scopeId: null,
          validFrom: req.auth.today,
        });
      }
      return { ok: true };
    });
  });

  /** Passwort eines verknüpften Logins neu setzen (Passwort-Anmeldung); der Mitarbeiter ändert es danach selbst. */
  app.put('/employees/:id/login/password', async (req) => {
    const { id } = IdParams.parse(req.params);
    if (config.AUTH_MODE === 'oidc') throw new HttpError(404, 'not_found', 'Das Passwort verwaltet der zentrale Login-Dienst.');
    const { password } = z.object({ password: zPassword }).strict().parse(req.body);
    req.auth.require('users.manage', {});
    const userId = await req.auth.db(async (tx) => (await loadEmployee(req, tx, id)).emp.userId);
    if (!userId) throw new HttpError(409, 'conflict', 'Der Mitarbeiter hat kein Login.');
    await db.update(schema.userAccount).set({ devPasswordHash: await hashPassword(password) }).where(eq(schema.userAccount.id, userId));
    return { ok: true };
  });

  /** Login lösen: Zugang zu dieser Firma endet (Mitgliedschaft inaktiv), das Konto selbst bleibt bestehen. */
  app.delete('/employees/:id/login', async (req) => {
    const { id } = IdParams.parse(req.params);
    req.auth.require('users.manage', {});
    return req.auth.db(async (tx) => {
      const { emp } = await loadEmployee(req, tx, id);
      if (!emp.userId) return { ok: true };
      if (emp.userId === req.auth.userId) throw new HttpError(409, 'conflict', 'Das eigene Login kann nicht gelöst werden.');
      await tx.update(schema.employee).set({ userId: null }).where(eq(schema.employee.id, id));
      await tx
        .update(schema.tenantMembership)
        .set({ active: false })
        .where(and(eq(schema.tenantMembership.userId, emp.userId), eq(schema.tenantMembership.tenantId, req.auth.tenantId)));
      return { ok: true };
    });
  });

  /** Auswahllisten für Mitarbeiterformulare */
  app.get('/employees-lookups', async (req) => {
    req.auth.requireAnywhere('employee.view');
    return req.auth.db(async (tx) => {
      const org = await loadOrg(tx);
      const [cats, quals] = await inSeries(
        () => tx.select().from(schema.employeeCategory).orderBy(asc(schema.employeeCategory.name)),
        () => tx.select().from(schema.qualificationGroup).orderBy(asc(schema.qualificationGroup.name)));
      return {
        categories: cats.map((c) => ({ id: c.id, name: c.name, countsAs: c.countsAs, isFreelancer: c.isFreelancer, active: c.active })),
        qualificationGroups: quals.map((q) => ({ id: q.id, name: q.name, active: q.active })),
        orgUnits: org.units.map((u) => ({ id: u.id, name: u.name, parentId: u.parentId })),
        teams: org.teams.map((t) => ({ id: t.id, name: t.name, orgUnitId: t.orgUnitId, isOverhead: t.isOverhead, active: t.active })),
      };
    });
  });
}

