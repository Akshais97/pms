import { accountRoute } from "@/lib/server/http";
import { sharingState } from "@/lib/server/services/admin";
export const GET = accountRoute(async (_req, ctx) => sharingState(ctx));
