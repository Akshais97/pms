import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { forwardMessage } from "@/lib/server/services/comments";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => forwardMessage(ctx, p.id, await body(req, z.object({
  requestId: z.string().min(8).max(80), userIds: z.array(z.string().uuid()).max(30), threadId: z.string().uuid().nullish(), note: z.string().max(1000).optional(),
}).strict())));
