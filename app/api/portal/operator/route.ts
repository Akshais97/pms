import { z } from "zod";
import { body, userRoute } from "@/lib/server/http";
import { converse } from "@/lib/server/services/assistant";
import { actorFor } from "@/lib/server/services/operator/world";
import { recent } from "@/lib/server/services/operator/run";
/** A question or a request. Agency staff may leave the client open; a client always asks inside their own account. */
export const POST = userRoute(async (req, user) => {
  const b = await body(req, z.object({
    text: z.string().trim().min(1).max(2000), source: z.enum(["text", "voice"]).default("text"), client: z.string().uuid().nullish(),
    history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(4000) }).strict()).max(12).default([]),
  }).strict());
  return converse(await actorFor(user, b.client), b);
});
export const GET = userRoute(async (req, user) => ({ runs: await recent(user, req.nextUrl.searchParams.get("client")) }));
