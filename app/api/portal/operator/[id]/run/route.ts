import { z } from "zod";
import { body, userRoute } from "@/lib/server/http";
import { execute } from "@/lib/server/services/operator/run";
/** `seal` is what the person saw. A plan that changed since isn't run. */
export const POST = userRoute<{ id: string }>(async (req, user, p) => execute(user, p.id, (await body(req, z.object({ seal: z.string().max(80) }).strict())).seal));
