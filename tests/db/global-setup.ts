// Data-dependent tests run only against a throwaway Postgres started here, never the database in .env.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startLocalDb, type LocalDb } from "../../lib/devdb/embedded";

let db: LocalDb | undefined;
export const URL_FILE = path.join(os.tmpdir(), "portal-dbtest-url.txt");

export async function setup() {
  const dir = path.join(os.tmpdir(), `portal-dbtest-pg-${process.pid}`);
  db = await startLocalDb({ dir, port: Number(process.env.PORTAL_DBTEST_PORT ?? 54330), database: "portal_test", fresh: true });
  fs.writeFileSync(URL_FILE, db.url);
}

export async function teardown() {
  await db?.stop();
  fs.rmSync(URL_FILE, { force: true });
}
