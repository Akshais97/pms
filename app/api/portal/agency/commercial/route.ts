import { agencyRoute } from "@/lib/server/http";
import { commercial } from "@/lib/server/services/agency/commercial";
export const GET = agencyRoute(async (req, a) => commercial(a, req.nextUrl.searchParams.get("period") ?? "", req.nextUrl.searchParams.get("client")));
