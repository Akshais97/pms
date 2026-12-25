import { z } from "zod";
import { accountRoute, body } from "@/lib/server/http";
import { createMeeting, listMeetings } from "@/lib/server/services/collab";
export const GET = accountRoute(async (_req, ctx) => listMeetings(ctx));
export const POST = accountRoute(async (req, ctx) => {
  const b = await body(req, z.object({ requestId: z.string().min(8).max(80), title: z.string().max(200), startsAt: z.string().max(40), durationMinutes: z.number().int().min(5).max(480), location: z.string().max(300), agenda: z.string().max(4000), projectId: z.string().uuid().nullable().optional(), attendeeIds: z.array(z.string().uuid()).max(50), kind: z.enum(["meeting", "event"]).optional() }).strict());
  return createMeeting(ctx, b);
});
