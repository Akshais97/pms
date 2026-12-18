import { accountRoute } from "@/lib/server/http";
import { isUuid } from "@/lib/server/access";
import { notFound } from "@/lib/server/errors";
import { markNotificationRead } from "@/lib/server/services/workspace";
type P = { clientId: string; id: string };
export const PATCH = accountRoute<P>(async (_req, ctx, p) => {
  if (!isUuid(p.id)) throw notFound();
  return markNotificationRead(ctx, p.id);
});
