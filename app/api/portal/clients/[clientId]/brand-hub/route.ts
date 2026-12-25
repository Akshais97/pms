import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { addBrandAsset, listBrandHub } from "@/lib/server/services/brand-hub";
export const GET = accountRoute(async (_req, ctx) => listBrandHub(ctx));
export const POST = accountRoute(async (req, ctx) => addBrandAsset(ctx, await body(req, z.object({
  requestId: z.string().min(8).max(80), fileId: z.string().uuid(), folder: z.string().max(60).optional(), title: z.string().max(160).optional(), assetId: z.string().uuid().optional(),
}).strict())));
