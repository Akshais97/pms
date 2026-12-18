import { accountRoute } from "@/lib/server/http";
import { invalid } from "@/lib/server/errors";
import { MAX_BYTES } from "@/lib/server/storage";
import { putUploadContent } from "@/lib/server/services/files";
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BYTES) throw invalid({ file: "That file is too large." });
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.byteLength > MAX_BYTES) throw invalid({ file: "That file is too large." });
  return putUploadContent(ctx, p.id, buf);
});
