import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { accountOf } from "@/lib/server/agency";
import { ctxFor } from "@/lib/server/services/agency/common";
import { lateInput, scheduleView } from "@/lib/server/services/agency/schedule";
import { id } from "@/lib/server/agency-input";
export const GET = agencyRoute(async (req, a) => scheduleView(accountOf(a, req.nextUrl.searchParams.get("client"))));
/** What a late input would move. Nothing is saved. */
export const POST = agencyRoute(async (req, a) => {
  const b = await body(req, z.object({ taskId: id, days: z.number().int().min(1, "Choose at least one day.").max(60, "Choose 60 days or fewer.") }).strict());
  return lateInput(await ctxFor(a, "task", b.taskId), b.taskId, b.days);
});
