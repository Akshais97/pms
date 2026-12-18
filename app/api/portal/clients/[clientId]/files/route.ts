import { accountRoute, asOf } from "@/lib/server/http";
import { listFiles } from "@/lib/server/services/files";
export const GET = accountRoute(async (_req, ctx) => ({ items: await listFiles(ctx), asOf: asOf() }));
