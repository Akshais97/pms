// Applies db/migrations/*.sql in order, tracked in portal.schema_migrations.
// Uses its own table so it never touches the ERP's Prisma migration history.
// Shared by `npm run db:migrate`, the local test database and the DB test setup.
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

const DIR = path.resolve(__dirname, "..", "..", "db", "migrations");

/** Refuses destructive SQL. Relaxing a NOT NULL is metadata-only and keeps every row, so it is allowed. */
export function checkMigration(name: string, sql: string) {
  const code = sql.replace(/--.*$/gm, "");
  if (/\b(drop|truncate)\b/i.test(code.replace(/\balter\s+column\s+\w+\s+drop\s+not\s+null\b/gi, ""))) throw new Error(`${name} contains a destructive statement; refusing`);
  if (/\b(erp|public|auth)\.\w+/i.test(code)) throw new Error(`${name} references a non-portal schema; refusing`);
}

/** Local databases have no TLS; hosted ones (Supabase) need it. */
export const sslFor = (url: string) => (/@(localhost|127\.0\.0\.1)[:/]/.test(url) ? false : { rejectUnauthorized: false });

/** `upTo` stops after that file (inclusive), so an approved migration can be applied without later, unreviewed ones. */
export async function applyMigrations(url: string, log: (s: string) => void = console.log, upTo?: string) {
  const c = new Client({ connectionString: url, ssl: sslFor(url), connectionTimeoutMillis: 15000 });
  await c.connect();
  try {
    await c.query("create schema if not exists portal");
    await c.query("create table if not exists portal.schema_migrations (id text primary key, applied_at timestamptz not null default now())");
    const files = fs.readdirSync(DIR).filter((x) => x.endsWith(".sql")).sort();
    if (upTo && !files.includes(upTo)) throw new Error(`no migration named ${upTo}`);
    for (const f of files) {
      if (upTo && f > upTo) { log(`not applied (after ${upTo}): ${f}`); continue; }
      const done = await c.query("select 1 from portal.schema_migrations where id = $1", [f]);
      if (done.rowCount) { log(`skip ${f}`); continue; }
      const sql = fs.readFileSync(path.join(DIR, f), "utf8");
      checkMigration(f, sql);
      await c.query("begin");
      try { await c.query(sql); await c.query("insert into portal.schema_migrations(id) values ($1)", [f]); await c.query("commit"); log(`applied ${f}`); }
      catch (e) { await c.query("rollback"); throw e; }
    }
  } finally { await c.end(); }
}
