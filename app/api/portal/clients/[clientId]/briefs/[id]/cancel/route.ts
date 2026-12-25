import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { requireClient } from "@/lib/server/access";
import { closeBrief } from "@/lib/server/services/agency/intake";
type P = { clientId: string; id: string };
/** A client takes back their own request before the agency accepts it. */
export const POST = accountRoute<P>(async (req, ctx, p) => {
  requireClient(ctx);
  return closeBrief(ctx, p.id, await body(req, z.object({ requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), reason: z.string().max(2000) }).strict()));
});
