import "server-only";
import { assess, PILOT, type Facts, type Side } from "@/components/risk/risk";
import { ganttCalendar, localDay, WEEKDAYS } from "@/lib/shared/campaign-plan";
import type { AccessCtx } from "../access";
import { one, q } from "../db";
import { now } from "../clock";
import { timeline } from "./workspace";
import { listReviews } from "./reviews";
import { getScope } from "./scope";

export async function riskRadar(ctx: AccessCtx) {
  const base = `/w/${ctx.accountId}`;
  const [dates, review, scope, account, rollouts] = await Promise.all([
    timeline(ctx), listReviews(ctx), getScope(ctx),
    one<{ settings: { riskRadar?: { soon?: number; rounds?: number } } }>("select settings from portal.accounts where id=$1 and tenant_id=$2", [ctx.accountId, ctx.tenantId]),
    q<{ id: string; title: string; publish_at: Date; task_id: string | null }>(
      `select d.id, d.title, d.publish_at, d.task_id from portal.deliverables d join portal.projects p on p.id=d.project_id
        where d.tenant_id=$1 and d.account_id=$2 and ($3::boolean or (p.published and exists
          (select 1 from portal.versions v where v.deliverable_id=d.id and v.published_at is not null)))
        and d.publish_at >= $4 and d.released_version_id is null order by d.publish_at limit 100`,
      [ctx.tenantId, ctx.accountId, ctx.isAgency, now()],
    ),
  ]);
  const day = (value: Date | string) => localDay(new Date(value).toISOString(), ctx.timezone);
  const cal = dates.calendar && ganttCalendar(dates.calendar);
  const calendar = cal?.workdays.length ? cal : WEEKDAYS;
  const pending = dates.tasks.filter(t => !t.actual && t.stage !== "complete");
  const owner = (side: string): Side => side === "client" ? "client" : "agency";
  const taskLink = (task: { projectId: string; id: string }) => `${base}/projects/${task.projectId}?task=${task.id}`;
  const revisions = new Map<string, { id: string; title: string; rounds: number; href: string }>();
  for (const row of [...review.pending, ...review.history]) {
    const project = revisions.get(row.project_id) ?? { id: row.project_id, title: row.project_name, rounds: 0, href: `${base}/projects/${row.project_id}` };
    project.rounds += row.rounds;
    revisions.set(row.project_id, project);
  }
  const facts: Facts = {
    today: day(dates.asOf), calendar,
    inputs: dates.blockers.flatMap(blocker => blocker.resolved_at ? [] : [{
      id: String(blocker.id), title: String(blocker.cause), from: owner(String(blocker.side)), due: day(blocker.due_at),
      holdsUp: pending.filter(t => blocker.task_id !== null && t.dependsOn.includes(blocker.task_id)).map(t => t.title),
      href: `${base}/timeline?project=${blocker.project_id}#blockers`,
    }]),
    targets: rollouts.flatMap(rollout => {
      const task = pending.find(t => t.id === rollout.task_id);
      return task?.forecast ? [{ id: rollout.id, title: rollout.title, date: day(rollout.publish_at), ready: day(task.forecast), href: `${base}/approvals/${rollout.id}` }] : [];
    }),
    deadlines: pending.flatMap(task => {
      const due = task.agreed ?? task.original;
      return due ? [{ id: task.id, title: task.title, owner: owner(task.side), due: day(due), href: taskLink(task) }] : [];
    }),
    approvals: review.pending.flatMap(row => row.published_at && row.review_due_at ? [{
      id: row.version_id, title: row.title, sent: day(row.published_at), due: day(row.review_due_at),
      href: `${base}/approvals/${row.id}?version=${row.version_id}`,
    }] : []),
    projects: [...revisions.values()],
    scope: scope.lines.map(line => ({
      ...line, category: `${line.category.replaceAll("_", " ")} · ${line.period}`,
      pending: scope.changes.filter(ch => ch.scope_line_id === line.id && ch.status === "quoted").reduce((sum, ch) => sum + Number(ch.units), 0),
      href: `${base}/scope?period=${line.period}`,
    })),
  };
  const value = (input: unknown, fallback: number, min: number, max: number) => typeof input === "number" && Number.isInteger(input) && input >= min && input <= max ? input : fallback;
  return {
    signals: assess(facts, {
      soon: value(account?.settings.riskRadar?.soon, PILOT.soon, 0, 10),
      rounds: value(account?.settings.riskRadar?.rounds, PILOT.rounds, 1, 20),
    }),
    timezone: ctx.timezone, asOf: dates.asOf,
  };
}
