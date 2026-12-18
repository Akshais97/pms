import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { raiseBlocker } from "@/lib/server/services/collab";
export const POST = accountRoute(async (req, ctx) => raiseBlocker(ctx, await body(req, z.object({ requestId: z.string().min(8).max(80), projectId: z.string().uuid(), taskId: z.string().uuid().nullable().optional(), side: z.enum(["client", "agency", "external"]), cause: z.string().max(1000), nextAction: z.string().max(500), dueAt: z.string().max(40) }).strict())));
