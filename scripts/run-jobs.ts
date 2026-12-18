// Runs the overdue sweep and the email outbox once (or every N seconds with --every N).
// Mail goes to the local sink (.data/mail-sink.jsonl) unless PORTAL_MAIL_TRANSPORT=resend is configured.
import "./env";
import { runAllJobs } from "../lib/server/services/jobs";
import { closePool } from "../lib/server/db";

async function once() {
  const r = await runAllJobs();
  console.log(new Date().toISOString(), JSON.stringify(r));
}

(async () => {
  const i = process.argv.indexOf("--every");
  const every = i > 0 ? Math.max(30, Number(process.argv[i + 1]) || 60) : 0;
  if (!every) {
    await once();
    await closePool();
    return;
  }
  for (;;) {
    await once().catch((e) => console.error("job run failed:", e instanceof Error ? e.name : "error"));
    await new Promise((r) => setTimeout(r, every * 1000));
  }
})().catch(async (e) => {
  console.error("job run failed:", e instanceof Error ? e.name : "error");
  await closePool().catch(() => {});
  process.exit(1);
});
