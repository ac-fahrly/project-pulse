import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema/index';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface DbHandle {
  db: Db;
  pool: pg.Pool;
  close: () => Promise<void>;
}

export function createDb(connectionString: string, max = 10): DbHandle {
  const pool = new pg.Pool({ connectionString, max });
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}

export interface RequestContext {
  userId: string | null;
  tenantId: string | null;
  /** optionaler Änderungsgrund fürs Protokoll (0.5), z. B. beim Wiedereröffnen eines Monats */
  changeReason?: string | null;
}

/**
 * Führt `fn` in einer Transaktion mit gesetztem Nutzer und Mandanten aus (1.5.1).
 * Die Werte gelten nur transaktionslokal (set_config(..., true)) und sickern nicht über den Pool durch.
 * Ohne Mandant liefern alle mandantenbezogenen Tabellen 0 Zeilen.
 */
export async function withContext<T>(db: Db, ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select
      set_config('app.user_id', ${ctx.userId ?? ''}, true),
      set_config('app.tenant_id', ${ctx.tenantId ?? ''}, true),
      set_config('app.change_reason', ${ctx.changeReason ?? ''}, true)`);
    return fn(tx);
  });
}

/**
 * Mehrere Abfragen auf derselben Transaktion nacheinander ausführen. Parallele Abfragen auf einer Verbindung
 * (`Promise.all`) sind in pg veraltet und ab pg@9 nicht mehr erlaubt.
 */
export async function inSeries<T extends readonly unknown[]>(...fns: { [K in keyof T]: () => Promise<T[K]> }): Promise<T> {
  const out: unknown[] = [];
  for (const fn of fns) out.push(await (fn as () => Promise<unknown>)());
  return out as unknown as T;
}
