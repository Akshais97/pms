import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { assignFromMessage } from "@/lib/server/services/comments";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => assignFromMessage(ctx, p.id, await body(req, z.object({
  requestId: z.string().min(8).max(80), title: z.string().trim().min(1).max(200), note: z.string().max(2000).optional(), side: z.enum(["client", "agency"]),
  ownerUserId: z.string().uuid().nullish(), due: z.string().max(40).nullish(), shared: z.boolean().optional(),
}).strict())));
