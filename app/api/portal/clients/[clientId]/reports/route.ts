import { accountRoute } from "@/lib/server/http";
import { reportFilters } from "@/lib/server/services/reports";
import { collaborationReport } from "@/lib/server/services/collaboration";
export const GET = accountRoute(async (req, ctx) => {
  return collaborationReport(ctx, reportFilters(req.nextUrl.searchParams, ctx.timezone));
});
