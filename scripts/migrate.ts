import "./env";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

// Applies db/migrations/*.sql in order, tracked in portal.schema_migrations.
// Uses its own table so it never touches the ERP's Prisma migration history.
(async () => {
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!url) throw new Error("DIRECT_URL or DATABASE_URL is required");
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
  await c.connect();
  try {
    await c.query("create schema if not exists portal");
    await c.query("create table if not exists portal.schema_migrations (id text primary key, applied_at timestamptz not null default now())");
    const dir = path.resolve(__dirname, "..", "db", "migrations");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    for (const f of files) {
      const done = await c.query("select 1 from portal.schema_migrations where id = $1", [f]);
      if (done.rowCount) { console.log("skip", f); continue; }
      const sql = fs.readFileSync(path.join(dir, f), "utf8");
      if (/\b(drop|truncate)\b/i.test(sql.replace(/--.*$/gm, ""))) throw new Error(`${f} contains a destructive statement; refusing`);
      if (/\b(erp|public|auth)\.\w+/i.test(sql.replace(/--.*$/gm, ""))) throw new Error(`${f} references a non-portal schema; refusing`);
      await c.query("begin");
      try { await c.query(sql); await c.query("insert into portal.schema_migrations(id) values ($1)", [f]); await c.query("commit"); console.log("applied", f); }
      catch (e) { await c.query("rollback"); throw e; }
    }
  } finally { await c.end(); }
})().catch((e) => { console.error("migration failed:", e.message); process.exit(1); });
