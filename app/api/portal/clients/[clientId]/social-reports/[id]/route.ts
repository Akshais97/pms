import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { getSocialReport, updateDraft } from "@/lib/server/services/social-reports";

type P = { clientId: string; id: string };
const ref = z.object({ platform: z.string().min(1).max(40), key: z.string().min(1).max(60) }).strict();
export const GET = accountRoute<P>((_req, ctx, p) => getSocialReport(ctx, p.id));
/** Agency review of a draft: period, confirmations, corrections, additions and removals. */
export const PATCH = accountRoute<P>(async (req, ctx, p) => updateDraft(ctx, p.id, await body(req, z.object({
  requestId: z.string().min(8).max(80), expectedRevision: z.number().int(),
  period: z.string().max(7).optional(),
  set: z.array(ref.extend({ label: z.string().max(120).optional(), value: z.number().nullable(), unit: z.enum(["count", "percent"]), page: z.number().int().nullable().optional(), note: z.string().max(500).optional() }).strict()).max(60).optional(),
  confirm: z.array(ref).max(120).optional(),
  remove: z.array(ref).max(60).optional(),
}).strict())));
