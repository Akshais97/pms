import { accountRoute } from "@/lib/server/http";
import { qaRequirements } from "@/lib/server/services/creative-qa";
type P = { clientId: string; id: string };
export const GET = accountRoute<P>(async (_req, ctx, p) => qaRequirements(ctx, p.id));
