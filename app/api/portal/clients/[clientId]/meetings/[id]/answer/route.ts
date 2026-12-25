import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { answerInvitation } from "@/lib/server/services/invites";
type P = { clientId: string; id: string };
export const PUT = accountRoute<P>(async (req, ctx, p) => answerInvitation(ctx, p.id, await body(req, z.object({
  requestId: z.string().min(8).max(80), answer: z.enum(["accepted", "declined", "suggested"]), forStartsAt: z.string().max(40), suggestedAt: z.string().max(40).nullish(), note: z.string().max(500).optional(),
}).strict())));
