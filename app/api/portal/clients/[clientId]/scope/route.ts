import { accountRoute } from "@/lib/server/http";
import { getScope } from "@/lib/server/services/scope";
export const GET = accountRoute(async (req, ctx) => getScope(ctx, req.nextUrl.searchParams.get("period") ?? undefined));
