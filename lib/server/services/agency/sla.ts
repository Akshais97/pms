import "server-only";
import type { PoolClient } from "pg";
import type { AccessCtx } from "../../access";
import { addWorkingMinutes, calendarFromSettings, endOfWorkday, type WorkCalendar } from "../../calendar";
import { one } from "../../db";

/**
 * The agency's own time limits (AGENCY_DECISIONS.md). Both are worked out from the client's working calendar.
 * Without a calendar there is no limit to show: a date is never made up.
 */
export async function calendarOf(accountId: string, c?: PoolClient): Promise<WorkCalendar | null> {
  const a = await one<{ timezone: string; settings: unknown }>(`select timezone, settings from portal.accounts where id=$1`, [accountId], c);
  return a ? calendarFromSettings(a.timezone, a.settings) : null;
}

/** A complete brief is reviewed within the client's review limit, counted in working time from when it arrived. */
export async function briefReviewDue(ctx: AccessCtx, at: Date, c?: PoolClient) {
  const cal = await calendarOf(ctx.accountId, c);
  return cal ? addWorkingMinutes(at, ctx.policy.briefReviewMinutes, cal) : null;
}

/** Revisions are due the same day: closing time today, or of the next working day when today is already over. */
export async function revisionDue(accountId: string, at: Date, c?: PoolClient) {
  const cal = await calendarOf(accountId, c);
  return cal ? endOfWorkday(at, cal) : null;
}

/** Close delays by episode key prefix once the work they waited for has happened, and drop their unsent emails. */
export async function settleDelays(c: PoolClient, accountId: string, keyPrefix: string, at: Date, resolution: string) {
  const r = await c.query<{ id: string }>(
    `update portal.blockers set resolved_at=greatest($3::timestamptz, opened_at), resolution=$4 where account_id=$1 and starts_with(episode_key, $2) and resolved_at is null returning id`,
    [accountId, keyPrefix, at, resolution]);
  for (const b of r.rows) await c.query(`update portal.outbox set status='cancelled' where account_id=$1 and status='pending' and dedupe_key like $2`, [accountId, `blocker:${b.id}:%`]);
  return r.rowCount ?? 0;
}

/** Keep a task in step with the creatives linked to it, so the plan never needs a second manual update. */
export async function syncTaskFromCreatives(c: PoolClient, taskId: string | null, at: Date) {
  if (!taskId) return;
  const r = await c.query<{ status: string | null }>(
    `select (select v.status from portal.versions v where v.deliverable_id=d.id and v.status <> 'superseded' order by v.seq desc limit 1) status
       from portal.deliverables d where d.task_id=$1 and d.archived_at is null`, [taskId]);
  if (!r.rowCount) return;
  const s = r.rows.map((x) => x.status);
  const stage = s.every((x) => x === "approved") ? "complete" : s.some((x) => x === "changes_requested" || x === null) ? "in_progress" : s.some((x) => x === "in_review") ? "awaiting_client" : "in_review";
  const u = await c.query(
    `update portal.tasks set stage=$2, actual_at=case when $2='complete' then $3::timestamptz else null end, revision=revision+1 where id=$1 and stage <> 'cancelled' and stage <> $2 returning account_id`, [taskId, stage, at]);
  if (u.rowCount && stage === "complete") await settleDelays(c, u.rows[0].account_id, `task:${taskId}:`, at, "Task completed");
}
