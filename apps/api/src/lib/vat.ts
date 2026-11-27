/**
 * 7.1/2.4 Umsatzsteuersätze je Land (Spec-Update 25.11.2026, Stufen 3b/4b): zentrale Tabelle `vat_rate`; maßgeblich ist das
 * Sitzland des Mandanten, am Projekt umstellbar (`project.vat_country`).
 */
import { schema, type Tx } from '@pulse/db';
import { isoDate, vatCountryOf, vatRateFor, type IsoDate, type VatMode, type VatRateRow } from '@pulse/domain';
import { eq } from 'drizzle-orm';

export async function loadVatRates(tx: Tx): Promise<VatRateRow[]> {
  const rows = await tx.select().from(schema.vatRate);
  return rows.map((r) => ({ country: r.country, kind: r.kind as VatRateRow['kind'], validFrom: isoDate(r.validFrom), ratePct: r.ratePct, checked: r.checked }));
}

export async function tenantCountry(tx: Tx, tenantId: string): Promise<string> {
  const [t] = await tx.select({ country: schema.tenant.country }).from(schema.tenant).where(eq(schema.tenant.id, tenantId));
  return t?.country ?? 'DE';
}

type ProjectVat = Pick<typeof schema.project.$inferSelect, 'tenantId' | 'vatMode' | 'vatCountry' | 'vatRatePct'>;

/** Land und Satz eines Projekts zum Datum (Ende des Leistungszeitraums bzw. Stichtag). */
export async function projectVat(tx: Tx, project: ProjectVat, date: IsoDate, rates?: readonly VatRateRow[]) {
  const country = vatCountryOf(project.vatCountry, await tenantCountry(tx, project.tenantId));
  const all = rates ?? (await loadVatRates(tx));
  return { country, rates: all, ratePct: vatRateFor(all, project.vatMode as VatMode, date, project.vatRatePct, country) };
}
