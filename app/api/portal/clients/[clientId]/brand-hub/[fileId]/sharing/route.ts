import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { shareBrandAsset } from "@/lib/server/services/brand-hub";
type P = { clientId: string; fileId: string };
export const POST = accountRoute<P>(async (req, ctx, p) => shareBrandAsset(ctx, p.fileId, await body(req, z.object({ requestId: z.string().min(8).max(80), shared: z.boolean() }).strict())));
