import "server-only";
import { one, q } from "../../db";
import { now } from "../../clock";
import { conflict, forbidden, invalid } from "../../errors";
import { requireAgency, requirePM, type AccessCtx } from "../../access";
import { scopeIds, type AgencyCtx } from "../../agency";
import { runCommand } from "../../commands";
import { logActivity, queueNotice } from "../../notify";
import { getDeliverable } from "../reviews";
import { decideInternalReview, internalReviewOf, requestInternalReview } from "./internal-review";
import { clientList, peopleByClient } from "./common";
import { laneOf } from "@/lib/shared/agency";

const APPROVED_DAYS = 30;

export async function board(a: AgencyCtx, clientId?: string | null) {
  const ids = scopeIds(a, clientId);
  const rows = await q<{ id: string; account_id: string; client: string; title: string; category: string; stage: string; project: string; project_id: string; published: boolean; owner_user_id: string | null; owner: string | null; internal_due: Date | null; revision_due_at: Date | null; estimated_minutes: number | null; board_order: number; revision: number; task: string | null; task_due: Date | null;
    version_id: string | null; seq: number | null; version_status: string | null; submitted_by: string | null; review_due_at: Date | null; reviewer: string | null; cover: string | null; decided_at: Date | null;
    ir_outcome: string | null; ir_at: Date | null; ir_reviewer: string | null; ir_reviewer_id: string | null; ir_due: Date | null; ir_note: string | null }>(
    `select d.id, d.account_id, a.name client, d.title, d.category, d.stage, p.name project, p.id project_id, p.published, d.owner_user_id, u.display_name "owner", d.internal_due, d.revision_due_at, d.estimated_minutes, d.board_order, d.revision,
            k.title task, coalesce(k.agreed_due, k.original_due) task_due,
            v.id version_id, v.seq, v.status version_status, v.submitted_by, v.review_due_at, ru.display_name reviewer,
            (select vf.file_id from portal.version_files vf join portal.files f on f.id=vf.file_id where vf.version_id=v.id and f.verified_mime like 'image/%' order by slide_no limit 1) cover,
            (select x.decided_at from portal.decisions x where x.version_id=v.id) decided_at,
            ir.outcome ir_outcome, ir.requested_at ir_at, iu.display_name ir_reviewer, ir.reviewer_user_id ir_reviewer_id, ir.due_at ir_due, ir.note ir_note
       from portal.deliverables d join portal.accounts a on a.id=d.account_id join portal.projects p on p.id=d.project_id left join portal.tasks k on k.id=d.task_id left join portal.users u on u.id=d.owner_user_id
       left join lateral (select * from portal.versions x where x.deliverable_id=d.id order by x.seq desc limit 1) v on true
       left join portal.users ru on ru.id=v.reviewer_user_id
       left join lateral (select * from portal.internal_reviews x where x.version_id=v.id and x.outcome is distinct from 'withdrawn' order by x.requested_at desc limit 1) ir on true
       left join portal.users iu on iu.id=ir.reviewer_user_id
      where d.account_id = any($1::uuid[]) and d.archived_at is null order by d.board_order`, [ids]);
  const at = now().getTime();
  const policy = new Map(a.accounts.map((x) => [x.accountId, x.policy]));
  const items = rows.map((r) => {
    const review = r.ir_at ? { outcome: r.ir_outcome, at: r.ir_at, reviewer: r.ir_reviewer, reviewerId: r.ir_reviewer_id, due: r.ir_due, note: r.ir_note ?? "" } : null;
    const lane = laneOf({ stage: r.stage, version: r.version_status ? { status: r.version_status } : null, review, needsReview: policy.get(r.account_id)!.internalReview });
    // The next date that matters in this lane.
    const due = lane === "client" ? r.review_due_at : r.revision_due_at ?? (lane === "internal" ? review?.due : null) ?? r.internal_due ?? (lane === "approved" ? null : r.task_due);
    return { id: r.id, accountId: r.account_id, client: r.client, title: r.title, category: r.category, project: r.project, projectId: r.project_id, published: r.published, ownerId: r.owner_user_id, owner: r.owner, estimatedMinutes: r.estimated_minutes, order: r.board_order, revision: r.revision, task: r.task,
      lane, version: r.version_id ? { id: r.version_id, seq: r.seq!, status: r.version_status!, submittedBy: r.submitted_by!, reviewer: r.reviewer } : null, review, cover: r.cover, due, overdue: !!due && due.getTime() < at, revising: r.version_status === "changes_requested", decidedAt: r.decided_at };
  });
  const projects = await q<{ id: string; account_id: string; name: string; published: boolean }>(`select id, account_id, name, published from portal.projects where account_id = any($1::uuid[]) order by period desc nulls last, name`, [ids]);
  const tasks = await q<{ id: string; project_id: string; title: string }>(`select id, project_id, title from portal.tasks where account_id = any($1::uuid[]) and stage not in ('complete','cancelled') order by sort_order nulls last`, [ids]);
  return { asOf: now().toISOString(), clients: clientList(a), people: await peopleByClient(ids), projects, tasks,
    items: items.filter((i) => i.lane !== "approved"),
    approved: items.filter((i) => i.lane === "approved" && i.decidedAt && at - i.decidedAt.getTime() < APPROVED_DAYS * 86400_000).sort((x, y) => y.decidedAt!.getTime() - x.decidedAt!.getTime()) };
}

export async function creative(ctx: AccessCtx, id: string) {
  requireAgency(ctx);
  const d = await getDeliverable(ctx, id);
  const extra = (await one<{ owner_user_id: string | null; internal_due: Date | null; estimated_minutes: number | null; revision_due_at: Date | null; stage: string; task_id: string | null; published: boolean; released: boolean }>(
    `select d.owner_user_id, d.internal_due, d.estimated_minutes, d.revision_due_at, d.stage, d.task_id, p.published, exists (select 1 from portal.versions v where v.deliverable_id=d.id and v.published_at is not null) released
       from portal.deliverables d join portal.projects p on p.id=d.project_id where d.id=$1`, [d.id]))!;
  const reviews = await q<{ id: string; version_id: string; seq: number; outcome: string | null; note: string; requested_at: Date; due_at: Date | null; decided_at: Date | null; asked_by: string; reviewer: string | null; reviewer_user_id: string | null; decided_by: string | null }>(
    `select ir.id, ir.version_id, v.seq, ir.outcome, ir.note, ir.requested_at, ir.due_at, ir.decided_at, r.display_name asked_by, w.display_name reviewer, ir.reviewer_user_id, x.display_name decided_by
       from portal.internal_reviews ir join portal.versions v on v.id=ir.version_id join portal.users r on r.id=ir.requested_by left join portal.users w on w.id=ir.reviewer_user_id left join portal.users x on x.id=ir.decided_by
      where v.deliverable_id=$1 order by ir.requested_at desc`, [d.id]);
  const latest = d.versions.at(-1);
  const review = latest ? await internalReviewOf(latest.id) : null;
  const mine = latest ? await one<{ submitted_by: string }>(`select submitted_by from portal.versions where id=$1`, [latest.id]) : null;
  const approvers = await q<{ id: string; name: string }>(
    `select u.id, u.display_name "name" from portal.memberships m join portal.users u on u.id=m.user_id where m.account_id=$1 and m.active and m.revoked_at is null and u.active and (m.role='client_approver' or 'approve_creative'=any(m.capabilities)) order by u.display_name`, [ctx.accountId]);
  return { ...d, ...extra, client: ctx.accountName, clientId: ctx.accountId, timezone: ctx.timezone, isPM: ctx.isPM, me: ctx.user.id, policy: ctx.policy, canReview: ctx.canReviewInternally,
    preparedByMe: mine?.submitted_by === ctx.user.id, preparedById: mine?.submitted_by ?? null, reviews, approvers, asOf: now().toISOString(),
    lane: laneOf({ stage: extra.stage, version: latest ? { status: latest.status } : null, review, needsReview: ctx.policy.internalReview }) };
}

/**
 * Move a card. Only steps that need no further decision happen by moving: start work, ask for the brand
 * review, take it back. Approval, quality check and release each need their own form.
 */
export async function moveCreative(ctx: AccessCtx, id: string, input: { requestId: string; to: string; after?: string | null; before?: string | null }) {
  requireAgency(ctx);
  const d = await creative(ctx, id);
  const latest = d.versions.at(-1);
  if (input.to !== d.lane) {
    if (input.to === "internal") {
      if (!latest || latest.status !== "draft") throw conflict(latest?.status === "changes_requested" ? "Add the revised version first." : "Add the files first, then send them for review.");
      await requestInternalReview(ctx, latest.id, { requestId: `${input.requestId}-r` });
    } else if (input.to === "making" && d.lane === "internal") await decideInternalReview(ctx, latest!.id, { requestId: `${input.requestId}-r`, outcome: "withdrawn", note: "" });
    else if (!(["queued", "making"].includes(input.to) && ["queued", "making"].includes(d.lane) && !latest)) throw conflict({ queued: "Work has already started on this.", making: "Open the card to send this back.", quality: "A brand manager checks it first. Open the card to review it.", client: "Open the card to run the quality check and release it.", approved: "Only the client approves a creative." }[input.to] ?? "Open the card to do this step.");
  }
  return runCommand(ctx, "creative.move", input.requestId, { id, ...input }, async (c) => {
    const near = await c.query<{ id: string; board_order: number }>(`select id, board_order from portal.deliverables where id = any($1::uuid[]) and tenant_id=$2`, [[input.after, input.before].filter(Boolean), ctx.tenantId]);
    const pos = (x?: string | null) => near.rows.find((r) => r.id === x)?.board_order;
    const lo = pos(input.after), hi = pos(input.before);
    const order = lo !== undefined && hi !== undefined ? (lo + hi) / 2 : lo !== undefined ? lo + 1 : hi !== undefined ? hi - 1 : null;
    await c.query(`update portal.deliverables set stage=case when $2 in ('queued','making') then $2 else stage end, board_order=coalesce($3::double precision, board_order) where id=$1`, [d.id, input.to, order]);
    if (input.to === "making") await c.query(`update portal.tasks set stage='in_progress', started_at=coalesce(started_at, $2), revision=revision+1 where id=$1 and stage='planned'`, [d.task_id, now()]);
    return { id: d.id, lane: input.to };
  });
}

export async function updateCreative(ctx: AccessCtx, id: string, input: { requestId: string; title?: string; category?: string; ownerUserId?: string | null; internalDue?: string | null; estimatedMinutes?: number | null; taskId?: string | null }) {
  requireAgency(ctx);
  // Anyone can pick up unowned work; everything else about a card is the PM's.
  const claiming = Object.keys(input).every((k) => ["requestId", "ownerUserId"].includes(k)) && input.ownerUserId === ctx.user.id;
  if (!claiming) requirePM(ctx);
  const d = await creative(ctx, id);
  if (claiming && !ctx.isPM && d.owner_user_id) throw forbidden("Someone else already owns this.");
  if (input.title !== undefined && !input.title.trim()) throw invalid({ title: "Name the creative." });
  return runCommand(ctx, "creative.update", input.requestId, { id, ...input }, async (c) => {
    if (input.ownerUserId && !(await c.query(`select 1 from portal.memberships where account_id=$1 and user_id=$2 and active and revoked_at is null and role like 'agency_%'`, [ctx.accountId, input.ownerUserId])).rowCount) throw invalid({ ownerUserId: "Choose someone who works on this client." });
    if (input.taskId && !(await c.query(`select 1 from portal.tasks where id=$1 and project_id=$2`, [input.taskId, d.project_id])).rowCount) throw invalid({ taskId: "Choose a task in this project." });
    await c.query(
      `update portal.deliverables set title=coalesce($2,title), category=coalesce($3,category), owner_user_id=case when $4 then $5::uuid else owner_user_id end, internal_due=case when $6 then $7::timestamptz else internal_due end,
              estimated_minutes=case when $8 then $9::int else estimated_minutes end, task_id=case when $10 then $11::uuid else task_id end where id=$1`,
      [d.id, input.title?.trim() ?? null, input.category ?? null, input.ownerUserId !== undefined, input.ownerUserId ?? null, input.internalDue !== undefined, input.internalDue ?? null, input.estimatedMinutes !== undefined, input.estimatedMinutes ?? null, input.taskId !== undefined, input.taskId ?? null]);
    if (input.ownerUserId && input.ownerUserId !== d.owner_user_id) await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [input.ownerUserId], excludeUserId: ctx.user.id, kind: "work.assigned", title: `New work for you: ${input.title?.trim() ?? d.title}`, body: `${ctx.user.displayName} assigned you a creative for ${ctx.accountName}.`, link: `/agency/production?client=${ctx.accountId}&creative=${d.id}`, eventKey: `creative:${d.id}:owner:${input.ownerUserId}:${input.requestId}` });
    return { id: d.id };
  });
}

/** Take a card off the board. Work the client has already received can't be removed. */
export async function archiveCreative(ctx: AccessCtx, id: string, input: { requestId: string }) {
  requirePM(ctx);
  const d = await creative(ctx, id);
  if (d.released) throw conflict("The client has received this creative, so it stays on record.");
  return runCommand(ctx, "creative.archive", input.requestId, { id }, async (c) => {
    await c.query(`update portal.deliverables set archived_at=$2, revision_due_at=null where id=$1`, [d.id, now()]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: d.project_id, actorId: ctx.user.id, kind: "creative.removed", subjectKind: "deliverable", subjectId: d.id, summary: `Removed from production: ${d.title}`, clientVisible: false });
    return { id: d.id };
  });
}

/** Remind the client's approver about an open review, at most once an hour. */
export async function remindReviewer(ctx: AccessCtx, id: string, input: { requestId: string }) {
  requireAgency(ctx);
  const d = await creative(ctx, id);
  const v = d.versions.at(-1);
  if (!v || v.status !== "in_review" || !v.reviewer_user_id) throw conflict("The client has no open review for this creative.");
  return runCommand(ctx, "review.remind", input.requestId, { id }, async (c) => {
    await c.query(`select id from portal.versions where id=$1 for update`, [v.id]);
    const at = now();
    const last = await one<{ at: Date | null }>(`select max(created_at) at from portal.activity where subject_kind='version' and subject_id=$1 and kind='review.reminded'`, [v.id], c);
    if (last?.at && at.getTime() - last.at.getTime() < 3600_000 && at >= last.at) throw conflict("A reminder went out less than an hour ago.");
    await c.query(`insert into portal.activity(tenant_id, account_id, project_id, actor_id, kind, subject_kind, subject_id, summary, client_visible, created_at) values ($1,$2,$3,$4,'review.reminded','version',$5,$6,true,$7)`, [ctx.tenantId, ctx.accountId, d.project_id, ctx.user.id, v.id, `Reminder sent for V${v.seq}: ${d.title}`, at]);
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [v.reviewer_user_id!], kind: "review.reminder", title: `Reminder: review V${v.seq} of ${d.title}`, body: `${ctx.user.displayName} is waiting for your decision.`, link: `/w/${ctx.accountId}/approvals/${d.id}?version=${v.id}`, eventKey: `review:${v.id}:remind:${at.toISOString()}` });
    return { id: d.id, remindedAt: at.toISOString() };
  });
}
