import { agencyRoute } from "@/lib/server/http";
import { reporting } from "@/lib/server/services/agency/reporting";
export const GET = agencyRoute(async (req, a) => reporting(a, req.nextUrl.searchParams.get("period") ?? "", req.nextUrl.searchParams.get("client")));
