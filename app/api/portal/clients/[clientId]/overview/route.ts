import { accountRoute } from "@/lib/server/http";
import { overview } from "@/lib/server/services/workspace";
export const GET = accountRoute(async (_req, ctx) => overview(ctx));
