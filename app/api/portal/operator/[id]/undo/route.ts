import { userRoute } from "@/lib/server/http";
import { undo } from "@/lib/server/services/operator/run";
export const POST = userRoute<{ id: string }>(async (_req, user, p) => undo(user, p.id));
