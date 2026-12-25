import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { confirmLive } from "@/lib/server/services/collab";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => confirmLive(ctx, p.id, await body(req, z.object({
  requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), wentLiveAt: z.string().datetime({ offset: true }).nullable(), postUrl: z.string().max(500).nullable().optional(),
}).strict())));
