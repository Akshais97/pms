import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { rq } from "@/lib/server/agency-input";
import { saveBlocks } from "@/lib/server/services/agency/day";
export const PUT = agencyRoute(async (req, a) => saveBlocks(a, await body(req, z.object({ ...rq, blocks: z.array(z.tuple([z.string().max(5), z.string().max(5)])).min(1).max(4) }).strict())));
