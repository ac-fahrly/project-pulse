/**
 * Einrichtung, minimal für Phase 2 (11.2, 1.1): Firmenstammdaten, Bankverbindungen, Firmenstandard der
 * Wochenarbeitszeit („gültig ab“, 2.1.2) und halbe Feiertage am 24./31.12. (2.4).
 */
import { schema, type Db } from '@pulse/db';
import { assertCanAppendVersion, isoDate, VersioningError } from '@pulse/domain';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { lockedThrough } from '../lib/org';
import { assertHolidayRegion, conflictFrom, IdParams, zDate, zName, zText } from '../lib/validation';

const CompanyBody = z
  .object({
    name: zName(200),
    country: z.string().length(2),
    region: zText(10),
    street: zText(),
    postalCode: zText(20),
    city: zText(),
    phone: zText(50),
    email: zText(200),
    website: zText(200),
    taxNumber: zText(30),
    vatId: zText(30),
  })
  .partial()
  .strict();

const IBAN_RE = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/;
const BankBody = z
  .object({
    name: zName(100),
    iban: z
      .string()
      .transform((v) => v.replace(/\s+/g, '').toUpperCase())
      .refine((v) => IBAN_RE.test(v) && ibanChecksumOk(v), 'Ungültige IBAN'),
    bic: zText(11),
    isDefault: z.boolean().default(false),
  })
  .strict();

/** Prüfziffer nach ISO 13616 (Modulo 97). */
export function ibanChecksumOk(iban: string): boolean {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of rearranged) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of v) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

export async function settingsRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  app.get('/settings/company', async (req) => {
    req.auth.require('settings.edit', {});
    return req.auth.db(async (tx) => {
      const [t] = await tx.select().from(schema.tenant).where(eq(schema.tenant.id, req.auth.tenantId));
      const [profile] = await tx.select().from(schema.tenantProfile);
      const [options] = await tx.select().from(schema.tenantOptions);
      const banks = await tx.select().from(schema.bankAccount).orderBy(asc(schema.bankAccount.name));
      const standards = await tx.select().from(schema.workTimeStandard).orderBy(asc(schema.workTimeStandard.validFrom));
      return {
        tenant: { name: t!.name, country: t!.country, region: t!.region, firstFiscalYear: t!.firstFiscalYear, isDemo: t!.isDemo },
        profile,
        options: { halfDayDec24: options?.halfDayDec24 ?? true, halfDayDec31: options?.halfDayDec31 ?? true },
        bankAccounts: banks,
        workTimeStandards: standards.map((s) => ({ id: s.id, validFrom: s.validFrom, weeklyMinutes: s.weeklyMinutes })),
      };
    });
  });

  app.put('/settings/company', async (req) => {
    req.auth.require('settings.edit', {});
    const body = CompanyBody.parse(req.body);
    const { name, country, region, ...profile } = body;
    return req.auth.db(async (tx) => {
      const [t] = await tx.select().from(schema.tenant).where(eq(schema.tenant.id, req.auth.tenantId));
      assertHolidayRegion(country ?? t!.country, region !== undefined ? region : t!.region);
      const tenantPatch = Object.fromEntries(Object.entries({ name, country, region }).filter(([, v]) => v !== undefined));
      if (Object.keys(tenantPatch).length > 0) await tx.update(schema.tenant).set(tenantPatch).where(eq(schema.tenant.id, req.auth.tenantId));
      if (Object.keys(profile).length > 0) await tx.update(schema.tenantProfile).set(profile).where(eq(schema.tenantProfile.tenantId, req.auth.tenantId));
      return { ok: true };
    });
  });

  /** 6.1 Prüfstufen und Grenzwerte der Zeiterfassung (Tarif- oder Betriebsvereinbarungen abbildbar). */
  app.get('/settings/time', async (req) => {
    req.auth.require('settings.edit', {});
    return req.auth.db(async (tx) => {
      const [o] = await tx.select().from(schema.tenantOptions);
      return {
        breakCheckLevel: o!.breakCheckLevel,
        workTimeCheckLevel: o!.workTimeCheckLevel,
        dailyWarnMinutes: o!.dailyWarnMinutes,
        dailyMaxMinutes: o!.dailyMaxMinutes,
        restMinutes: o!.restMinutes,
        averageWeeks: o!.averageWeeks,
        ownEntryEditDays: o!.ownEntryEditDays,
      };
    });
  });

  app.put('/settings/time', async (req) => {
    req.auth.require('settings.edit', {});
    const lvl = z.enum(['off', 'warn', 'block']);
    const body = z
      .object({
        breakCheckLevel: lvl,
        workTimeCheckLevel: lvl,
        dailyWarnMinutes: z.number().int().min(60).max(1440),
        dailyMaxMinutes: z.number().int().min(60).max(1440),
        restMinutes: z.number().int().min(0).max(1440),
        averageWeeks: z.number().int().min(1).max(52),
        ownEntryEditDays: z.number().int().min(0).max(366),
      })
      .partial()
      .strict()
      .parse(req.body);
    return req.auth.db(async (tx) => {
      try {
        await tx.update(schema.tenantOptions).set(body).where(eq(schema.tenantOptions.tenantId, req.auth.tenantId));
      } catch (e) {
        conflictFrom(e, { tenant_options_worktime_ck: 'Die Grenzwerte passen nicht zusammen (Warnung ≤ Höchstwert).' });
      }
      return { ok: true };
    });
  });

  app.put('/settings/holiday-options', async (req) => {
    req.auth.require('settings.edit', {});
    const body = z.object({ halfDayDec24: z.boolean(), halfDayDec31: z.boolean() }).partial().strict().parse(req.body);
    return req.auth.db(async (tx) => {
      await tx.update(schema.tenantOptions).set(body).where(eq(schema.tenantOptions.tenantId, req.auth.tenantId));
      return { ok: true };
    });
  });

  /** 2.1.2 neuer Firmenstandard ab Datum – ändert die FTE der Vergangenheit nicht. */
  app.post('/settings/work-time-standards', async (req) => {
    req.auth.require('settings.edit', {});
    const body = z.object({ validFrom: zDate, weeklyMinutes: z.number().int().min(60).max(4200) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const existing = await tx.select().from(schema.workTimeStandard);
      try {
        assertCanAppendVersion(existing.map((e) => ({ validFrom: isoDate(e.validFrom) })), isoDate(body.validFrom), await lockedThrough(tx));
      } catch (e) {
        if (e instanceof VersioningError) throw new HttpError(409, e.code, e.message);
        throw e;
      }
      const [row] = await tx
        .insert(schema.workTimeStandard)
        .values({ ...body, tenantId: req.auth.tenantId })
        .returning({ id: schema.workTimeStandard.id });
      return row;
    });
  });

  app.post('/settings/bank-accounts', async (req) => {
    req.auth.require('settings.edit', {});
    const body = BankBody.parse(req.body);
    return req.auth.db(async (tx) => {
      if (body.isDefault) await tx.update(schema.bankAccount).set({ isDefault: false });
      try {
        const [row] = await tx.insert(schema.bankAccount).values({ ...body, tenantId: req.auth.tenantId }).returning({ id: schema.bankAccount.id });
        return row;
      } catch (e) {
        conflictFrom(e, { bank_account_tenant_iban_uq: 'Diese IBAN ist bereits hinterlegt.' });
      }
    });
  });

  app.patch('/settings/bank-accounts/:id', async (req) => {
    req.auth.require('settings.edit', {});
    const { id } = IdParams.parse(req.params);
    const body = BankBody.partial().strict().parse(req.body);
    return req.auth.db(async (tx) => {
      if (body.isDefault) await tx.update(schema.bankAccount).set({ isDefault: false });
      try {
        await tx.update(schema.bankAccount).set(body).where(eq(schema.bankAccount.id, id));
      } catch (e) {
        conflictFrom(e, { bank_account_tenant_iban_uq: 'Diese IBAN ist bereits hinterlegt.' });
      }
      return { ok: true };
    });
  });

  app.delete('/settings/bank-accounts/:id', async (req) => {
    req.auth.require('settings.edit', {});
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      try {
        await tx.delete(schema.bankAccount).where(eq(schema.bankAccount.id, id));
      } catch (e) {
        conflictFrom(e, {});
      }
      return { ok: true };
    });
  });
}
