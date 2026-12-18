import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { completeMeetingItem } from "@/lib/server/services/collab";
type P = { clientId: string; id: string };
export const PATCH = accountRoute<P>(async (req, ctx, p) => completeMeetingItem(ctx, p.id, await body(req, z.object({ requestId: z.string().min(8).max(80), done: z.boolean() }).strict())));
