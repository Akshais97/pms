import { accountRoute, asOf } from "@/lib/server/http";
import { listThreads } from "@/lib/server/services/threads";
import { notificationsList, pendingActions, unreadCounts } from "@/lib/server/services/workspace";
export const GET = accountRoute(async (_req, ctx) => {
  const [actions, notifications, threads, unread] = await Promise.all([pendingActions(ctx), notificationsList(ctx), listThreads(ctx), unreadCounts(ctx)]);
  return { actions, notifications, threads, unread, asOf: asOf() };
});
