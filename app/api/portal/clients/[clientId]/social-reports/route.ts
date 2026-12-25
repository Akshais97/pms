import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { listSocialReports, submitReport } from "@/lib/server/services/social-reports";

export const GET = accountRoute((_req, ctx) => listSocialReports(ctx));
/** Upload a report PDF for review. It becomes an extraction draft; only the agency PM can publish it. */
export const POST = accountRoute(async (req, ctx) => submitReport(ctx, await body(req, z.object({
  fileId: z.string().uuid(), requestId: z.string().min(8).max(80),
}).strict())));
