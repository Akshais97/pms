// Runs the due jobs once, or keeps running them every N seconds with --every N (the production scheduler:
// overdue sweep, reminders, report extraction resume, and the email outbox). Each job holds a lease, so
// several workers or an extra cron call never run the same job at once.
// Mail goes to the local sink (.data/mail-sink.jsonl) unless SMTP_USER and SMTP_PASS are configured.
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
  let stopping = false;
  const stop = () => { stopping = true; };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  while (!stopping) {
    await once().catch((e) => console.error("job run failed:", e instanceof Error ? e.name : "error"));
    for (let waited = 0; waited < every && !stopping; waited++) await new Promise((r) => setTimeout(r, 1000));
  }
  await closePool();
})().catch(async (e) => {
  console.error("job run failed:", e instanceof Error ? e.name : "error");
  await closePool().catch(() => {});
  process.exit(1);
});
