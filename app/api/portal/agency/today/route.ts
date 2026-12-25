import { agencyRoute } from "@/lib/server/http";
import { today } from "@/lib/server/services/agency/today";
export const GET = agencyRoute(async (req, a) => today(a, req.nextUrl.searchParams.get("client")));
