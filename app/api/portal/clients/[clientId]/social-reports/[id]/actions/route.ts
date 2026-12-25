import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { publishSocialReport, retryExtraction, reviseSocialReport, unpublishSocialReport } from "@/lib/server/services/social-reports";

type P = { clientId: string; id: string };
/** publish / unpublish (PM), revise (agency: replacement draft), retry (uploader or agency, failed extractions). */
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), action: z.enum(["publish", "unpublish", "revise", "retry"]), expectedRevision: z.number().int().optional() }).strict());
  if (b.action === "publish") return publishSocialReport(ctx, p.id, { requestId: b.requestId, expectedRevision: b.expectedRevision ?? -1 });
  if (b.action === "unpublish") return unpublishSocialReport(ctx, p.id, { requestId: b.requestId, expectedRevision: b.expectedRevision ?? -1 });
  if (b.action === "revise") return reviseSocialReport(ctx, p.id, { requestId: b.requestId });
  return retryExtraction(ctx, p.id, { requestId: b.requestId });
});
