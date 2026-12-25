import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { badge, readNotifications } from "@/lib/server/services/agency/today";
import { id } from "@/lib/server/agency-input";
export const GET = agencyRoute(async (_req, a) => badge(a));
/** Mark one notification read, or all of them. */
export const POST = agencyRoute(async (req, a) => readNotifications(a, (await body(req, z.object({ id: id.optional() }).strict())).id));
