import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { accountMembers } from "@/lib/server/access";
import { inviteMember } from "@/lib/server/services/admin";
/** Mention/reviewer choices: active members of this account only. Emails are shown to agency staff only. */
export const GET = accountRoute(async (_req, ctx) => ({
  items: (await accountMembers(ctx)).map((m) => ({ id: m.id, name: m.display_name, side: m.side, role: m.role, canApproveCreative: m.role === "client_approver" || m.capabilities.includes("approve_creative"), email: ctx.isAgency ? m.email : undefined })),
}));
export const POST = accountRoute(async (req, ctx) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), email: z.string().max(200), name: z.string().max(120), role: z.enum(["client_contributor", "client_approver", "agency_member", "agency_pm"]), capabilities: z.array(z.enum(["approve_creative", "approve_commercial", "client_admin", "brand_manager"])).max(3) }).strict());
  return inviteMember(ctx, { ...b, origin: process.env.PORTAL_ORIGIN ?? req.nextUrl.origin });
});
