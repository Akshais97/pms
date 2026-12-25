import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { quoteChange } from "@/lib/server/services/scope";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), costMinor: z.number().int().min(0), currency: z.string().regex(/^[A-Z]{3}$/), scheduleImpact: z.string().max(1000), estimatedMinutes: z.number().int().min(0).max(30000).nullable().optional() }).strict());
  return quoteChange(ctx, p.id, b);
});
