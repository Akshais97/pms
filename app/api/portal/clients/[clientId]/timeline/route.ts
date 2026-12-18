import { accountRoute } from "@/lib/server/http";
import { isUuid } from "@/lib/server/access";
import { timeline } from "@/lib/server/services/workspace";
export const GET = accountRoute(async (req, ctx) => {
  const p = req.nextUrl.searchParams.get("project");
  return timeline(ctx, p && isUuid(p) ? p : undefined);
});
