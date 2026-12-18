import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { updateReminder } from "@/lib/server/services/collab";
type P = { clientId: string; id: string };
export const PATCH = accountRoute<P>(async (req, ctx, p) => updateReminder(ctx, p.id, await body(req, z.object({ requestId: z.string().min(8).max(80), done: z.boolean().optional(), snoozeMinutes: z.number().int().min(5).max(10080).optional() }).strict())));
