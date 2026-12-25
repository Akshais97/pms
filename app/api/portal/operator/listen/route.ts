import { userRoute } from "@/lib/server/http";
import { ApiError } from "@/lib/server/errors";
import { accountMembers } from "@/lib/server/access";
import { listen } from "@/lib/server/services/assistant";
import { actorFor } from "@/lib/server/services/operator/world";
/** A recording becomes text for the assistant. Nothing is stored. */
export const POST = userRoute(async (req, user) => {
  if (Number(req.headers.get("content-length") ?? 0) > 6 * 1024 * 1024) throw new ApiError(413, "audio_size", "Keep it under a minute.");
  const a = await actorFor(user, req.nextUrl.searchParams.get("client")), people = await Promise.all((a.here ? [a.here] : a.accounts).map((c) => accountMembers(c)));
  const names = [...new Set([...a.accounts.map((c) => c.accountName), ...people.flat().map((p) => p.display_name)])];
  const type = (req.headers.get("content-type") ?? "").split(";")[0], data = await req.arrayBuffer();
  return listen(new File([data], `voice.${{ "audio/mp4": "m4a", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/wav": "wav" }[type] ?? "webm"}`, { type }), names);
});
