import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { addAbsence } from "@/lib/server/services/agency/team";
import { day, id, rq, text } from "@/lib/server/agency-input";
export const POST = agencyRoute(async (req, a) => addAbsence(a, await body(req, z.object({ ...rq, userId: id, from: day, to: day, kind: z.enum(["leave", "sick", "other"]), note: text(500), coverUserId: id.nullable().optional() }).strict())));
