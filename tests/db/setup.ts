import { loadPortalEnv } from "../../lib/env/load";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
loadPortalEnv(path.resolve(__dirname, "..", ".."));
// Isolated database from global-setup.ts. Overrides the shared DATABASE_URL so no test touches it.
const isolated = fs.readFileSync(path.join(os.tmpdir(), "portal-dbtest-url.txt"), "utf8").trim();
process.env.DATABASE_URL = isolated;
process.env.DIRECT_URL = isolated;
// Live model calls only on explicit opt-in (PORTAL_LIVE_AI=1), with synthetic files only.
const live = process.env.PORTAL_LIVE_AI === "1";
if (!live) process.env.OPENAI_API_KEY = "";
process.env.SMTP_USER = "";
process.env.SMTP_PASS = "";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "portal-dbtest-"));
process.env.PORTAL_STORAGE_DIR = path.join(tmp, "storage");
// Never the production bucket, except in the opt-in live storage check.
if (process.env.PORTAL_LIVE_STORAGE !== "1") process.env.PORTAL_STORAGE_DRIVER = "disk";
process.env.PORTAL_MAIL_SINK_DIR = tmp;
process.env.PORTAL_AI_ENABLED = live ? "true" : "false";
if (live) process.env.PORTAL_REPORT_EXTRACT_MODEL ||= process.env.LLM_MODEL_ID;
process.env.PORTAL_MAIL_TRANSPORT = "sink";
