// Starts an isolated local Postgres (embedded binaries) with the portal schema migrated, and keeps it running.
// Use its URL for DATABASE_URL and DIRECT_URL when running the app, the seed and the browser tests locally:
//   npm run db:local            # prints the URL and writes .data/local-db.url
import fs from "node:fs";
import path from "node:path";
import { startLocalDb } from "../lib/devdb/embedded";

(async () => {
  const root = path.resolve(__dirname, "..");
  const port = Number(process.env.PORTAL_LOCAL_DB_PORT ?? 54329);
  const db = await startLocalDb({ dir: path.join(root, ".data", "pg-local"), port, fresh: process.argv.includes("--fresh") });
  fs.writeFileSync(path.join(root, ".data", "local-db.url"), db.url);
  console.log(`local portal database ready: ${db.url}`);
  const stop = () => db.stop().finally(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  setInterval(() => {}, 1 << 30);
})().catch((e) => { console.error("local database failed:", e instanceof Error ? e.message : e); process.exit(1); });
