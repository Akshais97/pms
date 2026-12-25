import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { schedulePublish } from "@/lib/server/services/collab";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => schedulePublish(ctx, p.id, await body(req, z.object({
  requestId: z.string().min(8).max(80), publishAt: z.string().max(40).nullable(), channel: z.string().max(60),
  format: z.string().max(40).nullable().optional(), campaign: z.string().max(120).nullable().optional(), note: z.string().max(2000).nullable().optional(), versionId: z.string().uuid().nullable().optional(),
}).strict())));
