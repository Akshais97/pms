import { accountRoute, asOf } from "@/lib/server/http";
import { invalid } from "@/lib/server/errors";
import { calendarEvents } from "@/lib/server/services/workspace";
export const GET = accountRoute(async (req, ctx) => {
  const from = new Date(req.nextUrl.searchParams.get("from") ?? "");
  const to = new Date(req.nextUrl.searchParams.get("to") ?? "");
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw invalid({ range: "Choose a valid date range." });
  return { items: await calendarEvents(ctx, from, to), asOf: asOf(), timezone: ctx.timezone };
});
