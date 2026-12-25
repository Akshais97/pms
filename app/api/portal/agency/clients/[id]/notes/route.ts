import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { accountOf } from "@/lib/server/agency";
import { addNote, changeNote } from "@/lib/server/services/agency/clients";
import { id, rq, text } from "@/lib/server/agency-input";
type P = { id: string };
export const POST = agencyRoute<P>(async (req, a, p) => addNote(accountOf(a, p.id), await body(req, z.object({ ...rq, body: text(5000) }).strict())));
export const PATCH = agencyRoute<P>(async (req, a, p) => changeNote(accountOf(a, p.id), await body(req, z.object({ ...rq, id, pinned: z.boolean().optional(), remove: z.boolean().optional() }).strict())));
