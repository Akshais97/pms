import { agencyRoute } from "@/lib/server/http";
import { accountOf } from "@/lib/server/agency";
import { reportFacts } from "@/lib/server/services/agency/reporting";
/** Figures the portal already knows for one client and month. */
export const GET = agencyRoute(async (req, a) => ({ items: await reportFacts(accountOf(a, req.nextUrl.searchParams.get("client")), req.nextUrl.searchParams.get("period") ?? "") }));
