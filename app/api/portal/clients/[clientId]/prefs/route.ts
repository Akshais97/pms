import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { getPref, setPref } from "@/lib/server/services/collab";
const KEYS = ["actions.order"] as const;
export const GET = accountRoute(async (req, ctx) => {
  const key = req.nextUrl.searchParams.get("key") ?? "";
  return { value: (KEYS as readonly string[]).includes(key) ? await getPref(ctx, key, null) : null };
});
export const PUT = accountRoute(async (req, ctx) => {
  const b = await body(req, z.object({ key: z.enum(KEYS), value: z.array(z.string().max(80)).max(200) }).strict());
  return setPref(ctx, b.key, b.value);
});
