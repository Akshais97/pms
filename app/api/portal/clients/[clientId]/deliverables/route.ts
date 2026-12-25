import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { createDeliverable } from "@/lib/server/services/reviews";
export const POST = accountRoute(async (req, ctx) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), projectId: z.string().uuid(), title: z.string().trim().min(1).max(200), category: z.string().trim().min(1).max(60), taskId: z.string().uuid().optional(), ownerUserId: z.string().uuid().nullable().optional(), internalDue: z.string().max(40).nullable().optional(), estimatedMinutes: z.number().int().min(0).max(30000).nullable().optional() }).strict());
  return createDeliverable(ctx, b);
});
