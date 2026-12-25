import "server-only";
import type { PoolClient } from "pg";
import { one } from "../../db";
import { now } from "../../clock";
import { conflict, forbidden, invalid, notFound } from "../../errors";
import { isUuid, requireAgency, type AccessCtx } from "../../access";
import { runCommand } from "../../commands";
import { logActivity, queueNotice } from "../../notify";

export type InternalReview = { id: string; reviewer_user_id: string | null; requested_by: string; requested_at: Date; due_at: Date | null; outcome: string | null; note: string; decided_by: string | null; decided_at: Date | null };

/** The latest review request for a version that wasn't withdrawn. */
export async function internalReviewOf(versionId: string, c?: PoolClient) {
  return one<InternalReview>(`select id, reviewer_user_id, requested_by, requested_at, due_at, outcome, note, decided_by, decided_at from portal.internal_reviews
    where version_id=$1 and outcome is distinct from 'withdrawn' order by requested_at desc limit 1`, [versionId], c);
}

async function version(ctx: AccessCtx, id: string) {
  requireAgency(ctx);
  if (!isUuid(id)) throw notFound();
  const v = await one<{ id: string; seq: number; status: string; submitted_by: string; deliverable_id: string; title: string; project_id: string; newest: string }>(
    `select v.id, v.seq, v.status, v.submitted_by, d.id deliverable_id, d.title, d.project_id,
            (select x.id from portal.versions x where x.deliverable_id=d.id order by x.seq desc limit 1) newest
       from portal.versions v join portal.deliverables d on d.id=v.deliverable_id where v.id=$1 and d.account_id=$2 and d.tenant_id=$3`,
    [id, ctx.accountId, ctx.tenantId]);
  if (!v) throw notFound();
  return v;
}
const link = (ctx: AccessCtx, d: string) => `/agency/production?client=${ctx.accountId}&creative=${d}`;

const REVIEWERS = `select m.user_id from portal.memberships m join portal.users u on u.id=m.user_id
  where m.account_id=$1 and m.active and m.revoked_at is null and u.active and m.role like 'agency_%' and (m.role='agency_pm' or 'brand_manager' = any(m.capabilities) or u.agency_admin)`;

/** Send a prepared version to a brand manager. Without a name, every brand manager on the client is asked. */
export async function requestInternalReview(ctx: AccessCtx, versionId: string, input: { requestId: string; reviewerUserId?: string | null; dueAt?: string | null }) {
  const v = await version(ctx, versionId);
  if (v.newest !== v.id) throw conflict("A newer version was prepared. Send that one for review.");
  return runCommand(ctx, "review.internal.request", input.requestId, { versionId, ...input }, async (c) => {
    const cur = await c.query<{ status: string }>(`select status from portal.versions where id=$1 for update`, [v.id]);
    if (cur.rows[0].status !== "draft") throw conflict("This version has already passed internal review.");
    const last = await internalReviewOf(v.id, c);
    if (last && last.outcome === null) throw conflict("This version is already with a brand manager.");
    if (last?.outcome === "approved") throw conflict("A brand manager already approved this version.");
    const able = (await c.query<{ user_id: string }>(REVIEWERS, [ctx.accountId])).rows.map((r) => r.user_id);
    if (input.reviewerUserId && !able.includes(input.reviewerUserId)) throw invalid({ reviewerUserId: "Choose a brand manager or project manager on this client." });
    if (input.reviewerUserId === v.submitted_by) throw invalid({ reviewerUserId: "Choose someone other than the person who prepared this version." });
    const at = now();
    const r = await c.query<{ id: string }>(`insert into portal.internal_reviews(version_id, reviewer_user_id, requested_by, requested_at, due_at) values ($1,$2,$3,$4,$5) returning id`,
      [v.id, input.reviewerUserId ?? null, ctx.user.id, at, input.dueAt ?? null]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: v.project_id, actorId: ctx.user.id, kind: "review.internal_requested", subjectKind: "version", subjectId: v.id, summary: `V${v.seq} sent for internal review: ${v.title}`, clientVisible: false });
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: input.reviewerUserId ? [input.reviewerUserId] : able, excludeUserId: ctx.user.id, kind: "review.internal", title: `Internal review: ${v.title} V${v.seq}`, body: `${ctx.user.displayName} asked for a brand review for ${ctx.accountName}.`, link: link(ctx, v.deliverable_id), eventKey: `internal-review:${r.rows[0].id}:requested` });
    return { id: r.rows[0].id, versionId: v.id };
  });
}

/** Approve or send back. Nobody approves a version they prepared, unless this client's settings allow it. */
export async function decideInternalReview(ctx: AccessCtx, versionId: string, input: { requestId: string; outcome: "approved" | "changes_requested" | "withdrawn"; note: string }) {
  const v = await version(ctx, versionId);
  if (input.outcome !== "withdrawn" && !ctx.canReviewInternally) throw forbidden("Only a brand manager, project manager or admin can do the internal review.");
  if (input.outcome === "changes_requested" && !input.note.trim()) throw invalid({ note: "Say what needs to change." });
  return runCommand(ctx, "review.internal.decide", input.requestId, { versionId, ...input }, async (c) => {
    await c.query(`select id from portal.versions where id=$1 for update`, [v.id]);
    const open = await internalReviewOf(v.id, c);
    if (!open || open.outcome !== null) throw conflict("This version isn't waiting for an internal review.");
    if (input.outcome === "withdrawn" && open.requested_by !== ctx.user.id && !ctx.isPM) throw forbidden("Only the person who asked, or the project manager, can take this back.");
    if (input.outcome === "approved" && v.submitted_by === ctx.user.id) throw forbidden("You prepared this version, so someone else needs to check it.");
    if (input.outcome !== "withdrawn" && open.reviewer_user_id && open.reviewer_user_id !== ctx.user.id && !ctx.isPM) throw forbidden("This review is assigned to someone else.");
    const at = now();
    await c.query(`update portal.internal_reviews set outcome=$2, note=$3, decided_by=$4, decided_at=$5 where id=$1`, [open.id, input.outcome, input.note.trim(), ctx.user.id, at]);
    const verb = { approved: "approved internally", changes_requested: "sent back by brand review", withdrawn: "taken back from review" }[input.outcome];
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: v.project_id, actorId: ctx.user.id, kind: `review.internal_${input.outcome}`, subjectKind: "version", subjectId: v.id, summary: `V${v.seq} ${verb}: ${v.title}`, clientVisible: false });
    const pms = (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and role='agency_pm' and active and revoked_at is null`, [ctx.accountId])).rows.map((r) => r.user_id);
    if (input.outcome !== "withdrawn") await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: input.outcome === "approved" ? [...pms, v.submitted_by] : [v.submitted_by, open.requested_by], excludeUserId: ctx.user.id, kind: "review.internal_done", title: `${input.outcome === "approved" ? "Ready for quality check" : "Changes needed"}: ${v.title} V${v.seq}`, body: input.note.trim() || `${ctx.user.displayName} approved this version.`, link: link(ctx, v.deliverable_id), eventKey: `internal-review:${open.id}:${input.outcome}`, email: false });
    return { versionId: v.id, outcome: input.outcome };
  });
}
