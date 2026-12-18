import { accountRoute, asOf } from "@/lib/server/http";
import { listProjects } from "@/lib/server/services/workspace";
export const GET = accountRoute(async (_req, ctx) => ({ items: await listProjects(ctx), asOf: asOf() }));
