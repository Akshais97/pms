import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { proposeDate } from "@/lib/server/services/collab";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => proposeDate(ctx, p.id, await body(req, z.object({ requestId: z.string().min(8).max(80), proposedDue: z.string().max(40), reason: z.string().max(1000) }).strict())));
