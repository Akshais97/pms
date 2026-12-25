import "server-only";
import { one, q } from "../../db";
import { now } from "../../clock";
import { conflict } from "../../errors";
import { requireAgency, requirePM, type AccessCtx } from "../../access";
import { runCommand } from "../../commands";
import { logActivity, queueNotice } from "../../notify";
import { simulateTimeline, timeline } from "../workspace";
import { listDelays } from "./delays";

/** Every unfinished date on one client, with the private date beside the one the client knows. */
export async function scheduleView(ctx: AccessCtx) {
  requireAgency(ctx);
  const [t, own, projects, proposals, history, delays] = await Promise.all([
    timeline(ctx),
    q<{ id: string; internal_due: Date | null; revision: number; owner_id: string | null; owner: string | null; estimated_minutes: number | null; shared: boolean; template_step: string | null; sort_order: number | null; brief_id: string | null }>(
      `select k.id, k.internal_due, k.revision, k.owner_user_id owner_id, u.display_name "owner", k.estimated_minutes, k.shared, k.template_step, k.sort_order, (select b.id from portal.briefs b where b.task_id=k.id and b.closed_at is null limit 1) brief_id
         from portal.tasks k left join portal.users u on u.id=k.owner_user_id where k.account_id=$1`, [ctx.accountId]),
    q<{ id: string; name: string; period: string | null; published: boolean }>(`select id, name, period, published from portal.projects where account_id=$1 order by period desc nulls last, name`, [ctx.accountId]),
    q<{ id: string; task_id: string; proposed_due: Date; previous_due: Date | null; reason: string; status: string; decision_note: string | null; decided_at: Date | null; created_at: Date; proposer: string; decided_by: string | null }>(
      `select d.id, d.task_id, d.proposed_due, d.previous_due, d.reason, d.status, d.decision_note, d.decided_at, d.created_at, u.display_name proposer, x.display_name decided_by
         from portal.date_proposals d join portal.users u on u.id=d.proposed_by left join portal.users x on x.id=d.decided_by where d.account_id=$1 order by d.created_at desc limit 200`, [ctx.accountId]),
    q<{ id: string; task_id: string; field: string; before_at: Date | null; after_at: Date | null; reason: string; changed_at: Date; by: string }>(
      `select h.id, h.task_id, h.field, h.before_at, h.after_at, h.reason, h.changed_at, u.display_name "by" from portal.date_changes h join portal.users u on u.id=h.changed_by where h.account_id=$1 order by h.changed_at desc limit 200`, [ctx.accountId]),
    listDelays([ctx.accountId]),
  ]);
  const extra = new Map(own.map((o) => [o.id, o]));
  const tasks = t.tasks.map((k) => {
    const o = extra.get(k.id)!;
    return { ...k, client: k.agreed ?? k.original, internal: o.internal_due, revision: o.revision, ownerId: o.owner_id, owner: o.owner, estimatedMinutes: o.estimated_minutes, shared: o.shared, step: o.template_step, order: o.sort_order ?? 999, briefId: o.brief_id };
  }).sort((a, b) => a.order - b.order);
  return { asOf: t.asOf, problem: t.problem, timezone: t.timezone, calendar: t.calendar, client: { id: ctx.accountId, name: ctx.accountName }, isPM: ctx.isPM, projects, tasks, proposals, history, delays };
}

/** What moves if a client input arrives late. A calculation only: nothing is saved. */
export async function lateInput(ctx: AccessCtx, taskId: string, days: number) {
  requireAgency(ctx);
  const t = await one<{ project_id: string }>(`select project_id from portal.tasks where id=$1 and account_id=$2`, [taskId, ctx.accountId]);
  const r = await simulateTimeline(ctx, { taskId, delayDays: days, projectId: t?.project_id });
  const committed = new Map((await q<{ id: string; due: Date | null; side: string }>(`select id, coalesce(agreed_due, original_due) due, side from portal.tasks where project_id=$1`, [t!.project_id])).map((x) => [x.id, x]));
  return { ...r, changed: r.changed.map((c) => ({ ...c, side: committed.get(c.id)?.side ?? "agency", client: committed.get(c.id)?.due?.toISOString() ?? null, breaks: !!committed.get(c.id)?.due && new Date(c.after) > committed.get(c.id)!.due! })) };
}

/** Take back a date the client hasn't answered yet. */
export async function withdrawProposal(ctx: AccessCtx, id: string, input: { requestId: string }) {
  requirePM(ctx);
  return runCommand(ctx, "date.withdraw", input.requestId, { id }, async (c) => {
    const r = await c.query<{ task_id: string; title: string; project_id: string; shared: boolean }>(
      `update portal.date_proposals d set status='withdrawn', decided_by=$3, decided_at=$4, revision=d.revision+1 from portal.tasks k where d.id=$1 and d.account_id=$2 and d.status='proposed' and k.id=d.task_id returning d.task_id, k.title, k.project_id, k.shared`,
      [id, ctx.accountId, ctx.user.id, now()]);
    const p = r.rows[0];
    if (!p) throw conflict("The client already answered this, or it was withdrawn.");
    await c.query(`update portal.outbox set status='cancelled' where account_id=$1 and status='pending' and starts_with(dedupe_key, $2)`, [ctx.accountId, `date-proposal:${id}`]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: p.project_id, actorId: ctx.user.id, kind: "date.withdrawn", subjectKind: "task", subjectId: p.task_id, summary: `New date withdrawn: ${p.title}`, clientVisible: p.shared });
    const approvers = (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and active and revoked_at is null and (role='client_approver' or 'approve_creative'=any(capabilities))`, [ctx.accountId])).rows.map((x) => x.user_id);
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: approvers, kind: "date.withdrawn", title: `No longer needed: new date for ${p.title}`, body: "Your agency withdrew this date change. The current date stays.", link: `/w/${ctx.accountId}/timeline?project=${p.project_id}`, eventKey: `date-proposal:${id}:withdrawn`, email: false });
    return { id };
  });
}
