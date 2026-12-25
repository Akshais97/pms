import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { updateTask } from "@/lib/server/services/planning";
import { TaskFields } from "@/lib/shared/planning-input";
type P = { clientId: string; id: string };
export const PATCH = accountRoute<P>(async (req, ctx, p) => updateTask(ctx, p.id, await body(req, TaskFields.extend({ requestId: z.string().min(8).max(80), expectedRevision: z.number().int() }).strict())));
