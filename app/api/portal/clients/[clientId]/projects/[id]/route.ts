import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { projectDetail } from "@/lib/server/services/workspace";
import { updateProject } from "@/lib/server/services/planning";
type P = { clientId: string; id: string };
export const GET = accountRoute<P>(async (_req, ctx, p) => projectDetail(ctx, p.id));
export const PATCH = accountRoute<P>(async (req, ctx, p) => updateProject(ctx, p.id, await body(req, z.object({
  requestId: z.string().min(8).max(80), expectedRevision: z.number().int(), name: z.string().max(200).optional(), description: z.string().max(2000).optional(), period: z.string().regex(/^\d{4}-\d{2}$/).nullable().optional(),
}).strict())));
