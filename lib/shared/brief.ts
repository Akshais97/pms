import { z } from "zod";

/** Monthly campaign brief fields (TRD §4 C03). Shared by the form and the server. */
export const monthlyFields = z
  .object({
    collections: z.string().max(4000).optional(),
    offers: z.object({ mode: z.enum(["offer", "none"]), text: z.string().max(4000).optional() }).strict().optional(),
    budget: z
      .object({
        mode: z.enum(["unknown", "none", "paid"]),
        amountMinor: z.number().int().positive().max(1e12).optional(),
        currency: z.string().regex(/^[A-Z]{3}$/).optional(),
      })
      .strict()
      .optional(),
    festiveDates: z.object({ mode: z.enum(["dates", "none"]), text: z.string().max(4000).optional() }).strict().optional(),
    objective: z.string().max(4000).optional(),
    website: z.string().max(4000).optional(),
    instructions: z.string().max(4000).optional(),
  })
  .strict();
export type MonthlyFields = z.infer<typeof monthlyFields>;

export const oneOffFields = z
  .object({
    title: z.string().max(200).optional(),
    type: z.enum(["creative", "website", "seo_content", "campaign_media"]).optional(),
    description: z.string().max(4000).optional(),
    deliverables: z.string().max(4000).optional(),
    priority: z.enum(["normal", "high", "critical"]).optional(),
    requestedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  .strict();
export type OneOffFields = z.infer<typeof oneOffFields>;

export const MONTHLY_REQUIRED = ["collections", "offers", "budget", "festiveDates", "objective"] as const;
export const ONE_OFF_REQUIRED = ["title", "type", "description", "deliverables", "priority"] as const;

export const FIELD_LABELS: Record<string, string> = {
  collections: "Collections",
  offers: "Offers",
  budget: "Paid media budget",
  festiveDates: "Festive or key dates",
  objective: "Campaign objective",
  website: "Website requirements",
  instructions: "Special instructions",
  title: "Title",
  type: "Request type",
  description: "Description",
  deliverables: "Deliverables",
  priority: "Priority",
  requestedDate: "Requested date",
};

const filled = (s?: string) => typeof s === "string" && s.trim().length > 0;

/** Which required inputs are missing, and per-field problems. Explicit "none" answers are valid. A blank budget is unknown. */
export function assessMonthly(f: MonthlyFields): { missing: string[]; errors: Record<string, string> } {
  const missing: string[] = [];
  const errors: Record<string, string> = {};
  if (!filled(f.collections)) missing.push("collections");
  if (!f.offers || (f.offers.mode === "offer" && !filled(f.offers.text))) missing.push("offers");
  if (!f.budget || f.budget.mode === "unknown") missing.push("budget");
  else if (f.budget.mode === "paid") {
    if (!f.budget.amountMinor || !f.budget.currency) {
      missing.push("budget");
      errors.budget = "A paid budget needs a currency and a positive amount.";
    }
  }
  if (!f.festiveDates || (f.festiveDates.mode === "dates" && !filled(f.festiveDates.text))) missing.push("festiveDates");
  if (!filled(f.objective)) missing.push("objective");
  for (const m of missing) errors[m] ??= `${FIELD_LABELS[m]} is still needed.`;
  return { missing, errors };
}

export function assessOneOff(f: OneOffFields): { missing: string[]; errors: Record<string, string> } {
  const missing = ONE_OFF_REQUIRED.filter((k) => !filled(f[k] as string | undefined));
  return { missing, errors: Object.fromEntries(missing.map((m) => [m, `${FIELD_LABELS[m]} is still needed.`])) };
}

export const BRIEF_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  shared_partial: "Shared (partial)",
  submitted: "Submitted",
  clarification_requested: "Clarification requested",
  accepted: "Accepted",
  declined: "Declined",
  cancelled: "Cancelled",
};

export function assessBrief(kind: "monthly" | "one_off", f: MonthlyFields | OneOffFields) {
  return kind === "monthly" ? assessMonthly(f as MonthlyFields) : assessOneOff(f as OneOffFields);
}
