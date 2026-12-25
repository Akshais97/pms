import { z } from "zod";
import { body, userRoute } from "@/lib/server/http";
import { editStep, plan } from "@/lib/server/services/operator/run";
type P = { id: string };
const field = z.enum(["client", "project", "record", "person", "people", "at", "which", "where", "title", "text", "status"]);
export const GET = userRoute<P>(async (_req, user, p) => plan(user, p.id));
export const PATCH = userRoute<P>(async (req, user, p) => {
  const b = await body(req, z.object({ n: z.number().int().min(0).max(200), skip: z.boolean().optional(), field: field.optional(), value: z.string().max(2000).optional() }).strict());
  return editStep(user, p.id, b.n, b);
});
