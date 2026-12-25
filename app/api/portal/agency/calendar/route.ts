import { agencyRoute } from "@/lib/server/http";
import { agencyCalendar } from "@/lib/server/services/agency/overview";

export const GET = agencyRoute((req, a) => {
  const p = req.nextUrl.searchParams;
  return agencyCalendar(a, p.get("client"), new Date(p.get("from") ?? ""), new Date(p.get("to") ?? ""));
});
