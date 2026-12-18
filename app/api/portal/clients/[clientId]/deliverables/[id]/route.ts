import { accountRoute } from "@/lib/server/http";
import { getDeliverable } from "@/lib/server/services/reviews";
type P = { clientId: string; id: string };
export const GET = accountRoute<P>(async (_req, ctx, p) => getDeliverable(ctx, p.id));
