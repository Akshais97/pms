import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { ctxFor } from "@/lib/server/services/agency/common";
import { answerDispute, correctDelay } from "@/lib/server/services/agency/delays";
import { rq, text, when } from "@/lib/server/agency-input";
type P = { id: string };
/** Correct a delay. The original values and the reason stay on record. */
export const PATCH = agencyRoute<P>(async (req, a, p) => correctDelay(await ctxFor(a, "delay", p.id), p.id, await body(req, z.object({ ...rq, side: z.enum(["client", "agency", "external"]).optional(), startedAt: when.optional(), endedAt: when.nullable().optional(), notADelay: z.boolean().optional(), reason: text(2000) }).strict())));
export const POST = agencyRoute<P>(async (req, a, p) => answerDispute(await ctxFor(a, "delay", p.id), p.id, await body(req, z.object({ ...rq, answer: text(2000) }).strict())));
