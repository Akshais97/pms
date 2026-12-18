import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { decideQuote } from "@/lib/server/services/scope";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), outcome: z.enum(["approved", "declined"]) }).strict());
  return decideQuote(ctx, p.id, b);
});
