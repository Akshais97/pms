import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { createReminder, listReminders } from "@/lib/server/services/collab";
export const GET = accountRoute(async (_req, ctx) => listReminders(ctx));
export const POST = accountRoute(async (req, ctx) => createReminder(ctx, await body(req, z.object({ requestId: z.string().min(8).max(80), title: z.string().max(300), remindAt: z.string().max(40), link: z.string().max(300).optional() }).strict())));
