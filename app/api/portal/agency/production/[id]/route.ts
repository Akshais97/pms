import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { ctxFor } from "@/lib/server/services/agency/common";
import { archiveCreative, creative, moveCreative, remindReviewer, updateCreative } from "@/lib/server/services/agency/production";
import { id, minutes, rq, text, when } from "@/lib/server/agency-input";
import { LANES } from "@/lib/shared/agency";
type P = { id: string };
export const GET = agencyRoute<P>(async (_req, a, p) => creative(await ctxFor(a, "creative", p.id), p.id));
export const PATCH = agencyRoute<P>(async (req, a, p) => updateCreative(await ctxFor(a, "creative", p.id), p.id, await body(req, z.object({ ...rq, title: text(200).optional(), category: z.string().trim().min(1).max(60).optional(), ownerUserId: id.nullable().optional(), internalDue: when.nullable().optional(), estimatedMinutes: minutes.nullable().optional(), taskId: id.nullable().optional() }).strict())));
const Action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("move"), ...rq, to: z.string().refine((v) => LANES.some((l) => l.id === v), "Choose a column."), after: id.nullable().optional(), before: id.nullable().optional() }).strict(),
  z.object({ action: z.literal("archive"), ...rq }).strict(),
  z.object({ action: z.literal("remind"), ...rq }).strict(),
]);
export const POST = agencyRoute<P>(async (req, a, p) => {
  const b = await body(req, Action);
  const ctx = await ctxFor(a, "creative", p.id);
  if (b.action === "move") return moveCreative(ctx, p.id, { requestId: b.requestId, to: b.to, after: b.after, before: b.before });
  return b.action === "archive" ? archiveCreative(ctx, p.id, { requestId: b.requestId }) : remindReviewer(ctx, p.id, { requestId: b.requestId });
});
