import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { analyseSocialReport, listSocialReports } from "@/lib/server/services/social-reports";

export const GET = accountRoute((_req, ctx) => listSocialReports(ctx));
export const POST = accountRoute(async (req, ctx) => analyseSocialReport(ctx, await body(req, z.object({
  fileId: z.string().uuid(), requestId: z.string().min(8).max(80),
}).strict())));
