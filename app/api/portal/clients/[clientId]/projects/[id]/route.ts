import { accountRoute } from "@/lib/server/http";
import { projectDetail } from "@/lib/server/services/workspace";
type P = { clientId: string; id: string };
export const GET = accountRoute<P>(async (_req, ctx, p) => projectDetail(ctx, p.id));
