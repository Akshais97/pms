import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { setAdmin } from "@/lib/server/services/agency/admin";
import { saveCapacity } from "@/lib/server/services/agency/team";
import { rq, text } from "@/lib/server/agency-input";
type P = { id: string };
export const PATCH = agencyRoute<P>(async (req, a, p) => saveCapacity(a, p.id, await body(req, z.object({ ...rq, weeklyMinutes: z.number().int().min(0).max(6000).nullable(), jobTitle: text(120) }).strict())));
export const PUT = agencyRoute<P>(async (req, a, p) => setAdmin(a, p.id, await body(req, z.object({ ...rq, admin: z.boolean() }).strict())));
