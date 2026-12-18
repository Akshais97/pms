import { accountRoute } from "@/lib/server/http";
import { openDateProposals } from "@/lib/server/services/collab";
export const GET = accountRoute(async (_req, ctx) => ({ proposals: await openDateProposals(ctx) }));
