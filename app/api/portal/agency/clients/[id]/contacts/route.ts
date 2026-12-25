import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { accountOf } from "@/lib/server/agency";
import { removeContact, saveContact } from "@/lib/server/services/agency/clients";
import { id, rq, text } from "@/lib/server/agency-input";
type P = { id: string };
export const POST = agencyRoute<P>(async (req, a, p) => saveContact(accountOf(a, p.id), await body(req, z.object({ ...rq, id: id.optional(), name: text(120), roleTitle: text(120), email: text(200), phone: text(40), note: text(1000), primary: z.boolean() }).strict())));
export const DELETE = agencyRoute<P>(async (req, a, p) => removeContact(accountOf(a, p.id), await body(req, z.object({ ...rq, id }).strict())));
