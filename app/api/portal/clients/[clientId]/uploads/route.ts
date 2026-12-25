import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { createUpload } from "@/lib/server/services/files";
export const POST = accountRoute(async (req, ctx) => {
  const b = await body(req, z.object({ filename: z.string().min(1).max(255), mime: z.string().max(100), bytes: z.number().int().positive(), purpose: z.enum(["brief", "version", "reference", "brand", "comment"]) }).strict());
  return createUpload(ctx, b);
});
