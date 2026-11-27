/**
 * Ersteinrichtung einer leeren Installation (Betrieb ohne Demodaten, 26.11.2026): erste Firma mit Grundausstattung
 * und erster Zugang mit der Rolle Geschäftsführung (Mandant). Läuft als pulse_app: die Firma selbst legt die Funktion
 * `pulse_create_first_tenant()` an (nur bei leerer Installation), alles Weitere mit gesetztem Mandanten (1.5.1).
 */
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../client';
import { employee, roleAssignment, tenantMembership, tenantProfile, userAccount } from '../schema/index';
import { initTenant } from '../tenant-setup';

export interface FirstTenantInput {
  company: { name: string; street?: string | null; postalCode?: string | null; city?: string | null; region: string | null; firstFiscalYear: number };
  admin: { firstName: string; lastName: string; shortcode: string; email: string; passwordHash: string };
  /** Stichtag (gültig ab der Rolle) */
  today: string;
}

export class SetupDoneError extends Error {
  constructor() {
    super('Die Installation ist bereits eingerichtet.');
  }
}

/** Ist die Installation noch leer (kein Mandant, kein Nutzerkonto)? */
export async function setupRequired(db: Db): Promise<boolean> {
  const res = await db.execute<{ required: boolean }>(sql`select pulse_setup_required() as required`);
  return res.rows[0]?.required === true;
}

export async function setupFirstTenant(db: Db, input: FirstTenantInput): Promise<{ tenantId: string; userId: string }> {
  return db.transaction(async (tx) => {
    let tenantId: string;
    try {
      const res = await tx.execute<{ id: string }>(
        sql`select pulse_create_first_tenant(${input.company.name}, 'DE', ${input.company.region}, ${input.company.firstFiscalYear}) as id`,
      );
      tenantId = res.rows[0]!.id;
    } catch (err) {
      const message = String((err as { cause?: { message?: string } }).cause?.message ?? (err as Error).message);
      if (message.includes('setup_done')) throw new SetupDoneError();
      throw err;
    }
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    const created = await initTenant(tx, tenantId, {
      name: input.company.name,
      country: 'DE',
      region: input.company.region,
      firstFiscalYear: input.company.firstFiscalYear,
      city: input.company.city ?? undefined,
    });
    await tx
      .update(tenantProfile)
      .set({ street: input.company.street ?? null, postalCode: input.company.postalCode ?? null, city: input.company.city ?? null })
      .where(eq(tenantProfile.tenantId, tenantId));

    const a = input.admin;
    const [user] = await tx
      .insert(userAccount)
      .values({ loginShortcode: a.shortcode, displayName: `${a.firstName} ${a.lastName}`, email: a.email, devPasswordHash: a.passwordHash })
      .returning({ id: userAccount.id });
    const userId = user!.id;
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
    const [membership] = await tx.insert(tenantMembership).values({ tenantId, userId }).returning({ id: tenantMembership.id });
    await tx.insert(roleAssignment).values({
      tenantId,
      membershipId: membership!.id,
      roleId: created.roleIds.management,
      scopeType: 'tenant',
      scopeId: null,
      validFrom: input.today,
    });
    // Mitarbeiter-Datensatz der Geschäftsführung (Beschäftigung und Team pflegt sie danach unter Stammdaten → Mitarbeiter)
    await tx.insert(employee).values({ tenantId, shortcode: a.shortcode, firstName: a.firstName, lastName: a.lastName, businessEmail: a.email, userId });
    return { tenantId, userId };
  });
}
