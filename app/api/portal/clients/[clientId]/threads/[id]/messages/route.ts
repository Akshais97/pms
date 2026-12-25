import { z } from "zod";
import { accountRoute, asOf, body } from "@/lib/server/http";
import { getMessages, postMessage } from "@/lib/server/services/threads";
type P = { clientId: string; id: string };
export const GET = accountRoute<P>(async (req, ctx, p) => ({ ...(await getMessages(ctx, p.id, Number(req.nextUrl.searchParams.get("after") ?? 0) || 0)), asOf: asOf() }));
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), body: z.string().trim().max(5000), mentions: z.array(z.string().uuid()).max(20), parentId: z.string().uuid().nullable(), attachments: z.array(z.string().uuid()).max(10).optional() }).strict());
  return postMessage(ctx, p.id, b);
});
