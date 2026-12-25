import { agencyRoute } from "@/lib/server/http";
import { accountOf } from "@/lib/server/agency";
import { isUuid } from "@/lib/server/access";
import { realisticView } from "@/lib/server/services/agency/realistic";
/** `skip` replays the sum without some past items. Nothing is saved. */
export const GET = agencyRoute(async (req, a) => {
  const p = req.nextUrl.searchParams, skip = p.get("skip");
  return realisticView(a, accountOf(a, p.get("client")), skip === null ? undefined : skip.split(",").filter(isUuid).slice(0, 60));
});
