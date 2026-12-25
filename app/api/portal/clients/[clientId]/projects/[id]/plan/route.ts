import { accountRoute } from "@/lib/server/http";
import { planningView } from "@/lib/server/services/planning";
type P = { clientId: string; id: string };
export const GET = accountRoute<P>(async (_req, ctx, p) => planningView(ctx, p.id));
