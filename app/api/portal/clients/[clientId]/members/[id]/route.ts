import { accountRoute } from "@/lib/server/http";
import { newId } from "@/lib/server/ids";
import { revokeMember } from "@/lib/server/services/admin";
type P = { clientId: string; id: string };
export const DELETE = accountRoute<P>(async (req, ctx, p) => revokeMember(ctx, p.id, { requestId: req.headers.get("x-request-id") ?? newId() }));
