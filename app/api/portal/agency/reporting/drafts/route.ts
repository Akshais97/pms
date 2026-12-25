import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { accountOf } from "@/lib/server/agency";
import { saveReportDraft } from "@/lib/server/services/agency/reporting";
import { day, id, rq, text } from "@/lib/server/agency-input";
export const POST = agencyRoute(async (req, a) => {
  const { clientId, ...b } = await body(req, z.object({ ...rq, clientId: id, id: id.optional(), expectedRevision: z.number().int().optional(), period: z.string().max(7), title: text(200), summary: text(8000), highlights: z.array(z.object({ label: text(120), value: text(120) }).strict()).max(8, "Keep it to 8 highlights."), dataAsOf: day.nullable().optional(), fileId: id.nullable().optional() }).strict());
  return saveReportDraft(accountOf(a, clientId), b);
});
