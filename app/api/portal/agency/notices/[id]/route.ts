import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { ctxFor } from "@/lib/server/services/agency/common";
import { handleFailedNotice } from "@/lib/server/services/agency/today";
import { rq } from "@/lib/server/agency-input";
export const POST = agencyRoute<{ id: string }>(async (req, a, p) => handleFailedNotice(await ctxFor(a, "notice", p.id), p.id, await body(req, z.object(rq).strict())));
