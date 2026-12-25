import { agencyRoute } from "@/lib/server/http";
import { team } from "@/lib/server/services/agency/team";
export const GET = agencyRoute(async (req, a) => team(a, req.nextUrl.searchParams.get("week")));
