/**
 * 6.3 Kostenbuchung: eine Buchungsmaske für alle Kosten – Bezugszeitraum, Aufteilung auf Kostenstellen und
 * Phasen, regelmäßige Wiederholung, Kennzeichen „geplant“; Tabellenmaske (Stapel) und CSV-Import mit festem
 * Feldsatz. Ergebnis ist das Hauptbuch (2.2). Kosten negativ, Erlöse nur aus Rechnungen (7.2), Personalkosten
 * nur aus dem Mitarbeiterstamm (2.1.3) – Ausnahme: Unterkonten zu 1000 für Rechnungen freier Mitarbeiter (2.1.1).
 */
import { inSeries, schema, syncAllSalaryPostings, syncCostBookingPostings, type Db, type Tx } from '@pulse/db';
import { isoDate, monthStart, type Interval } from '@pulse/domain';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config';
import { authenticate, HttpError } from '../context';
import { lockedThrough } from '../lib/org';
import { conflictFrom, IdParams, zDate, zText } from '../lib/validation';

const zPct = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).replace(',', '.'))
  .refine((v) => /^\d{1,3}(\.\d{1,4})?$/.test(v) && Number(v) > 0 && Number(v) <= 100, 'Anteil in % (0–100)');

const Split = z
  .object({ orgUnitId: z.uuid().nullable().default(null), projectId: z.uuid().nullable().default(null), phaseId: z.uuid().nullable().default(null), sharePct: zPct })
  .strict();

const BookingBody = z
  .object({
    text: z.string().trim().min(1).max(300),
    documentNo: zText(50),
    documentDate: zDate,
    costTypeId: z.uuid(),
    /** Betrag als positive Zahl in Cent; Gutschrift → isCredit */
    amountCents: z.number().int().min(1).max(10_000_000_000),
    isCredit: z.boolean().default(false),
    isPlanned: z.boolean().default(false),
    isImputed: z.boolean().default(false),
    mode: z.enum(['once', 'spread', 'recurring']).default('once'),
    interval: z.enum(['once', 'daily', 'weekly', 'monthly', 'quarterly', 'yearly']).default('once'),
    periodFrom: zDate.nullable().default(null),
    periodTo: zDate.nullable().default(null),
    recurrenceUntil: zDate.nullable().default(null),
    vatRatePct: z.union([z.string(), z.number()]).transform((v) => String(v).replace(',', '.')).nullable().default(null),
    dueDate: zDate.nullable().default(null),
    splits: z.array(Split).min(1).max(50),
  })
  .strict();
type Booking = z.infer<typeof BookingBody>;

/** Prüft eine Buchung fachlich; liefert die Werte für die Tabelle. */
async function validate(tx: Tx, b: Booking, source: 'manual' | 'import') {
  const [ct] = await tx.select().from(schema.costType).where(eq(schema.costType.id, b.costTypeId));
  if (!ct || !ct.active) throw new HttpError(400, 'validation', 'Kostenart nicht gefunden oder inaktiv.');
  if (ct.kpiType === 'revenue') throw new HttpError(400, 'validation', 'Erlöse entstehen nur aus den Rechnungen der App (7.2).');
  if (ct.kpiType === 'personnel') {
    if (ct.templateNumber === 1000) throw new HttpError(400, 'validation', 'Personalkosten kommen ausschließlich aus dem Mitarbeiterstamm (2.1.3).');
    if (source === 'import') throw new HttpError(400, 'validation', 'Personalkosten werden nicht importiert (6.3).');
    if (b.splits.some((s) => s.projectId)) throw new HttpError(400, 'validation', 'Rechnungen freier Mitarbeiter gehen auf die Organisationseinheit, nicht aufs Projekt (2.1.1).');
  }
  const sum = b.splits.reduce((s, x) => s + Number(x.sharePct), 0);
  if (Math.abs(sum - 100) > 1e-9) throw new HttpError(400, 'validation', 'Die Aufteilung muss zusammen 100 % ergeben.');
  for (const s of b.splits) {
    if ((s.orgUnitId === null) === (s.projectId === null)) throw new HttpError(400, 'validation', 'Je Zeile genau eine Kostenstelle: Organisationseinheit oder Projekt (2.2).');
    if (s.projectId) {
      const [p] = await tx.select().from(schema.project).where(eq(schema.project.id, s.projectId));
      if (!p) throw new HttpError(400, 'validation', 'Projekt nicht gefunden.');
      if (p.timeBookingRule === 'locked' && p.status === 'completed') throw new HttpError(409, 'not_bookable', `${p.number} ist abgeschlossen und gesperrt.`);
      if (s.phaseId) {
        const phases = await tx.select().from(schema.phase).where(eq(schema.phase.projectId, p.id));
        const ph = phases.find((x) => x.id === s.phaseId);
        if (!ph) throw new HttpError(400, 'validation', 'Die Phase gehört nicht zum Projekt.');
        if (phases.some((x) => x.parentId === ph.id)) throw new HttpError(400, 'validation', 'Auf übergeordnete Phasen wird nicht gebucht (5.1.1).');
        if (ph.activeMode !== 'all' && ph.activeMode !== 'costs_revenue_only') throw new HttpError(409, 'not_bookable', `Auf „${ph.name}“ sind keine Kosten erlaubt.`);
      }
    }
  }
  if (b.mode === 'spread' && (!b.periodFrom || !b.periodTo || b.periodTo < b.periodFrom)) throw new HttpError(400, 'validation', 'Bezugszeitraum von–bis angeben.');
  if (b.mode === 'recurring' && (!b.recurrenceUntil || b.recurrenceUntil < b.documentDate || b.interval === 'once')) {
    throw new HttpError(400, 'validation', 'Wiederholung: Intervall und Ende angeben.');
  }
  const locked = await lockedThrough(tx);
  const firstDate = b.mode === 'spread' ? b.periodFrom! : b.documentDate;
  if (locked && firstDate <= locked) throw new HttpError(409, 'in_locked_period', `Der Zeitraum bis ${locked} ist gesperrt.`);
  return {
    text: b.text,
    documentNo: b.documentNo ?? null,
    documentDate: b.documentDate,
    costTypeId: b.costTypeId,
    amountCents: b.isCredit ? b.amountCents : -b.amountCents,
    isPlanned: b.isPlanned,
    isImputed: b.isImputed,
    mode: b.mode,
    interval: b.mode === 'once' ? ('once' as Interval) : b.interval,
    periodFrom: b.mode === 'spread' ? b.periodFrom : null,
    periodTo: b.mode === 'spread' ? b.periodTo : null,
    recurrenceUntil: b.mode === 'recurring' ? b.recurrenceUntil : null,
    vatRatePct: b.vatRatePct,
    dueDate: b.dueDate,
    source,
  };
}

async function create(tx: Tx, tenantId: string, b: Booking, source: 'manual' | 'import', importRef: string | null = null) {
  const values = await validate(tx, b, source);
  const [row] = await tx.insert(schema.costBooking).values({ ...values, tenantId, importRef }).returning({ id: schema.costBooking.id });
  await tx.insert(schema.costBookingSplit).values(b.splits.map((s) => ({ ...s, tenantId, costBookingId: row!.id })));
  await syncCostBookingPostings(tx, tenantId, row!.id);
  return row!.id;
}

/* CSV-Import (6.3): fester Feldsatz, Pflicht: Buchungstext, Datum, Intervall, Betrag, Kostenart ------- */

const CSV_FIELDS = ['Buchungstext', 'Datum', 'Intervall', 'Betrag', 'Kostenart', 'Bis', 'Kostenstelle', 'Phase', 'Belegnummer', 'Geplant'] as const;
const INTERVALS: Record<string, Interval> = {
  einmalig: 'once',
  täglich: 'daily',
  woechentlich: 'weekly',
  wöchentlich: 'weekly',
  monatlich: 'monthly',
  vierteljährlich: 'quarterly',
  quartal: 'quarterly',
  jährlich: 'yearly',
};

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let cur: string[] = [];
  let cell = '';
  let quoted = false;
  const t = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ';') { cur.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      cur.push(cell); cell = '';
      if (cur.some((x) => x.trim() !== '')) rows.push(cur);
      cur = [];
    } else cell += c;
  }
  cur.push(cell);
  if (cur.some((x) => x.trim() !== '')) rows.push(cur);
  return rows;
}

const parseDate = (v: string) => {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(v.trim()) ?? null;
  const iso = m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : v.trim();
  return isoDate(iso);
};
const parseAmount = (v: string) => {
  const s = v.trim().replace(/\s|€/g, '').replace(/\./g, '').replace(',', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error(`Betrag „${v}“ ungültig`);
  const [i, f = ''] = s.replace('-', '').split('.');
  return { cents: Number(i) * 100 + Number(f.padEnd(2, '0')), negative: s.startsWith('-') };
};

export async function costRoutes(app: FastifyInstance, opts: { db: Db; config: Config }): Promise<void> {
  app.addHook('preHandler', authenticate(opts.db, opts.config));

  app.get('/costs', async (req) => {
    req.auth.require('costs.book', {});
    const q = z.object({ from: zDate.optional(), to: zDate.optional() }).parse(req.query);
    return req.auth.db(async (tx) => {
      // Lohnkosten bis zum laufenden Monat fortschreiben (Monatswechsel)
      const [max] = await tx.select({ m: sql<string | null>`max(${schema.posting.month})` }).from(schema.posting).where(eq(schema.posting.sourceType, 'salary'));
      if (!max?.m || max.m < monthStart(req.auth.today)) await syncAllSalaryPostings(tx, req.auth.tenantId, monthStart(req.auth.today));
      const conds = [];
      if (q.from) conds.push(gte(schema.costBooking.documentDate, q.from));
      if (q.to) conds.push(lte(schema.costBooking.documentDate, q.to));
      const bookings = await tx.select().from(schema.costBooking).where(conds.length ? and(...conds) : undefined).orderBy(desc(schema.costBooking.documentDate), desc(schema.costBooking.createdAt));
      const ids = bookings.map((b) => b.id);
      const none = ['00000000-0000-0000-0000-000000000000'];
      const [splits, types, units, projects, phases] = await inSeries(
        () => tx.select().from(schema.costBookingSplit).where(inArray(schema.costBookingSplit.costBookingId, ids.length ? ids : none)),
        () => tx.select().from(schema.costType),
        () => tx.select({ id: schema.orgUnit.id, name: schema.orgUnit.name }).from(schema.orgUnit),
        () => tx.select({ id: schema.project.id, number: schema.project.number, name: schema.project.name }).from(schema.project),
        () => tx.select({ id: schema.phase.id, code: schema.phase.code, name: schema.phase.name }).from(schema.phase),
      );
      return bookings.map((b) => {
        const t = types.find((x) => x.id === b.costTypeId);
        return {
          ...b,
          costType: t ? `${t.number} ${t.name}` : '',
          splits: splits
            .filter((s) => s.costBookingId === b.id)
            .map((s) => {
              const p = projects.find((x) => x.id === s.projectId);
              const ph = phases.find((x) => x.id === s.phaseId);
              return {
                ...s,
                label: s.orgUnitId ? units.find((u) => u.id === s.orgUnitId)?.name : `${p?.number} ${p?.name}${ph ? ` · ${ph.code ?? ''} ${ph.name}` : ''}`,
              };
            }),
        };
      });
    });
  });

  /** Hauptbuch je Monat und Kostenart (Kontrolle der Verteilung). */
  app.get('/postings/summary', async (req) => {
    req.auth.require('costs.book', {});
    const q = z.object({ year: z.coerce.number().int().min(2000).max(2100) }).parse(req.query);
    return req.auth.db(async (tx) => {
      const rows = await tx
        .select({
          month: schema.posting.month,
          number: schema.costType.number,
          name: schema.costType.name,
          planned: schema.posting.isPlanned,
          amount: sql<string>`sum(${schema.posting.amountCents})`,
        })
        .from(schema.posting)
        .innerJoin(schema.costType, eq(schema.costType.id, schema.posting.costTypeId))
        .where(and(gte(schema.posting.month, `${q.year}-01-01`), lte(schema.posting.month, `${q.year}-12-01`)))
        .groupBy(schema.posting.month, schema.costType.number, schema.costType.name, schema.posting.isPlanned)
        .orderBy(asc(schema.costType.number), asc(schema.posting.month));
      return rows.map((r) => ({ ...r, amountCents: Number(r.amount) }));
    });
  });

  app.get('/costs-lookups', async (req) => {
    req.auth.require('costs.book', {});
    return req.auth.db(async (tx) => {
      const [types, units, projects, phases] = await inSeries(
        () => tx.select().from(schema.costType).where(eq(schema.costType.active, true)).orderBy(asc(schema.costType.number)),
        () => tx.select({ id: schema.orgUnit.id, name: schema.orgUnit.name }).from(schema.orgUnit).orderBy(asc(schema.orgUnit.name)),
        () => tx.select({ id: schema.project.id, number: schema.project.number, name: schema.project.name, status: schema.project.status }).from(schema.project).orderBy(desc(schema.project.number)),
        () => tx.select().from(schema.phase).orderBy(asc(schema.phase.sort)),
      );
      const parents = new Set(phases.map((p) => p.parentId).filter(Boolean));
      return {
        costTypes: types
          .filter((t) => t.kpiType !== 'revenue' && t.templateNumber !== 1000)
          .map((t) => ({ id: t.id, number: t.number, name: t.name, kpiType: t.kpiType, isImputed: t.isImputed, isPassThrough: t.isPassThrough, bookable: !types.some((c) => c.parentId === t.id) || t.templateNumber === null })),
        orgUnits: units,
        projects: projects.filter((p) => p.status !== 'rejected'),
        phases: phases
          .filter((p) => !parents.has(p.id) && (p.activeMode === 'all' || p.activeMode === 'costs_revenue_only'))
          .map((p) => ({ id: p.id, projectId: p.projectId, name: `${p.code ? `${p.code} ` : ''}${p.name}` })),
      };
    });
  });

  app.post('/costs', async (req) => {
    req.auth.require('costs.book', {});
    const body = BookingBody.parse(req.body);
    return req.auth.db(async (tx) => ({ id: await create(tx, req.auth.tenantId, body, 'manual') }));
  });

  /** Tabellenmaske: viele Belege auf einmal, alles oder nichts. */
  app.post('/costs/batch', async (req) => {
    req.auth.require('costs.book', {});
    const { bookings } = z.object({ bookings: z.array(BookingBody).min(1).max(500) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const ids: string[] = [];
      for (const [i, b] of bookings.entries()) {
        try {
          ids.push(await create(tx, req.auth.tenantId, b, 'manual'));
        } catch (e) {
          if (e instanceof HttpError) throw new HttpError(e.statusCode, e.code, `Zeile ${i + 1}: ${e.message}`);
          throw e;
        }
      }
      return { count: ids.length };
    });
  });

  app.put('/costs/:id', async (req) => {
    req.auth.require('costs.book', {});
    const { id } = IdParams.parse(req.params);
    const body = BookingBody.parse(req.body);
    return req.auth.db(async (tx) => {
      const [existing] = await tx.select().from(schema.costBooking).where(eq(schema.costBooking.id, id));
      if (!existing) throw new HttpError(404, 'not_found', 'Buchung nicht gefunden.');
      const locked = await lockedThrough(tx);
      if (locked && (existing.periodFrom ?? existing.documentDate) <= locked) throw new HttpError(409, 'in_locked_period', `Der Zeitraum bis ${locked} ist gesperrt.`);
      const values = await validate(tx, body, existing.source as 'manual' | 'import');
      await tx.update(schema.costBooking).set(values).where(eq(schema.costBooking.id, id));
      await tx.delete(schema.costBookingSplit).where(eq(schema.costBookingSplit.costBookingId, id));
      await tx.insert(schema.costBookingSplit).values(body.splits.map((s) => ({ ...s, tenantId: req.auth.tenantId, costBookingId: id })));
      await syncCostBookingPostings(tx, req.auth.tenantId, id);
      return { ok: true };
    });
  });

  app.delete('/costs/:id', async (req) => {
    req.auth.require('costs.book', {});
    const { id } = IdParams.parse(req.params);
    return req.auth.db(async (tx) => {
      const [existing] = await tx.select().from(schema.costBooking).where(eq(schema.costBooking.id, id));
      if (!existing) throw new HttpError(404, 'not_found', 'Buchung nicht gefunden.');
      const locked = await lockedThrough(tx);
      if (locked && (existing.periodFrom ?? existing.documentDate) <= locked) throw new HttpError(409, 'in_locked_period', `Der Zeitraum bis ${locked} ist gesperrt.`);
      try {
        await tx.delete(schema.costBooking).where(eq(schema.costBooking.id, id));
      } catch (e) {
        conflictFrom(e, {});
      }
      await syncCostBookingPostings(tx, req.auth.tenantId, id);
      return { ok: true };
    });
  });

  /** CSV-Import mit Vorschau (commit=false) und Übernahme (commit=true, nur ohne Fehler). */
  app.post('/costs/import', { bodyLimit: 2_000_000 }, async (req) => {
    req.auth.require('costs.book', {});
    const body = z.object({ csv: z.string().min(1).max(2_000_000), commit: z.boolean().default(false) }).strict().parse(req.body);
    return req.auth.db(async (tx) => {
      const rows = parseCsv(body.csv);
      if (rows.length < 2) throw new HttpError(400, 'validation', 'Die Datei braucht eine Kopfzeile und mindestens eine Buchung.');
      const header = rows[0]!.map((h) => h.trim().toLowerCase());
      const col = (name: string) => header.indexOf(name.toLowerCase());
      const missing = ['Buchungstext', 'Datum', 'Intervall', 'Betrag', 'Kostenart'].filter((f) => col(f) < 0);
      if (missing.length) throw new HttpError(400, 'validation', `Pflichtspalten fehlen: ${missing.join(', ')}. Erwartet: ${CSV_FIELDS.join(';')}`);
      const [types, units, projects, phases] = await inSeries(
        () => tx.select().from(schema.costType),
        () => tx.select().from(schema.orgUnit),
        () => tx.select().from(schema.project),
        () => tx.select().from(schema.phase),
      );
      const root = units.find((u) => u.parentId === null)!;
      const preview: { line: number; text: string; date: string; amountCents: number; costType: string; center: string; error: string | null; booking?: Booking }[] = [];
      for (const [i, r] of rows.slice(1).entries()) {
        const get = (f: string) => (col(f) >= 0 ? (r[col(f)] ?? '').trim() : '');
        try {
          const ct = types.find((t) => String(t.number) === get('Kostenart').split(' ')[0]);
          if (!ct) throw new Error(`Kostenart „${get('Kostenart')}“ unbekannt`);
          const interval = INTERVALS[get('Intervall').toLowerCase()] ?? (get('Intervall') === '' ? 'once' : null);
          if (!interval) throw new Error(`Intervall „${get('Intervall')}“ unbekannt (einmalig, täglich, monatlich, vierteljährlich, jährlich)`);
          const date = parseDate(get('Datum'));
          const amount = parseAmount(get('Betrag'));
          const centerText = get('Kostenstelle');
          const proj = centerText ? projects.find((p) => p.number === centerText) : undefined;
          const unit = centerText ? units.find((u) => u.name.toLowerCase() === centerText.toLowerCase()) : root;
          if (!proj && !unit) throw new Error(`Kostenstelle „${centerText}“ unbekannt (Projektnummer oder Name der Organisationseinheit)`);
          const ph = proj && get('Phase') ? phases.find((p) => p.projectId === proj.id && (p.code === get('Phase') || p.name === get('Phase'))) : undefined;
          if (proj && get('Phase') && !ph) throw new Error(`Phase „${get('Phase')}“ nicht im Projekt ${proj.number}`);
          const until = get('Bis') ? parseDate(get('Bis')) : null;
          const booking: Booking = BookingBody.parse({
            text: get('Buchungstext'),
            documentNo: get('Belegnummer') || null,
            documentDate: date,
            costTypeId: ct.id,
            amountCents: amount.cents,
            isCredit: amount.negative,
            isPlanned: /^(ja|x|1|true)$/i.test(get('Geplant')),
            mode: interval === 'once' ? 'once' : until ? 'spread' : 'once',
            interval: interval === 'once' ? 'once' : interval,
            periodFrom: interval !== 'once' && until ? date : null,
            periodTo: interval !== 'once' && until ? until : null,
            splits: [{ orgUnitId: proj ? null : unit!.id, projectId: proj?.id ?? null, phaseId: ph?.id ?? null, sharePct: '100' }],
          });
          await validate(tx, booking, 'import');
          preview.push({ line: i + 2, text: booking.text, date, amountCents: amount.negative ? amount.cents : -amount.cents, costType: `${ct.number} ${ct.name}`, center: proj ? `${proj.number}${ph ? ` · ${ph.name}` : ''}` : unit!.name, error: null, booking });
        } catch (e) {
          preview.push({ line: i + 2, text: get('Buchungstext'), date: get('Datum'), amountCents: 0, costType: get('Kostenart'), center: get('Kostenstelle'), error: e instanceof Error ? e.message : 'ungültig' });
        }
      }
      const errors = preview.filter((p) => p.error).length;
      if (body.commit) {
        if (errors > 0) throw new HttpError(400, 'validation', `${errors} Zeile(n) mit Fehlern – bitte korrigieren.`);
        const ref = `CSV ${new Date().toISOString().slice(0, 16)}`;
        for (const p of preview) await create(tx, req.auth.tenantId, p.booking!, 'import', ref);
      }
      return { rows: preview.map(({ booking: _b, ...rest }) => rest), errors, committed: body.commit };
    });
  });
}
