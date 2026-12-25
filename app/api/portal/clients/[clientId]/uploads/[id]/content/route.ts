import { accountRoute } from "@/lib/server/http";
import { invalid } from "@/lib/server/errors";
import { MAX_BYTES } from "@/lib/server/storage";
import { COMMENT_MAX_BYTES } from "@/lib/shared/attachments";
import { putUploadContent } from "@/lib/server/services/files";
// The upload's own limit was checked when it was opened, and its size must match exactly.
const LIMIT = Math.max(MAX_BYTES, COMMENT_MAX_BYTES);
type P = { clientId: string; id: string };
export const POST = accountRoute<P>(async (req, ctx, p) => {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > LIMIT) throw invalid({ file: "That file is too large." });
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.byteLength > LIMIT) throw invalid({ file: "That file is too large." });
  return putUploadContent(ctx, p.id, buf);
});
