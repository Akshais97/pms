import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { saveScopeLine } from "@/lib/server/services/scope";
export const POST = accountRoute(async (req, ctx) => saveScopeLine(ctx, await body(req, z.object({
  requestId: z.string().min(8).max(80), period: z.string().regex(/^\d{4}-\d{2}$/), category: z.string().trim().min(1).max(40), originalUnits: z.number().int().min(0).max(10000), expectedRevision: z.number().int().optional(),
}).strict())));
