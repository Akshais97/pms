import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { decide } from "@/lib/server/services/reviews";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), versionId: z.string().uuid(), outcome: z.enum(["approved", "changes_requested"]), note: z.string().max(4000), pinIds: z.array(z.string().uuid()).max(100) }).strict());
  return decide(ctx, p.id, b);
});
