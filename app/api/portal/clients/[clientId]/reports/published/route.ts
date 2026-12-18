import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { listPublishedReports, publishReport } from "@/lib/server/services/collab";
export const GET = accountRoute(async (_req, ctx) => ({ reports: await listPublishedReports(ctx) }));
export const POST = accountRoute(async (req, ctx) => publishReport(ctx, await body(req, z.object({ requestId: z.string().min(8).max(80), period: z.string().max(7), title: z.string().max(200), summary: z.string().max(5000), highlights: z.array(z.object({ label: z.string().max(80), value: z.string().max(80) }).strict()).max(8), fileId: z.string().uuid().nullable().optional(), dataAsOf: z.string().max(40), projectId: z.string().uuid().nullable().optional() }).strict())));
