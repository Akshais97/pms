import { z } from "zod";
import { agencyRoute, body } from "@/lib/server/http";
import { adminView, claimAdmin, createClientAccount, saveClientSetup, saveMembership, saveTemplate } from "@/lib/server/services/agency/admin";
import { day, id, rev, rq, text } from "@/lib/server/agency-input";
export const GET = agencyRoute(async (_req, a) => adminView(a));
const setup = z.object({ workDays: z.array(z.number().int()).max(7), open: text(5), close: text(5), holidays: z.array(day).max(200), anyApproverCanDecide: z.boolean(), portalEnabled: z.boolean(), briefReviewMinutes: z.number().int(), internalReview: z.boolean() }).strict();
const n = z.number().int();
const Action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("claim"), ...rq }).strict(),
  z.object({ action: z.literal("create_client"), ...rq, name: text(120), timezone: text(60), pmUserId: id, setup }).strict(),
  z.object({ action: z.literal("save_client"), ...rq, ...rev, clientId: id, name: text(120), timezone: text(60), setup }).strict(),
  z.object({ action: z.literal("save_member"), ...rq, clientId: id, userId: id, role: text(40), capabilities: z.array(text(40)).max(4), active: z.boolean() }).strict(),
  z.object({ action: z.literal("save_template"), ...rq, ...rev, rules: z.object({ briefDay: n, conceptsDay: n, feedbackDays: n, productionDays: n, productionDay: n, reviewDay: n, revisionDays: n, finalDay: n, approvalDay: n }).strict() }).strict(),
]);
export const POST = agencyRoute(async (req, a) => {
  const b = await body(req, Action);
  if (b.action === "claim") return claimAdmin(a, { requestId: b.requestId });
  if (b.action === "create_client") return createClientAccount(a, { requestId: b.requestId, name: b.name, timezone: b.timezone, pmUserId: b.pmUserId, setup: b.setup });
  if (b.action === "save_client") return saveClientSetup(a, b.clientId, { requestId: b.requestId, expectedRevision: b.expectedRevision, name: b.name, timezone: b.timezone, setup: b.setup });
  if (b.action === "save_member") return saveMembership(a, b.clientId, { requestId: b.requestId, userId: b.userId, role: b.role, capabilities: b.capabilities, active: b.active });
  return saveTemplate(a, { requestId: b.requestId, expectedRevision: b.expectedRevision, rules: b.rules });
});
