import { accountRoute } from "@/lib/server/http";
import { streamFile } from "@/lib/server/services/files";
type P = { clientId: string; id: string };
/** Guarded stream: access is rechecked on every read, so revocation applies immediately. */
export const GET = accountRoute<P>(async (req, ctx, p) => streamFile(ctx, p.id, req.nextUrl.searchParams.get("inline") !== "1", req.headers.get("range")));
