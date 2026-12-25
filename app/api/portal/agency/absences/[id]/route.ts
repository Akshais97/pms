import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { cancelAbsence, coverAbsence } from "@/lib/server/services/agency/team";
import { rq } from "@/lib/server/agency-input";
type P = { id: string };
/** Move the work due in these dates to the person covering. */
export const POST = agencyRoute<P>(async (req, a, p) => coverAbsence(a, p.id, await body(req, z.object(rq).strict())));
export const DELETE = agencyRoute<P>(async (req, a, p) => cancelAbsence(a, p.id, await body(req, z.object(rq).strict())));
