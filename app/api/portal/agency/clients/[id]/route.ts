import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { accountOf } from "@/lib/server/agency";
import { clientDetail, saveProfile } from "@/lib/server/services/agency/clients";
import { day, rev, rq, text } from "@/lib/server/agency-input";
type P = { id: string };
export const GET = agencyRoute<P>(async (_req, a, p) => clientDetail(accountOf(a, p.id)));
export const PUT = agencyRoute<P>(async (req, a, p) => saveProfile(accountOf(a, p.id), await body(req, z.object({ ...rq, ...rev, status: z.enum(["onboarding", "active", "paused", "ended"]), contractStart: day.nullable(), contractEnd: day.nullable(), retainerMinor: z.number().int().min(0).max(1e12).nullable(), currency: z.string().regex(/^[A-Z]{3}$/, "Choose the currency.").nullable(), terms: text(4000) }).strict())));
