/**
 * Ersteinrichtung – nur mit SETUP_TOKEN und nur bei leerem Mandanten-Katalog.
 * Legt Firma, vorbelegte Rollen, ersten Zugang mit Rolle Geschäftsführung an.
 */
import { Hono } from 'hono';
import { count } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { connect, permission, role, rolePermission, roleAssignment, tenant, userAccount } from '@pulse/db-d1';
import type { Env } from '../env';
import { hashPassword } from '../lib/password';

export const setup = new Hono<{ Bindings: Env }>();

const SetupBody = z.object({
  token: z.string().min(12),
  tenant: z.object({
    name: z.string().min(2),
    shortCode: z.string().optional(),
    country: z.string().length(2).default('DE'),
  }),
  admin: z.object({
    shortcode: z.string().min(2).max(10),
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    email: z.string().email(),
    password: z.string().min(10, 'Passwort mindestens 10 Zeichen'),
  }),
});

const SEED_PERMISSIONS: Array<[string, string]> = [
  ['settings.edit', 'Einstellungen bearbeiten'],
  ['users.manage', 'Zugänge und Rollen verwalten'],
  ['master.edit', 'Stammdaten pflegen'],
  ['employee.view', 'Mitarbeiter sehen'],
  ['org.view', 'Organisation sehen'],
  ['project.view', 'Projekte sehen'],
  ['project.create', 'Projekte anlegen'],
  ['project.edit', 'Projekte bearbeiten'],
  ['invoice_out.create', 'Ausgangsrechnungen erstellen'],
  ['invoice_out.approve', 'Ausgangsrechnungen freigeben'],
  ['invoice_out.approve_large', 'Große Rechnungen freigeben'],
  ['payments.manage', 'Zahlungen verwalten'],
  ['targets.edit', 'Ziele pflegen'],
  ['forecast.edit', 'Forecast pflegen'],
  ['absence.view', 'Abwesenheiten sehen'],
  ['absence.approve', 'Abwesenheiten genehmigen'],
  ['taskplan.edit', 'Quartalsplan pflegen'],
  ['taskplan.approve', 'Quartalsplan freigeben'],
];

setup.get('/required', async (c) => {
  const db = connect(c.env.DB);
  const [t] = await db.select({ n: count() }).from(tenant);
  return c.json({ setupRequired: (t?.n ?? 0) === 0 });
});

setup.post('/', async (c) => {
  if (!c.env.SETUP_TOKEN) return c.json({ error: 'setup_disabled' }, 400);
  const parsed = SetupBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid', issues: parsed.error.issues }, 400);
  if (parsed.data.token !== c.env.SETUP_TOKEN) return c.json({ error: 'bad_token' }, 403);

  const db = connect(c.env.DB);
  const [t] = await db.select({ n: count() }).from(tenant);
  if ((t?.n ?? 0) > 0) return c.json({ error: 'already_set_up' }, 409);

  // Rechte-Katalog füllen (idempotent).
  for (const [code, description] of SEED_PERMISSIONS) {
    await db.insert(permission).values({ code, description }).onConflictDoNothing();
  }

  const now = new Date().toISOString();
  const tenantId = uuidv7();
  await db.insert(tenant).values({
    id: tenantId,
    name: parsed.data.tenant.name,
    shortCode: parsed.data.tenant.shortCode ?? null,
    country: parsed.data.tenant.country,
    createdAt: now,
    updatedAt: now,
  });

  // Vorbelegte Rolle Geschäftsführung = alle Rechte.
  const ceoRoleId = uuidv7();
  await db.insert(role).values({
    id: ceoRoleId,
    tenantId,
    name: 'Geschäftsführung',
    systemKey: 'ceo',
    createdAt: now,
    updatedAt: now,
  });
  for (const [code] of SEED_PERMISSIONS) {
    await db.insert(rolePermission).values({ tenantId, roleId: ceoRoleId, permissionCode: code });
  }

  const userId = uuidv7();
  const passwordHash = await hashPassword(parsed.data.admin.password);
  await db.insert(userAccount).values({
    id: userId,
    tenantId,
    shortcode: parsed.data.admin.shortcode,
    email: parsed.data.admin.email,
    passwordHash,
    employeeId: null,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(roleAssignment).values({
    id: uuidv7(),
    tenantId,
    userId,
    roleId: ceoRoleId,
    scope: 'tenant',
    scopeId: null,
    validFrom: now.slice(0, 10),
    validUntil: null,
    createdAt: now,
    updatedAt: now,
  });

  return c.json({ ok: true, tenantId, userId });
});
