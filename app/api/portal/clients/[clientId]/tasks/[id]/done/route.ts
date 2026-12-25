import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { completeClientTask } from "@/lib/server/services/planning";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => completeClientTask(ctx, p.id, await body(req, z.object({ requestId: z.string().min(8).max(80), done: z.boolean() }).strict())));
