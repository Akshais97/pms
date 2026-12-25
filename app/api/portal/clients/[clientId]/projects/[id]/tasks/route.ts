import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { createTask } from "@/lib/server/services/planning";
import { TaskFields } from "@/lib/shared/planning-input";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => createTask(ctx, p.id, await body(req, TaskFields.extend({ requestId: z.string().min(8).max(80), title: z.string().trim().min(1).max(200), side: z.enum(["client", "agency", "external"]) }).strict())));
