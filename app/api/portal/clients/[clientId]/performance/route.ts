import { accountRoute } from "@/lib/server/http";
import { invalid } from "@/lib/server/errors";
import { performance } from "@/lib/server/services/social-reports";

/** Published channel performance for whole months ?from=YYYY-MM&to=YYYY-MM[&platform=Instagram]. */
export const GET = accountRoute(async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const from = sp.get("from") ?? "", to = sp.get("to") ?? "";
  if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to)) throw invalid({ period: "Choose a month range." });
  const platform = sp.get("platform");
  return performance(ctx, from, to, platform && platform.length <= 40 ? platform : undefined);
});
