import { z } from "zod";

export const TASK_STAGES = ["planned", "in_progress", "awaiting_client", "in_review", "complete", "cancelled"] as const;
const instant = z.string().datetime({ offset: true }).nullable().optional();
/** Editable task fields, shared by the create and update routes. */
export const TaskFields = z.object({
  title: z.string().trim().min(1).max(200).optional(), body: z.string().max(4000).optional(), side: z.enum(["client", "agency", "external"]).optional(),
  shared: z.boolean().optional(), workstream: z.string().max(80).optional(), ownerUserId: z.string().uuid().nullable().optional(),
  plannedStart: instant, due: instant, durationMinutes: z.number().int().min(0).max(60 * 24 * 365).nullable().optional(),
  internalDue: instant, estimatedMinutes: z.number().int().min(0).max(60 * 24 * 60).nullable().optional(),
  dependsOn: z.array(z.string().uuid()).max(50).optional(), required: z.boolean().optional(), stage: z.enum(TASK_STAGES).optional(),
});
