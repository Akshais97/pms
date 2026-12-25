import "server-only";
import { requireProject, VISIBLE_PROJECT_SQL, type AccessCtx } from "../access";
import { now } from "../clock";
import { one } from "../db";
import type { ReportFilters } from "./reports";
import { metrics } from "./workspace";

const rate = (numerator: number, denominator: number) =>
  denominator > 0 ? { numerator, denominator, value: numerator / denominator } : null;

export async function collaborationReport(ctx: AccessCtx, f: ReportFilters) {
  const project = f.projectId ? await requireProject(ctx, f.projectId) : null;
  const end = new Date(Math.min(now().getTime(), f.period.to.getTime()));
  const args = [ctx.tenantId, ctx.accountId, ctx.isAgency, f.projectId ?? null, f.period.from, end];
  const scope = `${VISIBLE_PROJECT_SQL} and ($4::uuid is null or p.id=$4)`;
  // The approved schedule is the commitment. A forecast alone never changes the deadline.
  const [base, tasks, reviews] = await Promise.all([
    metrics(ctx, f.period, f.projectId),
    one<{ due: number; on_time: number; original_due: number; original_on_time: number;
      agency: number; delivered: number; client_open: number; agency_open: number }>(
      `with work as (
         select t.side, t.original_due, coalesce(t.agreed_due, t.original_due) due, t.actual_at
         from portal.tasks t join portal.projects p on p.id=t.project_id
         where ${scope} and ($3::boolean or t.shared) and t.required and t.stage <> 'cancelled'
       )
       select count(*) filter(where due between $5 and $6)::int due,
              count(*) filter(where due between $5 and $6 and actual_at <= due)::int on_time,
              count(*) filter(where original_due between $5 and $6)::int original_due,
              count(*) filter(where original_due between $5 and $6 and actual_at <= original_due)::int original_on_time,
              count(*) filter(where side='agency' and due between $5 and $6)::int agency,
              count(*) filter(where side='agency' and due between $5 and $6 and actual_at <= due)::int delivered,
              count(*) filter(where side='client' and due between $5 and $6 and (actual_at is null or actual_at > $6))::int client_open,
              count(*) filter(where side='agency' and due between $5 and $6 and (actual_at is null or actual_at > $6))::int agency_open
       from work`, args),
    one<{ completed: number; due: number; decided: number; feedback: number }>(
      `with reviews as (
         select v.id, d.id deliverable, v.review_due_at due, x.decided_at, x.outcome,
           least(x.decided_at, (
             select min(m.created_at)
             from portal.threads th join portal.messages m on m.thread_id=th.id and m.removed_at is null
             join portal.users u on u.id=m.author_id and u.side='client'
             left join portal.pins pin on pin.thread_id=th.id
             where th.project_id=p.id and m.created_at >= v.published_at and
               ((th.anchor_kind='version' and th.anchor_id=v.id) or (th.anchor_kind='pin' and pin.version_id=v.id))
           )) responded
         from portal.versions v join portal.deliverables d on d.id=v.deliverable_id
         join portal.projects p on p.id=d.project_id left join portal.decisions x on x.version_id=v.id
         where ${scope} and v.published_at is not null and
           (v.review_due_at between $5 and $6 or x.decided_at between $5 and $6)
       )
       select count(distinct deliverable) filter(where outcome='approved' and decided_at between $5 and $6)::int completed,
              count(*) filter(where due between $5 and $6)::int due,
              count(*) filter(where due between $5 and $6 and decided_at <= due)::int decided,
              count(*) filter(where due between $5 and $6 and responded <= due)::int feedback
       from reviews`, args),
  ]);
  if (!tasks || !reviews) throw new Error("Report aggregation failed");
  return {
    ...base,
    project: project?.name ?? null,
    onTimeMilestones: rate(tasks.on_time, tasks.due),
    originalAdherence: rate(tasks.original_on_time, tasks.original_due),
    agencyDelivery: rate(tasks.delivered, tasks.agency),
    approvalTurnaround: rate(reviews.decided, reviews.due),
    feedbackWithinSla: rate(reviews.feedback, reviews.due),
    completedDeliverables: reviews.completed,
    clientOverdue: tasks.client_open,
    agencyOverdue: tasks.agency_open,
  };
}

export type CollaborationReport = Awaited<ReturnType<typeof collaborationReport>>;
