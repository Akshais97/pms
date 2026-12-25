import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { reorderTasks } from "@/lib/server/services/planning";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => reorderTasks(ctx, p.id, await body(req, z.object({ requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), order: z.array(z.string().uuid()).max(500) }).strict())));
