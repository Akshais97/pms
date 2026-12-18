import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { updateMeeting } from "@/lib/server/services/collab";
type P = { clientId: string; id: string };
export const PATCH = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), notes: z.string().max(20000).optional(), status: z.enum(["scheduled", "held", "cancelled"]).optional() }).strict());
  return updateMeeting(ctx, p.id, b);
});
