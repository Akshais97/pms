import { Temporal } from "@js-temporal/polyfill";
import { finishOf, isWorking, toDay, workingDays, workingFrom, type Calendar, type Day, type GanttTask } from "@/components/gantt/schedule";

export const WEEKDAYS: Calendar = { workdays: [1, 2, 3, 4, 5], holidays: [] };

export type CampaignStep = GanttTask & { responsibility: string; description: string; ruleDate: Day; reconciledDate: Day };

/** The monthly template's dates. Admin can change them for the whole agency; months are counted from the campaign month. */
export type CampaignRules = { briefDay: number; conceptsDay: number; feedbackDays: number; productionDays: number; productionDay: number; reviewDay: number; revisionDays: number; finalDay: number; approvalDay: number };
/** The brief is due on the 22nd two months before; revisions take one working day (same-day revisions). */
export const DEFAULT_RULES: CampaignRules = { briefDay: 22, conceptsDay: 3, feedbackDays: 2, productionDays: 10, productionDay: 19, reviewDay: 23, revisionDays: 1, finalDay: 26, approvalDay: 27 };
export const RULE_LIMITS: Record<keyof CampaignRules, [number, number]> = { briefDay: [1, 28], conceptsDay: [1, 28], feedbackDays: [0, 14], productionDays: [1, 30], productionDay: [1, 28], reviewDay: [1, 28], revisionDays: [1, 10], finalDay: [1, 28], approvalDay: [1, 28] };
/** Unknown or out-of-range values fall back to the default for that date. */
export function readRules(raw: unknown): CampaignRules {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries((Object.keys(DEFAULT_RULES) as (keyof CampaignRules)[]).map((k) => {
    const v = r[k], [min, max] = RULE_LIMITS[k];
    return [k, typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : DEFAULT_RULES[k]];
  })) as CampaignRules;
}

export function campaignPlan(month: string, calendar: Calendar, rules: CampaignRules = DEFAULT_RULES) {
  const campaign = Temporal.PlainYearMonth.from(month);
  const date = (offset: number, day: number) => toDay(campaign.add({ months: offset }).toPlainDate({ day }).toString());
  const prior = (day: Day) => workingFrom(day, calendar, -1);
  const next = (day: Day) => workingFrom(day + 1, calendar);
  const requestedBrief = date(-2, rules.briefDay), requestedConcepts = date(-1, rules.conceptsDay);
  const brief = prior(requestedBrief), concepts = prior(requestedConcepts);
  const requestedFeedback = requestedConcepts + rules.feedbackDays;
  const feedback = prior(concepts + rules.feedbackDays);
  const requestedProduction = date(-1, rules.productionDay);
  const productionStart = next(feedback);
  const production = finishOf(productionStart, rules.productionDays, calendar);
  const requestedReview = date(-1, rules.reviewDay);
  const review = [requestedReview, requestedReview - 1, requestedReview + 1].find(day => day >= production && isWorking(day, calendar));
  const creativeReview = review ?? next(Math.max(production - 1, requestedReview - 1));
  const requestedFinal = date(-1, rules.finalDay);
  const revisionStart = next(creativeReview);
  const revisionEnd = finishOf(revisionStart, rules.revisionDays, calendar);
  const finalAssets = Math.max(prior(requestedFinal), revisionEnd);
  const requestedApproval = date(-1, rules.approvalDay), approval = Math.max(prior(requestedApproval), finalAssets);
  const launch = date(0, 1);

  const step = (id: string, title: string, side: "agency" | "client", responsibility: string, start: Day, end: Day, ruleDate: Day, dependsOn: string[], description: string, fixed = false): CampaignStep => {
    const days = Math.max(1, workingDays(start, end, calendar));
    return { id, title, side, responsibility, workstream: responsibility, start, days, dependsOn, original: { start, end: ruleDate }, baseline: { start, end, days }, fixed, ruleDate, reconciledDate: end, description };
  };
  const steps = [
    step("brief", "Social media calendar brief", "client", "Client", brief, brief, requestedBrief, [], "Submit the brief two months before the campaign month."),
    step("concepts", "Concepts, deliverables and media plan", "agency", "Agency", next(brief), concepts, requestedConcepts, ["brief"], "Share concepts, notes, names, post and media allocations, offer strategy and website requirements."),
    step("feedback", "Confirm concepts and media plan", "client", "Client", feedback, feedback, requestedFeedback, ["concepts"], "Confirm concepts, deliverables and the media plan within the feedback window. Adjust the window if complexity requires it."),
    step("production", "Creative production and internal review", "agency", "Agency & Brand Managers", productionStart, production, requestedProduction, ["feedback"], `Allow ${rules.productionDays} working days for stories, posts, reels, banners and emailers, including brand manager review and corrections.`),
    step("review", "Client creative submission and review", "client", "Agency & Client", creativeReview, creativeReview, requestedReview, ["production"], "Share the creative and gather client feedback. The date can move by one day for weekends."),
    step("revisions", "Revisions and final asset submission", "agency", "Agency", revisionStart, finalAssets, requestedFinal, ["review"], "Edits are due the same working day the client asks for them. Finish banners, emailers, in-store and performance assets in parallel and share the complete set."),
    step("approval", "Final asset approval", "client", "Client", approval, approval, requestedApproval, ["revisions"], "Confirm all assets for rollout."),
    step("rollout", "Campaign rollout", "agency", "Agency", launch, launch, launch, ["approval"], "Publishing and media execution begin on the first day of the campaign month.", true),
  ];
  const notes = [
    ...(production !== prior(requestedProduction) ? [`The ${rules.productionDays}-working-day production window and its target date differ for this month. Review the production start with the brand managers.`] : []),
    ...(review == null ? ["The creative review falls outside the one-day adjustment window. Confirm a revised review date."] : []),
    ...(finalAssets > prior(requestedFinal) ? ["The revision window moves final submission after its adjusted target."] : []),
    ...(approval === finalAssets ? ["Final submission and client approval fall on the same working day. Confirm that the client can review that day."] : []),
    ...(approval >= launch ? ["Final approval reaches the rollout date or later. Confirm a revised plan before execution."] : []),
    ...(!isWorking(launch, calendar) ? ["Rollout is fixed on a non-working day. Confirm publishing coverage."] : []),
  ];
  return { steps, notes };
}

export function localDay(instant: string, zone: string): Day {
  return toDay(Temporal.Instant.from(instant).toZonedDateTimeISO(zone).toPlainDate().toString());
}

export function ganttCalendar(calendar: { workDays: number[]; holidays: string[] }) {
  return { workdays: [...new Set(calendar.workDays.filter(day => day >= 1 && day <= 7).map(day => day % 7))], holidays: calendar.holidays.map(toDay).filter(Number.isFinite) };
}
