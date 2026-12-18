import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { schedulePublish } from "@/lib/server/services/collab";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => schedulePublish(ctx, p.id, await body(req, z.object({ requestId: z.string().min(8).max(80), publishAt: z.string().max(40).nullable(), channel: z.string().max(60) }).strict())));
