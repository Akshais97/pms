import { Temporal } from "@js-temporal/polyfill";
import { finishOf, isWorking, toDay, workingDays, workingFrom, type Calendar, type Day, type GanttTask } from "@/components/gantt/schedule";

export const DEMO_MONTH = "2027-03";
export const WEEKDAYS: Calendar = { workdays: [1, 2, 3, 4, 5], holidays: [] };

export type CampaignStep = GanttTask & { responsibility: string; description: string; ruleDate: Day; reconciledDate: Day };
export function campaignPlan(month: string, calendar: Calendar) {
  const campaign = Temporal.PlainYearMonth.from(month);
  const date = (offset: number, day: number) => toDay(campaign.add({ months: offset }).toPlainDate({ day }).toString());
  const prior = (day: Day) => workingFrom(day, calendar, -1);
  const next = (day: Day) => workingFrom(day + 1, calendar);
  const requestedBrief = date(-2, 22), requestedConcepts = date(-1, 3);
  const brief = prior(requestedBrief), concepts = prior(requestedConcepts);
  const requestedFeedback = requestedConcepts + 2;
  const feedback = prior(concepts + 2);
  const requestedProduction = date(-1, 19);
  const productionStart = next(feedback);
  const production = finishOf(productionStart, 10, calendar);
  const requestedReview = date(-1, 23);
  const review = [requestedReview, requestedReview - 1, requestedReview + 1].find(day => day >= production && isWorking(day, calendar));
  const creativeReview = review ?? next(Math.max(production - 1, requestedReview - 1));
  const requestedFinal = date(-1, 26);
  const revisionStart = next(creativeReview);
  const revisionEnd = finishOf(revisionStart, 3, calendar);
  const finalAssets = Math.max(prior(requestedFinal), revisionEnd);
  const requestedApproval = date(-1, 27), approval = Math.max(prior(requestedApproval), finalAssets);
  const launch = date(0, 1);

  const step = (id: string, title: string, side: "agency" | "client", responsibility: string, start: Day, end: Day, ruleDate: Day, dependsOn: string[], description: string, fixed = false): CampaignStep => {
    const days = Math.max(1, workingDays(start, end, calendar));
    return { id, title, side, responsibility, workstream: responsibility, start, days, dependsOn, original: { start, end: ruleDate }, baseline: { start, end, days }, fixed, ruleDate, reconciledDate: end, description };
  };
  const steps = [
    step("brief", "Social media calendar brief", "client", "Client", brief, brief, requestedBrief, [], "Submit the brief two months before the campaign month."),
    step("concepts", "Concepts, deliverables and media plan", "agency", "Agency", next(brief), concepts, requestedConcepts, ["brief"], "Share concepts, notes, names, post and media allocations, offer strategy and website requirements."),
    step("feedback", "Confirm concepts and media plan", "client", "Client", feedback, feedback, requestedFeedback, ["concepts"], "Confirm concepts, deliverables and the media plan within two calendar days. Adjust the window if complexity requires it."),
    step("production", "Creative production and internal review", "agency", "Agency & BM Team", productionStart, production, requestedProduction, ["feedback"], "Allow 10 working days for stories, posts, reels, banners and emailers, including BM review and corrections."),
    step("review", "Client creative submission and review", "client", "Agency & Client", creativeReview, creativeReview, requestedReview, ["production"], "Share the creative and gather client feedback. The 23rd can move by one day for weekends."),
    step("revisions", "Revisions and final asset submission", "agency", "Agency", revisionStart, finalAssets, requestedFinal, ["review"], "Allow three working days for edits and parallel production of banners, emailers, in-store and performance assets. Share the complete set."),
    step("approval", "Final asset approval", "client", "Client", approval, approval, requestedApproval, ["revisions"], "Confirm all assets for rollout."),
    step("rollout", "Campaign rollout", "agency", "Agency", launch, launch, launch, ["approval"], "Publishing and media execution begin on the first day of the campaign month.", true),
  ];
  const notes = [
    ...(production !== prior(requestedProduction) ? ["The 10-working-day production window and the 19th target differ for this month. Review the production start with the BM team."] : []),
    ...(review == null ? ["The creative review falls outside the one-day adjustment window. Confirm a revised review date."] : []),
    ...(finalAssets > prior(requestedFinal) ? ["The three-working-day revision window moves final submission after its adjusted target."] : []),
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
