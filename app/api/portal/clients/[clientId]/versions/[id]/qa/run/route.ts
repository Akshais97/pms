import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { qaHistory, runQa } from "@/lib/server/services/creative-qa";
type P = { clientId: string; id: string };
export const GET = accountRoute<P>(async (_req, ctx, p) => ({ runs: await qaHistory(ctx, p.id) }));
export const POST = accountRoute<P>(async (req, ctx, p) => runQa(ctx, p.id, await body(req, z.object({
  requestId: z.string().min(8).max(80), artworkText: z.string().max(8000).optional(),
  add: z.object({ sizes: z.array(z.object({ width: z.number().int(), height: z.number().int() }).strict()).max(20).optional(), mandatoryText: z.array(z.string().max(200)).max(30).optional(), offerText: z.array(z.string().max(200)).max(30).optional(), maxBytes: z.number().int().positive().nullable().optional() }).strict().optional(),
}).strict())));
