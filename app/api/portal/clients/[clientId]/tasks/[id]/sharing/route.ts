import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { setTaskShared } from "@/lib/server/services/admin";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => setTaskShared(ctx, p.id, await body(req, z.object({ requestId: z.string().min(8).max(80), shared: z.boolean() }).strict())));
