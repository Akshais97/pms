import "server-only";
import { one, q } from "../../db";
import { now } from "../../clock";
import { ApiError, conflict, forbidden, invalid } from "../../errors";
import { requireAgency, requireClient, requirePM, type AccessCtx } from "../../access";
import { scopeIds, type AgencyCtx } from "../../agency";
import { lockRevision, runCommand } from "../../commands";
import { accountPMs, logActivity, queueNotice } from "../../notify";
import { getBrief, loadBrief } from "../briefs";
import { planningView } from "../planning";
import { workingMinutesBetween } from "../../calendar";
import { calendarOf, settleDelays } from "./sla";
import { campaignRules } from "./settings";
import { clientList, peopleByClient } from "./common";

const CHASE_GAP = 60 * 60_000;

export async function intakeList(a: AgencyCtx, clientId?: string | null) {
  const ids = scopeIds(a, clientId);
  const items = await q<{ id: string; account_id: string; client: string; title: string; kind: string; status: string; project: string | null; project_id: string | null; due_at: Date | null; review_due_at: Date | null; first_receipt_at: Date | null; accepted_at: Date | null; closed_reason: string | null; amend_requested_at: Date | null; owner: string | null; assignee: string | null; chased_at: Date | null; missing: string[] | null; created_at: Date; revision: number; published: boolean | null }>(
    `select b.id, b.account_id, a.name client, b.title, b.kind, coalesce(b.closed_kind, b.status) status, p.name project, b.project_id,
            case when b.status='clarification_requested' then coalesce(b.clarification_due_at, b.due_at) else b.due_at end due_at,
            b.review_due_at, b.first_receipt_at, b.accepted_at, b.closed_reason, b.amend_requested_at, o.display_name "owner", s.display_name assignee, b.created_at, b.revision, p.published,
            (select max(created_at) from portal.activity x where x.subject_kind='brief' and x.subject_id=b.id and x.kind='brief.chased') chased_at,
            (select x.missing from portal.brief_submissions x where x.brief_id=b.id order by seq desc limit 1) missing
       from portal.briefs b join portal.accounts a on a.id=b.account_id left join portal.projects p on p.id=b.project_id
       left join portal.users o on o.id=b.owner_user_id left join portal.users s on s.id=b.assignee_user_id
      where b.account_id = any($1::uuid[]) and (b.kind='monthly' or b.first_receipt_at is not null or b.closed_at is not null)
      order by coalesce(b.review_due_at, b.due_at, b.created_at) limit 400`, [ids]);
  const contacts = await q<{ account_id: string; id: string; name: string }>(
    `select m.account_id, u.id, u.display_name "name" from portal.memberships m join portal.users u on u.id=m.user_id where m.account_id = any($1::uuid[]) and m.active and m.revoked_at is null and u.active and m.role like 'client_%' order by u.display_name`, [ids]);
  // Campaigns with nobody asked for the brief yet.
  const unasked = await q<{ id: string; account_id: string; client: string; name: string; period: string | null }>(
    `select p.id, p.account_id, a.name client, p.name, p.period from portal.projects p join portal.accounts a on a.id=p.account_id
      where p.account_id = any($1::uuid[]) and p.series_key is not null and p.period >= to_char($2::timestamptz, 'YYYY-MM')
        and not exists (select 1 from portal.briefs b where b.project_id=p.id and b.closed_at is null) order by p.period`, [ids, now()]);
  const projects = await q<{ id: string; account_id: string; name: string }>(`select id, account_id, name from portal.projects where account_id = any($1::uuid[]) order by period desc nulls last, name`, [ids]);
  const at = now(), t = at.getTime();
  const limits = new Map(await Promise.all(a.accounts.filter((x) => ids.includes(x.accountId)).map(async (x) => [x.accountId, { cal: await calendarOf(x.accountId), limit: x.policy.briefReviewMinutes }] as const)));
  /** Working minutes left of the review limit, negative once it has passed. Null when there is no limit to show. */
  const review = (b: { account_id: string; status: string; review_due_at: Date | null }) => {
    const { cal, limit } = limits.get(b.account_id)!, due = b.review_due_at;
    if (b.status !== "submitted" || !due || !cal) return null;
    return { left: due > at ? workingMinutesBetween(at, due, cal) : -workingMinutesBetween(due, at, cal), limit };
  };
  return { asOf: now().toISOString(), clients: clientList(a), people: await peopleByClient(ids), contacts, unasked, projects, briefDay: (await campaignRules(a.tenantId)).briefDay,
    items: items.map((b) => ({ ...b, review: review(b), overdue: b.status === "submitted" ? !!b.review_due_at && b.review_due_at.getTime() < t : ["draft", "shared_partial", "clarification_requested"].includes(b.status) && !!b.due_at && b.due_at.getTime() < t })) };
}

/** One brief with everything the PM needs to decide on it and hand the work out. */
export async function intakeDetail(ctx: AccessCtx, id: string) {
  requireAgency(ctx);
  const b = await getBrief(ctx, id);
  const plan = b.project_id && b.status === "accepted" ? await planningView(ctx, b.project_id) : null;
  // Who looks after it is agency-only, so it isn't part of the shared brief record.
  const { assignee_user_id } = (await one<{ assignee_user_id: string | null }>(`select assignee_user_id from portal.briefs where id=$1`, [b.id]))!;
  return { ...b, assignee_user_id, client: ctx.accountName, clientId: ctx.accountId, timezone: ctx.timezone, isPM: ctx.isPM,
    asOf: now().toISOString(), plan: plan ? { projectId: plan.project.id, tasks: plan.tasks.filter((k) => k.side === "agency" && !["complete", "cancelled"].includes(String(k.stage))) } : null };
}

/** Remind the client about a brief they still owe. At most once an hour, so nobody gets a burst of emails. */
export async function chaseBrief(ctx: AccessCtx, id: string, input: { requestId: string; note?: string }) {
  requireAgency(ctx);
  const b = await loadBrief(ctx, id);
  return runCommand(ctx, "brief.chase", input.requestId, { id, ...input }, async (c) => {
    if (!["draft", "shared_partial", "clarification_requested"].includes(b.status)) throw conflict("The client has nothing left to send for this brief.");
    if (b.project_id && !(await one<{ published: boolean }>(`select published from portal.projects where id=$1`, [b.project_id], c))?.published) throw conflict("The client can't see this project yet. Share it first.");
    await c.query(`select id from portal.briefs where id=$1 for update`, [b.id]);
    const at = now();
    const last = await one<{ at: Date | null }>(`select max(created_at) at from portal.activity where subject_kind='brief' and subject_id=$1 and kind='brief.chased'`, [b.id], c);
    if (last?.at && at.getTime() - last.at.getTime() < CHASE_GAP && at >= last.at) throw conflict("A reminder went out less than an hour ago.");
    const to = b.owner_user_id ? [b.owner_user_id] : (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and role like 'client_%' and active and revoked_at is null`, [ctx.accountId])).rows.map((r) => r.user_id);
    if (!to.length) throw conflict("Nobody from this client can sign in yet. Add a contact in Admin first.");
    await c.query(`insert into portal.activity(tenant_id, account_id, project_id, actor_id, kind, subject_kind, subject_id, summary, client_visible, created_at) values ($1,$2,$3,$4,'brief.chased','brief',$5,$6,true,$7)`, [ctx.tenantId, ctx.accountId, b.project_id, ctx.user.id, b.id, `Reminder sent: ${b.title}`, at]);
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: to, kind: "brief.chased", title: `Reminder: ${b.title}`, body: input.note?.trim() || `${ctx.user.displayName} is waiting for your brief inputs.`, link: `/w/${ctx.accountId}/briefs/${b.id}`, eventKey: `brief:${b.id}:chase:${at.toISOString()}` });
    return { id: b.id, chasedAt: at.toISOString(), people: to.length };
  });
}

/** The PM changes when a brief is due or who answers it, before the client has sent it. */
export async function rescheduleBrief(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; dueAt?: string | null; ownerUserId?: string | null }) {
  requirePM(ctx);
  const b = await loadBrief(ctx, id);
  if (!["draft", "shared_partial"].includes(b.status)) throw conflict("The due date can change only while the client is still filling in the brief.");
  const due = input.dueAt ? new Date(input.dueAt) : input.dueAt === null ? null : b.due_at;
  const at = now();
  if (input.dueAt && due!.getTime() <= at.getTime()) throw invalid({ dueAt: "Choose a time in the future." });
  return runCommand(ctx, "brief.reschedule", input.requestId, { id, ...input }, async (c) => {
    if (input.ownerUserId && !(await c.query(`select 1 from portal.memberships where account_id=$1 and user_id=$2 and active and revoked_at is null and role like 'client_%'`, [ctx.accountId, input.ownerUserId])).rowCount) throw invalid({ ownerUserId: "Choose a contact from this client." });
    const revision = await lockRevision(c, "portal.briefs", b.id, input.expectedRevision);
    await c.query(`update portal.briefs set due_at=$2, owner_user_id=case when $3 then $4::uuid else owner_user_id end where id=$1`, [b.id, due, input.ownerUserId !== undefined, input.ownerUserId ?? null]);
    const moved = due?.getTime() !== b.due_at?.getTime();
    if (moved) await settleDelays(c, ctx.accountId, `brief:${b.id}:`, at, "Due date changed by the agency");
    const when = due ? due.toLocaleString("en-GB", { timeZone: ctx.timezone, dateStyle: "long", timeStyle: "short" }) : null;
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: b.project_id, actorId: ctx.user.id, kind: "brief.rescheduled", subjectKind: "brief", subjectId: b.id, summary: moved ? `${b.title}: ${when ? `due ${when}` : "due date removed"}` : `${b.title}: contact changed` });
    const owner = input.ownerUserId ?? b.owner_user_id;
    if (owner && when) await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [owner], kind: "brief.requested", title: `Brief due: ${b.title}`, body: `Now due ${when}.`, link: `/w/${ctx.accountId}/briefs/${b.id}`, eventKey: `brief:${b.id}:due:${revision}` });
    return { id: b.id, revision };
  });
}

/**
 * Close a brief without doing the work. The agency declines a request or cancels a brief it asked for;
 * the client can cancel their own request until it is accepted. Everything already sent stays on record.
 */
export async function closeBrief(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; reason: string }) {
  const b = await loadBrief(ctx, id);
  if (ctx.isAgency) requirePM(ctx);
  else if (b.kind !== "one_off") throw forbidden("Ask your agency to cancel a monthly brief.");
  if (b.closed_at) throw conflict(`This brief was already ${b.status}.`);
  if (b.status === "accepted") throw conflict(ctx.isAgency ? "This brief was accepted. Cancel its project tasks instead." : "Your agency accepted this request. Talk to them about stopping the work.");
  const kind = ctx.isAgency && b.kind === "one_off" ? "declined" : "cancelled";
  if (ctx.isAgency && !input.reason.trim()) throw invalid({ reason: "Tell the client why." });
  return runCommand(ctx, "brief.close", input.requestId, { id, ...input }, async (c) => {
    const revision = await lockRevision(c, "portal.briefs", b.id, input.expectedRevision);
    const at = now();
    await c.query(`update portal.briefs set closed_at=$2, closed_kind=$3, closed_reason=$4, closed_by=$5, review_due_at=null where id=$1`, [b.id, at, kind, input.reason.trim() || null, ctx.user.id]);
    for (const k of ["brief", "intake"]) await settleDelays(c, ctx.accountId, `${k}:${b.id}:`, at, `Brief ${kind}`);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: b.project_id, actorId: ctx.user.id, kind: `brief.${kind}`, subjectKind: "brief", subjectId: b.id, summary: `${ctx.user.displayName} ${kind} “${b.title}”` });
    const clients = (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and role like 'client_%' and active and revoked_at is null and ($2::uuid is null or user_id=$2)`, [ctx.accountId, b.owner_user_id])).rows.map((r) => r.user_id);
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: ctx.isAgency ? clients : await accountPMs(c, ctx.accountId, ctx.tenantId), excludeUserId: ctx.user.id, kind: `brief.${kind}`, title: `${kind === "declined" ? "Request declined" : "Brief cancelled"}: ${b.title}`, body: input.reason.trim() || `${ctx.user.displayName} cancelled this request.`, link: ctx.isAgency ? `/w/${ctx.accountId}/briefs/${b.id}` : `/agency/intake?client=${ctx.accountId}&brief=${b.id}`, eventKey: `brief:${b.id}:${kind}:${revision}` });
    return { id: b.id, revision, status: kind };
  });
}

/** Undo a decline or a cancellation. The brief returns to where it was. */
export async function reopenBrief(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number }) {
  requirePM(ctx);
  const b = await loadBrief(ctx, id);
  if (!b.closed_at) throw conflict("This brief is already open.");
  return runCommand(ctx, "brief.reopen", input.requestId, { id, ...input }, async (c) => {
    const revision = await lockRevision(c, "portal.briefs", b.id, input.expectedRevision);
    await c.query(`update portal.briefs set closed_at=null, closed_kind=null, closed_reason=null, closed_by=null where id=$1`, [b.id]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: b.project_id, actorId: ctx.user.id, kind: "brief.reopened", subjectKind: "brief", subjectId: b.id, summary: `Reopened: ${b.title}` });
    return { id: b.id, revision };
  });
}

/** The client asks to change a brief the agency already accepted. */
export async function requestAmendment(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; reason: string }) {
  requireClient(ctx);
  const b = await loadBrief(ctx, id);
  if (b.status !== "accepted") throw new ApiError(409, "not_accepted", "You can still edit this brief directly.");
  if (b.amend_requested_at) throw conflict("Your agency already has this change request.");
  if (!input.reason.trim()) throw invalid({ reason: "Say what needs to change." });
  return runCommand(ctx, "brief.amend_request", input.requestId, { id, ...input }, async (c) => {
    const revision = await lockRevision(c, "portal.briefs", b.id, input.expectedRevision);
    await c.query(`update portal.briefs set amend_requested_at=$2, amend_requested_by=$3, amend_request=$4 where id=$1`, [b.id, now(), ctx.user.id, input.reason.trim()]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: b.project_id, actorId: ctx.user.id, kind: "brief.amend_requested", subjectKind: "brief", subjectId: b.id, summary: `Change requested on an accepted brief: ${b.title}` });
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: await accountPMs(c, ctx.accountId, ctx.tenantId), kind: "brief.amend_requested", title: `Brief change requested: ${b.title}`, body: `${ctx.user.displayName}: ${input.reason.trim()}`, link: `/agency/intake?client=${ctx.accountId}&brief=${b.id}`, eventKey: `brief:${b.id}:amend:${revision}` });
    return { id: b.id, revision };
  });
}

/**
 * Open an accepted brief for changes, or refuse the client's request. The accepted version stays in the
 * history and the client edits their own words: the agency never rewrites a brief.
 */
export async function answerAmendment(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; allow: boolean; reason: string; dueAt?: string | null }) {
  requirePM(ctx);
  const b = await loadBrief(ctx, id);
  if (b.status !== "accepted") throw conflict("Only an accepted brief can be reopened for changes.");
  if (!input.allow && !b.amend_requested_at) throw conflict("The client hasn't asked for a change.");
  if (!input.reason.trim()) throw invalid({ reason: input.allow ? "Say what the client should change." : "Tell the client why." });
  const due = input.allow && input.dueAt ? new Date(input.dueAt) : null;
  if (due && due.getTime() <= now().getTime()) throw invalid({ dueAt: "Choose a time in the future." });
  return runCommand(ctx, "brief.amend", input.requestId, { id, ...input }, async (c) => {
    const revision = await lockRevision(c, "portal.briefs", b.id, input.expectedRevision);
    const at = now();
    if (input.allow) await c.query(`update portal.briefs set status='clarification_requested', clarification=$2, clarification_due_at=$3, amend_requested_at=null, amend_requested_by=null, amend_request=null where id=$1`,
      [b.id, JSON.stringify({ fields: [], reason: input.reason.trim(), requestedAt: at.toISOString(), amendment: true }), due]);
    else await c.query(`update portal.briefs set amend_requested_at=null, amend_requested_by=null, amend_request=null where id=$1`, [b.id]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: b.project_id, actorId: ctx.user.id, kind: input.allow ? "brief.amend_opened" : "brief.amend_refused", subjectKind: "brief", subjectId: b.id, summary: input.allow ? `Brief opened for changes: ${b.title}` : `Brief stays as accepted: ${b.title}` });
    const to = [b.owner_user_id, ...(await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and role like 'client_%' and active and revoked_at is null and $2::uuid is null`, [ctx.accountId, b.owner_user_id])).rows.map((r) => r.user_id)].filter((x): x is string => !!x);
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: to, kind: input.allow ? "brief.amend_opened" : "brief.amend_refused", title: input.allow ? `Update your brief: ${b.title}` : `Brief unchanged: ${b.title}`, body: input.reason.trim(), link: `/w/${ctx.accountId}/briefs/${b.id}`, eventKey: `brief:${b.id}:amend_answer:${revision}` });
    return { id: b.id, revision, allowed: input.allow };
  });
}

/** Who on the agency side looks after this brief. */
export async function assignBrief(ctx: AccessCtx, id: string, input: { requestId: string; userId: string | null }) {
  requirePM(ctx);
  const b = await loadBrief(ctx, id);
  return runCommand(ctx, "brief.assign", input.requestId, { id, ...input }, async (c) => {
    if (input.userId && !(await c.query(`select 1 from portal.memberships where account_id=$1 and user_id=$2 and active and revoked_at is null and role like 'agency_%'`, [ctx.accountId, input.userId])).rowCount) throw invalid({ userId: "Choose someone who works on this client." });
    await c.query(`update portal.briefs set assignee_user_id=$2 where id=$1`, [b.id, input.userId]);
    if (input.userId) await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [input.userId], excludeUserId: ctx.user.id, kind: "work.assigned", title: `Brief for you: ${b.title}`, body: `${ctx.user.displayName} asked you to look after this brief for ${ctx.accountName}.`, link: `/agency/intake?client=${ctx.accountId}&brief=${b.id}`, eventKey: `brief:${b.id}:assignee:${input.requestId}` });
    return { id: b.id, userId: input.userId };
  });
}
