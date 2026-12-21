import { accountRoute } from "@/lib/server/http";
import { socialSource } from "@/lib/server/services/social-reports";

export const GET = accountRoute<{ clientId: string; id: string }>((_req, ctx, params) => socialSource(ctx, params.id));
