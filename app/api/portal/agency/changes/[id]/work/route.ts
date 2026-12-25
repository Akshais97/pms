import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { ctxFor } from "@/lib/server/services/agency/common";
import { createWork } from "@/lib/server/services/agency/commercial";
import { id, rq, when } from "@/lib/server/agency-input";
export const POST = agencyRoute<{ id: string }>(async (req, a, p) => createWork(await ctxFor(a, "change", p.id), p.id, await body(req, z.object({ ...rq, projectId: id, due: when.nullable().optional(), ownerUserId: id.nullable().optional(), cards: z.boolean() }).strict())));
