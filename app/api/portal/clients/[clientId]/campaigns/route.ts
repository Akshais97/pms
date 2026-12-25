import { accountRoute } from "@/lib/server/http";
import { invalid } from "@/lib/server/errors";
import { campaignCalendar } from "@/lib/server/services/collab";
export const GET = accountRoute(async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const from = new Date(sp.get("from") ?? "");
  const to = new Date(sp.get("to") ?? "");
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to.getTime() - from.getTime() > 120 * 86400_000 || to < from) throw invalid({ from: "Choose a range up to four months." });
  const pick = (k: string) => (sp.get(k) ?? "").slice(0, 120) || undefined;
  return campaignCalendar(ctx, from, to, { channel: pick("channel"), campaign: pick("campaign"), state: pick("state"), projectId: pick("project") });
});
