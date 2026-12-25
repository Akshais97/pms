import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { moveMeeting } from "@/lib/server/services/invites";
type P = { clientId: string; id: string };
export const PUT = accountRoute<P>(async (req, ctx, p) => moveMeeting(ctx, p.id, await body(req, z.object({
  requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), startsAt: z.string().max(40), durationMinutes: z.number().int().min(5).max(480).optional(),
}).strict())));
