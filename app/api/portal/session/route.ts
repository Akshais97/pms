import { userRoute } from "@/lib/server/http";
import { listAccountChoices } from "@/lib/server/access";

export const GET = userRoute(async (_req, user) => ({
  user: { id: user.id, displayName: user.displayName, email: user.email, side: user.side },
  accounts: await listAccountChoices(user),
}));
