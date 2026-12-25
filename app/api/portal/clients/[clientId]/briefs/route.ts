import { z } from "zod";
import { accountRoute, asOf, body } from "@/lib/server/http";
import { createBrief, listBriefs } from "@/lib/server/services/briefs";
export const GET = accountRoute(async (_req, ctx) => ({ items: await listBriefs(ctx), asOf: asOf() }));
export const POST = accountRoute(async (req, ctx) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), projectId: z.string().uuid().optional(), kind: z.enum(["monthly", "one_off"]), title: z.string().trim().min(1).max(200), dueAt: z.string().datetime({ offset: true }).optional(), ownerUserId: z.string().uuid().optional() }).strict());
  return createBrief(ctx, b);
});
