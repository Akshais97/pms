import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { signOffQa } from "@/lib/server/services/reviews";
type P = { clientId: string; id: string };
const evidence = z.array(z.string().max(500)).max(60);
const r = z.enum(["pass", "fail", "needs_review"]);
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), checks: z.object({ spelling: r, logo: r, palette: r, offer: r, dimensions: r, product: r }).strict(), evidence: z.object({ spelling: evidence, logo: evidence, palette: evidence, offer: evidence, dimensions: evidence, product: evidence }).strict().optional(), exceptionReason: z.string().max(2000).optional() }).strict());
  return signOffQa(ctx, p.id, b);
});
