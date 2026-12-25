import { accountRoute } from "@/lib/server/http";
import { deliveryBook } from "@/lib/server/services/scope";
export const GET = accountRoute(async (req, ctx) => {
  const period = new URL(req.url).searchParams.get("period") ?? undefined;
  return deliveryBook(ctx, period && /^\d{4}-\d{2}$/.test(period) ? period : undefined);
});
