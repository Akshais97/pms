import { accountRoute } from "@/lib/server/http";
import { riskRadar } from "@/lib/server/services/risk-radar";
export const GET = accountRoute((_req, ctx) => riskRadar(ctx));
