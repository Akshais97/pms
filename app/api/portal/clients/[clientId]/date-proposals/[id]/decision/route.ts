import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { decideDate } from "@/lib/server/services/collab";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => decideDate(ctx, p.id, await body(req, z.object({ requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), outcome: z.enum(["accepted", "declined"]), note: z.string().max(1000) }).strict())));
