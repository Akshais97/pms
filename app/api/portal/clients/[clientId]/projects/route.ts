import { z } from "zod";
import { accountRoute, asOf, body } from "@/lib/server/http";
import { listProjects } from "@/lib/server/services/workspace";
import { createMonthlyCampaign, createProject } from "@/lib/server/services/planning";
export const GET = accountRoute(async (_req, ctx) => ({ items: await listProjects(ctx), asOf: asOf() }));
const Create = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("blank"), requestId: z.string().min(8).max(80), name: z.string().trim().min(1).max(200), description: z.string().max(2000).optional(), period: z.string().regex(/^\d{4}-\d{2}$/).nullable().optional(), published: z.boolean().optional() }).strict(),
  z.object({ kind: z.literal("campaign"), requestId: z.string().min(8).max(80), period: z.string().regex(/^\d{4}-\d{2}$/), name: z.string().trim().max(200).optional(), additional: z.boolean().optional(), published: z.boolean().optional() }).strict(),
]);
export const POST = accountRoute(async (req, ctx) => {
  const b = await body(req, Create);
  if (b.kind === "campaign") return createMonthlyCampaign(ctx, { requestId: b.requestId, period: b.period, name: b.name, additional: b.additional, published: b.published });
  return createProject(ctx, { requestId: b.requestId, name: b.name, description: b.description, period: b.period, published: b.published });
});
