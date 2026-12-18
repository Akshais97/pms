import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { simulateTimeline } from "@/lib/server/services/workspace";
/** Read-only scenario. Nothing is written. */
export const POST = accountRoute(async (req, ctx) => {
  const b = await body(req, z.object({ taskId: z.string().uuid(), delayDays: z.number().min(0).max(60), projectId: z.string().uuid().optional() }).strict());
  return simulateTimeline(ctx, b);
});
