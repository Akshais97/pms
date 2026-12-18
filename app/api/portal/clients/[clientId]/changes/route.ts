import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { requestChange } from "@/lib/server/services/scope";
export const POST = accountRoute(async (req, ctx) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), scopeLineId: z.string().uuid(), units: z.number().int().min(1).max(500), reason: z.string().trim().min(1).max(2000) }).strict());
  return requestChange(ctx, b);
});
