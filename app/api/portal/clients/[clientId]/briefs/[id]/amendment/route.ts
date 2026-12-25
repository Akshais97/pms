import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { requestAmendment } from "@/lib/server/services/agency/intake";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => requestAmendment(ctx, p.id, await body(req, z.object({ requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), reason: z.string().max(2000) }).strict())));
