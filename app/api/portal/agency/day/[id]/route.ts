import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { day, id, rev, rq } from "@/lib/server/agency-input";
import { moveSlot, removeSlot } from "@/lib/server/services/agency/day";
type P = { id: string };
const minute = z.number().int().min(0).max(1440);
export const PATCH = agencyRoute<P>(async (req, a, p) => moveSlot(a, p.id, await body(req, z.object({ ...rq, ...rev, date: day, start: minute, minutes: minute, userId: id }).strict())));
export const DELETE = agencyRoute<P>(async (req, a, p) => removeSlot(a, p.id, await body(req, z.object({ ...rq, ...rev }).strict())));
