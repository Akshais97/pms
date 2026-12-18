import { accountRoute } from "@/lib/server/http";
import { dailyBriefing } from "@/lib/server/services/assistant";
export const GET = accountRoute(async (_req, ctx) => dailyBriefing(ctx));
