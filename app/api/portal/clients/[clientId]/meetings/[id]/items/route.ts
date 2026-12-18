import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { addMeetingItem } from "@/lib/server/services/collab";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), kind: z.enum(["decision", "action"]), body: z.string().max(2000), ownerUserId: z.string().uuid().nullable().optional(), dueAt: z.string().max(40).nullable().optional() }).strict());
  return addMeetingItem(ctx, p.id, b);
});
