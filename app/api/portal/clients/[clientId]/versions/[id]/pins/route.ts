import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { addPin, setPinStatus } from "@/lib/server/services/reviews";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), slideNo: z.number().int().min(1).max(50), x: z.number().min(0).max(1), y: z.number().min(0).max(1), category: z.enum(["whole_asset", "headline_copy", "product", "logo", "offer", "layout"]), body: z.string().trim().max(5000), mentions: z.array(z.string().uuid()).max(20), attachments: z.array(z.string().uuid()).max(10).optional() }).strict());
  return addPin(ctx, p.id, b);
});
export const PATCH = accountRoute<P>(async (req,ctx,p)=>{
  const input = await body(req,z.object({ requestId:z.string().min(8).max(80),pinId:z.string().uuid(),expectedRevision:z.number().int().nonnegative(),resolved:z.boolean() }).strict());
  return setPinStatus(ctx,p.id,input);
});
