import { z } from "zod";
import { accountRoute, asOf, body } from "@/lib/server/http";
import { getBrief, saveDraft } from "@/lib/server/services/briefs";
type P = { clientId: string; id: string };
export const GET = accountRoute<P>(async (_req, ctx, p) => getBrief(ctx, p.id));
export const PATCH = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), fields: z.record(z.string(), z.unknown()), fileIds: z.array(z.string().uuid()).max(30) }).strict());
  return saveDraft(ctx, p.id, b);
});
