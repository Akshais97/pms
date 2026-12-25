import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { disputeDelay } from "@/lib/server/services/agency/delays";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => disputeDelay(ctx, p.id, await body(req, z.object({ requestId: z.string().min(8).max(80), note: z.string().max(2000) }).strict())));
