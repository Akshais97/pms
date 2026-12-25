import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { ctxFor } from "@/lib/server/services/agency/common";
import { withdrawProposal } from "@/lib/server/services/agency/schedule";
import { rq } from "@/lib/server/agency-input";
export const DELETE = agencyRoute<{ id: string }>(async (req, a, p) => withdrawProposal(await ctxFor(a, "proposal", p.id), p.id, await body(req, z.object(rq).strict())));
