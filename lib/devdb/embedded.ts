// A real, throwaway Postgres for tests and local runs (embedded-postgres binaries).
// Never used by the app in production; nothing here reads DATABASE_URL.
import fs from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { applyMigrations } from "./migrations";

export type LocalDb = { url: string; stop: () => Promise<void> };

export async function startLocalDb(opts: { dir: string; port: number; database?: string; fresh?: boolean }): Promise<LocalDb> {
  const database = opts.database ?? "portal_local";
  if (opts.fresh) fs.rmSync(opts.dir, { recursive: true, force: true });
  const pg = new EmbeddedPostgres({ databaseDir: opts.dir, user: "portal", password: "portal-local", port: opts.port, persistent: !opts.fresh,
    // Match Supabase: UTF-8 regardless of the Windows locale (which would otherwise give WIN1252).
    initdbFlags: ["--encoding=UTF8", "--locale=C"], onLog: () => {}, onError: () => {} });
  if (!fs.existsSync(path.join(opts.dir, "PG_VERSION"))) await pg.initialise();
  await pg.start();
  const admin = pg.getPgClient("postgres", "127.0.0.1");
  await admin.connect();
  const exists = await admin.query("select 1 from pg_database where datname = $1", [database]);
  if (!exists.rowCount) await admin.query(`create database ${database} encoding 'UTF8' lc_collate 'C' lc_ctype 'C' template template0`);
  await admin.end();
  const url = `postgresql://portal:portal-local@127.0.0.1:${opts.port}/${database}`;
  await applyMigrations(url, () => {});
  return { url, stop: () => pg.stop() };
}
