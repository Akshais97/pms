import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { ask } from "@/lib/server/services/assistant";
export const POST = accountRoute(async (req, ctx) => {
  const b = await body(req, z.object({ question: z.string().trim().min(1).max(2000) }).strict());
  return ask(ctx, b.question);
});
