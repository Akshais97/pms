import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { publishVersion } from "@/lib/server/services/reviews";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), reviewerUserId: z.string().uuid(), reviewDueAt: z.string().datetime({ offset: true }) }).strict());
  return publishVersion(ctx, p.id, b);
});
