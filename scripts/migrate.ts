import "./env";
import { applyMigrations } from "../lib/devdb/migrations";

// Applies db/migrations/*.sql in order. Additive only (see checkMigration).
// npm run db:migrate -- --to 0006_workflows.sql   applies up to and including that file only.
(async () => {
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!url) throw new Error("DIRECT_URL or DATABASE_URL is required");
  const i = process.argv.indexOf("--to");
  await applyMigrations(url, console.log, i > 0 ? process.argv[i + 1] : undefined);
})().catch((e) => { console.error("migration failed:", e.message); process.exit(1); });
