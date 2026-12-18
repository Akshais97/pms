import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { setProjectPublished } from "@/lib/server/services/admin";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => setProjectPublished(ctx, p.id, await body(req, z.object({ requestId: z.string().min(8).max(80), published: z.boolean() }).strict())));
