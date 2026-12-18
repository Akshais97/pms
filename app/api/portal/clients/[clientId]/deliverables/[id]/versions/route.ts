import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { createVersion } from "@/lib/server/services/reviews";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), fileIds: z.array(z.string().uuid()).min(1).max(20), caption: z.string().max(4000), changeNote: z.string().max(4000) }).strict());
  return createVersion(ctx, p.id, b);
});
