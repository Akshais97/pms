import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { resolveBlocker } from "@/lib/server/services/collab";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => resolveBlocker(ctx, p.id, await body(req, z.object({ requestId: z.string().min(8).max(80), resolution: z.string().max(1000) }).strict())));
