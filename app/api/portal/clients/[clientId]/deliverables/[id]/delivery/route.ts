import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { recordDelivery, removeDelivery } from "@/lib/server/services/scope";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), scopeLineId: z.string().uuid(), note: z.string().max(500).optional() }).strict());
  return recordDelivery(ctx, p.id, b);
});
export const DELETE = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), scopeLineId: z.string().uuid() }).strict());
  return removeDelivery(ctx, p.id, b);
});
