import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { ctxFor } from "@/lib/server/services/agency/common";
import { decideInternalReview, requestInternalReview } from "@/lib/server/services/agency/internal-review";
import { id, rq, text, when } from "@/lib/server/agency-input";
type P = { id: string };
/** Ask a brand manager to look at a version before the quality check. */
export const POST = agencyRoute<P>(async (req, a, p) => requestInternalReview(await ctxFor(a, "version", p.id), p.id, await body(req, z.object({ ...rq, reviewerUserId: id.optional(), dueAt: when.optional() }).strict())));
/** The brand manager's decision, or taking the request back. */
export const PUT = agencyRoute<P>(async (req, a, p) => decideInternalReview(await ctxFor(a, "version", p.id), p.id, await body(req, z.object({ ...rq, outcome: z.enum(["approved", "changes_requested", "withdrawn"]), note: text(4000) }).strict())));
