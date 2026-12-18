import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { markRead } from "@/lib/server/services/threads";
type P = { clientId: string; id: string };
export const PATCH = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ lastSeq: z.number().int().min(0) }).strict());
  return markRead(ctx, p.id, b.lastSeq);
});
