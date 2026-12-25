import { agencyRoute } from "@/lib/server/http";
import { board } from "@/lib/server/services/agency/production";
export const GET = agencyRoute(async (req, a) => board(a, req.nextUrl.searchParams.get("client")));
