import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { ctxFor } from "@/lib/server/services/agency/common";
import { answerAmendment, assignBrief, chaseBrief, closeBrief, intakeDetail, reopenBrief, rescheduleBrief } from "@/lib/server/services/agency/intake";
import { id, rev, rq, text, when } from "@/lib/server/agency-input";
type P = { id: string };
export const GET = agencyRoute<P>(async (_req, a, p) => intakeDetail(await ctxFor(a, "brief", p.id), p.id));
const Action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("chase"), ...rq, note: text(1000).optional() }).strict(),
  z.object({ action: z.literal("reschedule"), ...rq, ...rev, dueAt: when.nullable().optional(), ownerUserId: id.nullable().optional() }).strict(),
  z.object({ action: z.literal("close"), ...rq, ...rev, reason: text(2000) }).strict(),
  z.object({ action: z.literal("reopen"), ...rq, ...rev }).strict(),
  z.object({ action: z.literal("amend"), ...rq, ...rev, allow: z.boolean(), reason: text(2000), dueAt: when.nullable().optional() }).strict(),
  z.object({ action: z.literal("assign"), ...rq, userId: id.nullable() }).strict(),
]);
export const POST = agencyRoute<P>(async (req, a, p) => {
  const { action, ...b } = await body(req, Action);
  const ctx = await ctxFor(a, "brief", p.id);
  switch (action) {
    case "chase": return chaseBrief(ctx, p.id, b as Parameters<typeof chaseBrief>[2]);
    case "reschedule": return rescheduleBrief(ctx, p.id, b as Parameters<typeof rescheduleBrief>[2]);
    case "close": return closeBrief(ctx, p.id, b as Parameters<typeof closeBrief>[2]);
    case "reopen": return reopenBrief(ctx, p.id, b as Parameters<typeof reopenBrief>[2]);
    case "amend": return answerAmendment(ctx, p.id, b as Parameters<typeof answerAmendment>[2]);
    case "assign": return assignBrief(ctx, p.id, b as Parameters<typeof assignBrief>[2]);
  }
});
