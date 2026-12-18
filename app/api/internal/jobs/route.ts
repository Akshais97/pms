import { timingSafeEqual } from "node:crypto";
import { route } from "@/lib/server/http";
import { ApiError } from "@/lib/server/errors";
import { runAllJobs } from "@/lib/server/services/jobs";

const matches = (got: string, secret: string | undefined) => !!secret && got.length === secret.length && timingSafeEqual(Buffer.from(got), Buffer.from(secret));

/** For an external scheduler (Railway cron). Requires PORTAL_JOBS_SECRET as a Bearer token. */
export const POST = route(async (req) => {
  const got = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!matches(got, process.env.PORTAL_JOBS_SECRET)) throw new ApiError(404, "not_found", "Not found.");
  return runAllJobs();
});

/** Vercel Cron calls GET with CRON_SECRET as a Bearer token. */
export const GET = route(async (req) => {
  const got = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!matches(got, process.env.CRON_SECRET) && !matches(got, process.env.PORTAL_JOBS_SECRET)) throw new ApiError(404, "not_found", "Not found.");
  return runAllJobs();
});
