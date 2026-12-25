import { agencyRoute } from "@/lib/server/http";
import { intakeList } from "@/lib/server/services/agency/intake";
export const GET = agencyRoute(async (req, a) => intakeList(a, req.nextUrl.searchParams.get("client")));
