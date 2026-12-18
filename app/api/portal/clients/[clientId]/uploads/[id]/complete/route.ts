import { accountRoute } from "@/lib/server/http";
import { completeUpload } from "@/lib/server/services/files";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (_req, ctx, p) => completeUpload(ctx, p.id));
