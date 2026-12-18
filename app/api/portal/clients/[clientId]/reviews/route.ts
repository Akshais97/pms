import { accountRoute, asOf } from "@/lib/server/http";
import { listReviews } from "@/lib/server/services/reviews";
export const GET = accountRoute(async (_req, ctx) => ({ ...(await listReviews(ctx)), asOf: asOf() }));
