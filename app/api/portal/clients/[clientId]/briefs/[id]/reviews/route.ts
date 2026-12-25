import { z } from "zod";
import { accountRoute, asOf, body } from "@/lib/server/http";
import { reviewBrief } from "@/lib/server/services/briefs";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), outcome: z.enum(["accepted", "clarification_requested"]), acceptedFields: z.array(z.string().max(40)).max(20), requestedFields: z.array(z.string().max(40)).max(20), reason: z.string().max(2000).optional(), inputDueAt: z.string().datetime({ offset: true }).optional(),
    project: z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("link"), projectId: z.string().uuid() }).strict(),
      z.object({ mode: z.literal("create"), template: z.enum(["campaign", "blank"]), name: z.string().trim().max(200).optional(), period: z.string().regex(/^\d{4}-\d{2}$/).optional(), published: z.boolean().optional() }).strict(),
    ]).optional() }).strict());
  return reviewBrief(ctx, p.id, b);
});
