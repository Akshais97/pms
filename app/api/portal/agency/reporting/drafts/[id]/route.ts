import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { ctxFor } from "@/lib/server/services/agency/common";
import { discardReportDraft, publishReportDraft } from "@/lib/server/services/agency/reporting";
import { rev, rq } from "@/lib/server/agency-input";
type P = { id: string };
/** Publish the saved draft to the client. */
export const POST = agencyRoute<P>(async (req, a, p) => publishReportDraft(await ctxFor(a, "draft", p.id), p.id, await body(req, z.object({ ...rq, ...rev }).strict())));
export const DELETE = agencyRoute<P>(async (req, a, p) => discardReportDraft(await ctxFor(a, "draft", p.id), p.id, await body(req, z.object(rq).strict())));
