import { agencyRoute } from "@/lib/server/http";
import { agencyOverview } from "@/lib/server/services/agency/overview";

export const GET = agencyRoute((req, a) => agencyOverview(a, req.nextUrl.searchParams.get("client")));
