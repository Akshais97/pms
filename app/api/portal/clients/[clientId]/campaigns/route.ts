import { accountRoute } from "@/lib/server/http";
import { invalid } from "@/lib/server/errors";
import { campaignCalendar } from "@/lib/server/services/collab";
export const GET = accountRoute(async (req, ctx) => {
  const from = new Date(req.nextUrl.searchParams.get("from") ?? "");
  const to = new Date(req.nextUrl.searchParams.get("to") ?? "");
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to.getTime() - from.getTime() > 120 * 86400_000 || to < from) throw invalid({ from: "Choose a range up to four months." });
  return campaignCalendar(ctx, from, to);
});
