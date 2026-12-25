import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { accountOf } from "@/lib/server/agency";
import { id } from "@/lib/server/agency-input";
import { revisionOutlook, saveIncludedRounds } from "@/lib/server/services/agency/realistic";
export const GET = agencyRoute(async (req, a) => revisionOutlook(a, req.nextUrl.searchParams.get("client")));
export const PUT = agencyRoute(async (req, a) => {
  const { client, ...b } = await body(req, z.object({ requestId: z.string().min(8).max(80), client: id, rounds: z.number().int().min(0, "Use 0 to 20.").max(20, "Use 0 to 20.").nullable() }).strict());
  return saveIncludedRounds(accountOf(a, client), b);
});
