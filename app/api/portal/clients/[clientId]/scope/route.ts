import { accountRoute } from "@/lib/server/http";
import { getScope } from "@/lib/server/services/scope";
export const GET = accountRoute(async (req, ctx) => ({
  ...await getScope(ctx, req.nextUrl.searchParams.get("period") ?? undefined),
  previewOverflow: ctx.accountId === process.env.PORTAL_SCOPE_DEMO_ACCOUNT_ID,
}));
