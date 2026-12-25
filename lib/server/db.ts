import "server-only";
import { Pool, type PoolClient, type QueryResultRow } from "pg";

declare global {
  var __portalPool: Pool | undefined;
}

function makePool() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not configured");
  // Supabase pooler (pgbouncer transaction mode): unnamed statements only, short-lived transactions.
  const cleaned = new URL(url);
  cleaned.searchParams.delete("pgbouncer");
  cleaned.searchParams.delete("schema");
  return new Pool({
    connectionString: cleaned.toString(),
    // Local test databases have no TLS; hosted ones (Supabase) need it.
    ssl: /^(localhost|127\.0\.0\.1)$/.test(cleaned.hostname) ? false : { rejectUnauthorized: false },
    max: Number(process.env.PORTAL_DB_POOL_MAX ?? 5),
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 20_000,
    statement_timeout: 15_000,
  });
}

export function pool(): Pool {
  if (!globalThis.__portalPool) globalThis.__portalPool = makePool();
  return globalThis.__portalPool;
}

export type Db = Pick<PoolClient, "query">;

export async function q<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = [], db: Db = pool()): Promise<T[]> {
  const r = await db.query<T>(sql, params);
  return r.rows;
}

export async function one<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = [], db: Db = pool()): Promise<T | null> {
  const rows = await q<T>(sql, params, db);
  return rows[0] ?? null;
}

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool().connect();
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** For scripts: release the shared pool so the process can exit. */
export async function closePool() {
  const g = globalThis as { __portalPool?: Pool };
  if (g.__portalPool) {
    await g.__portalPool.end();
    g.__portalPool = undefined;
  }
}
