import { agencyRoute } from "@/lib/server/http";
import { agencyRadar } from "@/lib/server/services/agency/radar";

export const GET = agencyRoute((req, a) => agencyRadar(a, req.nextUrl.searchParams.get("client")));
