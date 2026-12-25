import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { day, id, rq } from "@/lib/server/agency-input";
import { swapSlots } from "@/lib/server/services/agency/day";
const slot = z.object({ id, revision: z.number().int() }).strict();
export const POST = agencyRoute(async (req, a) => swapSlots(a, await body(req, z.object({ ...rq, date: day, first: slot, second: slot }).strict())));
