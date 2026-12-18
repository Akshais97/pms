import { accountRoute } from "@/lib/server/http";
import { search } from "@/lib/server/services/collab";
export const GET = accountRoute(async (req, ctx) => search(ctx, req.nextUrl.searchParams.get("q") ?? ""));
