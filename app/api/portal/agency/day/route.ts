import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { day, id, rq } from "@/lib/server/agency-input";
import { dayView, placeSlots } from "@/lib/server/services/agency/day";
const minute = z.number().int().min(0).max(1440);
export const GET = agencyRoute(async (req, a) => dayView(a, req.nextUrl.searchParams.get("date")));
export const POST = agencyRoute(async (req, a) => placeSlots(a, await body(req, z.object({ ...rq, date: day, slots: z.array(z.object({ kind: z.enum(["task", "creative"]), id, userId: id, start: minute, minutes: minute }).strict()).min(1).max(60) }).strict())));
