import { z } from "zod";
import { accountRoute, asOf, body } from "@/lib/server/http";
import { submitBrief } from "@/lib/server/services/briefs";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), mode: z.enum(["partial", "complete"]), fields: z.record(z.string(), z.unknown()), fileIds: z.array(z.string().uuid()).max(30) }).strict());
  return submitBrief(ctx, p.id, b);
});
