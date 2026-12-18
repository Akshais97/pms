import { accountRoute } from "@/lib/server/http";
import { exportCsv, reportFilters } from "@/lib/server/services/reports";
export const GET = accountRoute(async (req, ctx) => exportCsv(ctx, reportFilters(req.nextUrl.searchParams, ctx.timezone)));
