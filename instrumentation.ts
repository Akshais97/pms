/**
 * In-process scheduler: every minute the server calls its own jobs endpoint (overdue detection, reminders,
 * email outbox). DB leases keep it to one run at a time across server instances. Disable with PORTAL_JOBS_INLINE=0
 * when an external cron calls POST /api/internal/jobs instead.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.PORTAL_JOBS_INLINE === "0" || process.env.NODE_ENV === "test" || process.env.VERCEL) return;
  // A per-process secret when none is configured: only this process knows it.
  process.env.PORTAL_JOBS_SECRET ||= Array.from(globalThis.crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
  const port = process.env.PORT ?? "3001";
  const every = Math.max(30, Number(process.env.PORTAL_JOBS_EVERY_SECONDS ?? 60)) * 1000;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await fetch(`http://127.0.0.1:${port}/api/internal/jobs`, { method: "POST", headers: { authorization: `Bearer ${process.env.PORTAL_JOBS_SECRET}` }, signal: AbortSignal.timeout(55_000) });
    } catch {
      /* server still starting or briefly unavailable; the next tick retries */
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 15_000).unref();
  setInterval(tick, every).unref();
}
