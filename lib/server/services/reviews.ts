import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { one, q } from "../db";
import { now } from "../clock";
import { ApiError, conflict, forbidden, invalid, notFound } from "../errors";
import { canDecideCreative, isUuid, requireAgency, requirePM, requireProject, type AccessCtx } from "../access";
import { runCommand } from "../commands";
import { accountPMs, logActivity, queueNotice } from "../notify";
import { assertFilesUsable, linkFilesShared } from "./files";
import { ensureThread, postMessageTx } from "./threads";
import { revisionDue, settleDelays, syncTaskFromCreatives } from "./agency/sla";
import { internalReviewOf } from "./agency/internal-review";

export const QA_CHECKS = ["spelling", "logo", "palette", "offer", "dimensions", "product"] as const;

const CLIENT_VISIBLE_VERSION = `v.published_at is not null`;

async function loadDeliverable(ctx: AccessCtx, id: string, db?: PoolClient) {
  if (!isUuid(id)) throw notFound();
  const d = await one<{ id: string; project_id: string; title: string; category: string; active_version_id: string | null; released_version_id: string | null; revision: number; project_name: string; task_id: string | null }>(
    `select d.id, d.project_id, d.title, d.category, d.active_version_id, d.released_version_id, d.revision, p.name project_name, d.task_id
       from portal.deliverables d join portal.projects p on p.id = d.project_id
      where d.id = $1 and d.tenant_id = $2 and d.account_id = $3 and ($4::boolean or p.published)`,
    [id, ctx.tenantId, ctx.accountId, ctx.isAgency],
    db,
  );
  if (!d) throw notFound();
  return d;
}

async function loadVersion(ctx: AccessCtx, versionId: string, db?: PoolClient) {
  if (!isUuid(versionId)) throw notFound();
  const v = await one<{ id: string; deliverable_id: string; seq: number; status: string; manifest_hash: string; reviewer_user_id: string | null; published_at: Date | null }>(
    `select v.id, v.deliverable_id, v.seq, v.status, v.manifest_hash, v.reviewer_user_id, v.published_at
       from portal.versions v join portal.deliverables d on d.id = v.deliverable_id join portal.projects p on p.id = d.project_id
      where v.id = $1 and d.tenant_id = $2 and d.account_id = $3 and ($4::boolean or (p.published and ${CLIENT_VISIBLE_VERSION}))`,
    [versionId, ctx.tenantId, ctx.accountId, ctx.isAgency],
    db,
  );
  if (!v) throw notFound();
  return v;
}

/** Approval Studio list: pending (newest open review per deliverable) and history. */
export async function listReviews(ctx: AccessCtx) {
  const rows = await q(
    `select d.id, d.title, d.category, d.revision, p.id project_id, p.name project_name,
            v.id version_id, v.seq, v.status, v.published_at, v.review_due_at, v.reviewer_user_id, ru.display_name reviewer_name,
            (select count(*)::int from portal.decisions x where x.deliverable_id = d.id and x.outcome = 'changes_requested') rounds,
            (select vf.file_id from portal.version_files vf where vf.version_id = v.id order by slide_no limit 1) cover_file_id
       from portal.deliverables d join portal.projects p on p.id = d.project_id
       left join lateral (
         select * from portal.versions v where v.deliverable_id = d.id and ($3::boolean or ${CLIENT_VISIBLE_VERSION}) order by v.seq desc limit 1
       ) v on true
       left join portal.users ru on ru.id = v.reviewer_user_id
      where d.tenant_id = $1 and d.account_id = $2 and ($3::boolean or p.published) and v.id is not null
      order by coalesce(v.review_due_at, v.published_at, v.created_at) asc`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency],
  );
  return {
    pending: rows.filter((r) => r.status === "in_review"),
    history: rows.filter((r) => r.status !== "in_review"),
  };
}

export async function getDeliverable(ctx: AccessCtx, id: string) {
  const d = await loadDeliverable(ctx, id);
  const versions = await q<{ id: string; seq: number; status: string; caption: string; change_note: string; created_at: Date; published_at: Date | null; review_due_at: Date | null; reviewer_user_id: string | null; submitted_by: string; reviewer_name: string | null; qa_checks: Record<string, unknown> | null; qa_signed: boolean; manifest_hash: string | null; qa_at: Date | null; qa_name: string | null; thread_id: string | null }>(
    `select v.id, v.seq, v.status, v.caption, v.change_note, v.created_at, v.published_at, v.review_due_at, v.reviewer_user_id,
            su.display_name submitted_by, ru.display_name reviewer_name,
            case when $2::boolean then v.qa_checks else null end qa_checks, v.qa_at is not null qa_signed,
            case when $2::boolean then v.manifest_hash end manifest_hash,
            case when $2::boolean then v.qa_at end qa_at, case when $2::boolean then qa.display_name end qa_name,
            (select t.id from portal.threads t where t.anchor_kind = 'version' and t.anchor_id = v.id) thread_id
       from portal.versions v join portal.users su on su.id = v.submitted_by left join portal.users ru on ru.id = v.reviewer_user_id left join portal.users qa on qa.id=v.qa_by
      where v.deliverable_id = $1 and ($2::boolean or ${CLIENT_VISIBLE_VERSION}) order by v.seq`,
    [d.id, ctx.isAgency],
  );
  const vids = versions.map((v) => v.id as string);
  const [files, decisions, pins] = vids.length
    ? await Promise.all([
        q(`select vf.version_id, vf.slide_no, f.id file_id, f.filename, f.verified_mime mime from portal.version_files vf join portal.files f on f.id = vf.file_id where vf.version_id = any($1::uuid[]) order by vf.version_id, vf.slide_no`, [vids]),
        q(`select x.id, x.version_id, x.outcome, x.note, x.pin_ids, x.decided_at, u.display_name decided_by from portal.decisions x join portal.users u on u.id = x.decided_by where x.version_id = any($1::uuid[])`, [vids]),
        q(`select pn.id, pn.version_id, pn.slide_no, pn.x, pn.y, pn.category, pn.number, pn.thread_id, pn.created_at, u.display_name author,
                  (select m.body from portal.messages m where m.thread_id = pn.thread_id and m.removed_at is null order by seq limit 1) body,
                  (select count(*)::int from portal.messages m where m.thread_id = pn.thread_id and m.removed_at is null) message_count,
                  exists(select 1 from portal.messages m where m.thread_id=pn.thread_id and m.removed_at is null and $2::uuid=any(m.mentions)) mentioned,
                  (select count(*)::int from portal.activity a where a.subject_kind='pin' and a.subject_id=pn.id
                    and a.account_id=$3 and a.kind in ('pin.resolved','pin.reopened')) status_revision, pn.internal
             from portal.pins pn join portal.users u on u.id = pn.created_by where pn.version_id = any($1::uuid[]) and ($4::boolean or not pn.internal) order by pn.number`, [vids,ctx.user.id,ctx.accountId,ctx.isAgency]),
      ])
    : [[], [], []];
  const rounds = decisions.filter((x) => x.outcome === "changes_requested").length;
  return {
    ...d,
    rounds,
    canDecide: canDecideCreative(ctx),
    versions: versions.map((v) => ({
      ...v,
      slides: files.filter((f) => f.version_id === v.id),
      decision: decisions.find((x) => x.version_id === v.id) ?? null,
      pins: pins.filter((p) => p.version_id === v.id),
      assignedToMe: v.reviewer_user_id === ctx.user.id || (ctx.anyApproverDecides && canDecideCreative(ctx)),
    })),
  };
}

export async function createDeliverable(ctx: AccessCtx, input: { requestId: string; projectId: string; title: string; category: string; taskId?: string; ownerUserId?: string | null; internalDue?: string | null; estimatedMinutes?: number | null }) {
  requireAgency(ctx);
  const p = await requireProject(ctx, input.projectId);
  return runCommand(ctx, "deliverable.create", input.requestId, input, async (c) => {
    if (input.taskId) {
      const t = await c.query(`select 1 from portal.tasks where id=$1 and project_id=$2`, [input.taskId, p.id]);
      if (!t.rowCount) throw invalid({ taskId: "Choose a task in this project." });
    }
    if (input.ownerUserId) {
      const m = await c.query(`select 1 from portal.memberships where account_id=$1 and user_id=$2 and active and revoked_at is null and role like 'agency_%'`, [ctx.accountId, input.ownerUserId]);
      if (!m.rowCount) throw invalid({ ownerUserId: "Choose someone from the agency who works on this client." });
    }
    const r = await c.query<{ id: string }>(
      `insert into portal.deliverables(tenant_id, account_id, project_id, task_id, title, category, created_by, owner_user_id, internal_due, estimated_minutes) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [ctx.tenantId, ctx.accountId, p.id, input.taskId ?? null, input.title, input.category, ctx.user.id, input.ownerUserId ?? null, input.internalDue ?? null, input.estimatedMinutes ?? null],
    );
    if (input.ownerUserId) await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [input.ownerUserId], excludeUserId: ctx.user.id, kind: "work.assigned", title: `New work for you: ${input.title}`, body: `${ctx.user.displayName} assigned you a creative for ${ctx.accountName}.`, link: `/agency/production?client=${ctx.accountId}&creative=${r.rows[0].id}`, eventKey: `creative:${r.rows[0].id}:owner:${input.ownerUserId}:1` });
    return { id: r.rows[0].id };
  });
}

/** Agency prepares an immutable version manifest (ordered files). */
export async function createVersion(ctx: AccessCtx, deliverableId: string, input: { requestId: string; fileIds: string[]; caption: string; changeNote: string }) {
  requireAgency(ctx);
  const d = await loadDeliverable(ctx, deliverableId);
  if (!input.fileIds.length) throw invalid({ fileIds: "Add at least one file." });
  return runCommand(ctx, "version.create", input.requestId, { deliverableId, ...input }, async (c) => {
    await c.query(`select id from portal.deliverables where id=$1 for update`, [d.id]);
    await assertFilesUsable(c, ctx, input.fileIds, "version");
    const hashes = await c.query<{ id: string; sha256: string }>(`select id, sha256 from portal.files where id = any($1::uuid[])`, [input.fileIds]);
    const byId = new Map(hashes.rows.map((h) => [h.id, h.sha256]));
    const manifest = createHash("sha256").update(input.fileIds.map((f) => byId.get(f)).join("|")).digest("hex");
    const seq = (await c.query<{ n: number }>(`select coalesce(max(seq),0)+1 n from portal.versions where deliverable_id=$1`, [d.id])).rows[0].n;
    const v = await c.query<{ id: string }>(
      `insert into portal.versions(deliverable_id, seq, caption, change_note, manifest_hash, submitted_by) values ($1,$2,$3,$4,$5,$6) returning id`,
      [d.id, seq, input.caption, input.changeNote, manifest, ctx.user.id],
    );
    await c.query(`update portal.deliverables set stage='making' where id=$1`, [d.id]);
    // An older draft that was waiting for internal review is replaced by this one.
    await c.query(`update portal.internal_reviews ir set outcome='withdrawn', decided_at=$2, note='Replaced by a newer version' from portal.versions x where x.id=ir.version_id and x.deliverable_id=$1 and ir.outcome is null`, [d.id, now()]);
    for (const [i, f] of input.fileIds.entries()) await c.query(`insert into portal.version_files(version_id, slide_no, file_id) values ($1,$2,$3)`, [v.rows[0].id, i + 1, f]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: d.project_id, actorId: ctx.user.id, kind: "version.prepared", subjectKind: "version", subjectId: v.rows[0].id, summary: `V${seq} prepared: ${d.title}`, clientVisible: false });
    return { id: v.rows[0].id, seq };
  });
}

/** PM/BM sign-off. A failed check needs a reasoned exception. The manifest hash is recorded with the sign-off. */
export async function signOffQa(ctx: AccessCtx, versionId: string, input: { requestId: string; checks: Record<string, "pass" | "fail" | "needs_review">; exceptionReason?: string; evidence?: Record<string, string[]> }) {
  requirePM(ctx);
  const v = await loadVersion(ctx, versionId);
  const missing = QA_CHECKS.filter((k) => !input.checks[k]);
  if (missing.length) throw invalid(Object.fromEntries(missing.map((m) => [`checks.${m}`, "Record a result."])));
  const failed = QA_CHECKS.filter((k) => input.checks[k] !== "pass");
  if (failed.length && !input.exceptionReason?.trim()) throw invalid({ exceptionReason: "Fix the failed checks, or record why this can go out anyway." });
  return runCommand(ctx, "version.qa", input.requestId, { versionId, ...input }, async (c) => {
    const cur = await c.query<{ status: string }>(`select status from portal.versions where id=$1 for update`, [v.id]);
    if (cur.rows[0].status !== "draft") throw conflict("This version has already been signed off.");
    if (ctx.policy.internalReview && (await internalReviewOf(v.id, c))?.outcome !== "approved") throw conflict("A brand manager needs to pass this version before the quality check.");
    await c.query(`update portal.versions set status='qa_passed', qa_by=$2, qa_at=$3, qa_checks=$4 where id=$1`, [v.id, ctx.user.id, now(), JSON.stringify({ ...input.checks, exceptionReason: input.exceptionReason ?? null, evidence: input.evidence ?? null, manifestHash: v.manifest_hash })]);
    return { id: v.id, status: "qa_passed" };
  });
}

/** Release to one assigned approver. Supersedes the previous open review and cancels its pending reminders. */
export async function publishVersion(ctx: AccessCtx, versionId: string, input: { requestId: string; reviewerUserId: string; reviewDueAt: string }) {
  requirePM(ctx);
  const v = await loadVersion(ctx, versionId);
  if (!isUuid(input.reviewerUserId)) throw invalid({ reviewerUserId: "Choose an approver." });
  const due = new Date(input.reviewDueAt);
  if (Number.isNaN(due.getTime()) || due.getTime() <= now().getTime()) throw invalid({ reviewDueAt: "Choose a future due time." });
  return runCommand(ctx, "version.publish", input.requestId, { versionId, ...input }, async (c) => {
    const d = await c.query<{ id: string; project_id: string; title: string; active_version_id: string | null; task_id: string | null }>(`select id, project_id, title, active_version_id, task_id from portal.deliverables where id=$1 for update`, [v.deliverable_id]);
    const shared = await c.query<{ published: boolean; name: string }>(`select published, name from portal.projects where id=$1`, [d.rows[0].project_id]);
    if (!shared.rows[0].published) throw conflict(`The client can't see “${shared.rows[0].name}” yet. Share the project first, then release this version.`);
    const newest = await one<{ id: string }>("select id from portal.versions where deliverable_id=$1 order by seq desc limit 1", [v.deliverable_id], c);
    if (newest?.id !== v.id) throw conflict("A newer version was prepared. Open it in Production before releasing.");
    const cur = await c.query<{ status: string; manifest_hash: string; qa_checks: { manifestHash?: string } | null }>(`select status, manifest_hash, qa_checks from portal.versions where id=$1 for update`, [v.id]);
    if (cur.rows[0].status !== "qa_passed") throw conflict(cur.rows[0].status === "draft" ? "Sign off QA before publishing." : "This version was already published.");
    if (cur.rows[0].qa_checks?.manifestHash !== cur.rows[0].manifest_hash) throw conflict("The files changed after QA. Sign off again.");
    const reviewer = await c.query(
      `select 1 from portal.memberships where account_id=$1 and user_id=$2 and active and revoked_at is null and (role='client_approver' or 'approve_creative' = any(capabilities))`,
      [ctx.accountId, input.reviewerUserId],
    );
    if (!reviewer.rowCount) throw invalid({ reviewerUserId: "That person can't approve creative on this account." });
    const at = now();
    const prior = await c.query<{ id: string }>(`update portal.versions set status='superseded' where deliverable_id=$1 and status='in_review' and id <> $2 returning id`, [d.rows[0].id, v.id]);
    for (const p of prior.rows) await c.query(`update portal.blockers set resolved_at=$2, resolution='Superseded by a newer version' where episode_key like $1 and resolved_at is null`, [`review:${p.id}:%`, at]);
    await c.query(`update portal.outbox set status='cancelled' where status='pending' and dedupe_key like any($1::text[])`, [prior.rows.map((p) => `review:${p.id}:%`)]);
    await c.query(`update portal.versions set status='in_review', published_by=$2, published_at=$3, reviewer_user_id=$4, review_due_at=$5 where id=$1`, [v.id, ctx.user.id, at, input.reviewerUserId, due]);
    await c.query(`update portal.deliverables set active_version_id=$2, revision=revision+1, revision_due_at=null where id=$1`, [d.rows[0].id, v.id]);
    // The requested changes are back with the client, so the agency's revision clock stops here.
    await settleDelays(c, ctx.accountId, `revision:${d.rows[0].id}:`, at, `V${v.seq} released`);
    await syncTaskFromCreatives(c, d.rows[0].task_id, at);
    const fileIds = (await c.query<{ file_id: string }>(`select file_id from portal.version_files where version_id=$1`, [v.id])).rows.map((r) => r.file_id);
    await linkFilesShared(c, ctx, fileIds);
    await ensureThread(c, ctx, { projectId: d.rows[0].project_id, anchorKind: "version", anchorId: v.id, title: `${d.rows[0].title} · V${v.seq}` });
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: d.rows[0].project_id, actorId: ctx.user.id, kind: "version.published", subjectKind: "version", subjectId: v.id, summary: `V${v.seq} ready for review: ${d.rows[0].title}` });
    await queueNotice(c, {
      tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [input.reviewerUserId], kind: "review.published",
      title: `Review V${v.seq}: ${d.rows[0].title}`, body: `Please review by ${due.toUTCString()}.`,
      link: `/w/${ctx.accountId}/approvals/${d.rows[0].id}?version=${v.id}`, eventKey: `review:${v.id}:published`,
    });
    return { id: v.id, status: "in_review", publishedAt: at.toISOString() };
  });
}

/** Pin a comment to an image slide. Coordinates are normalised to the displayed image (0..1). */
export async function addPin(ctx: AccessCtx, versionId: string, input: { requestId: string; slideNo: number; x: number; y: number; category: string; body: string; mentions: string[]; attachments?: string[] }) {
  const v = await loadVersion(ctx, versionId);
  if (![input.x, input.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) throw invalid({ position: "Place the pin on the image." });
  return runCommand(ctx, "pin.create", input.requestId, { versionId, ...input }, async (c) => {
    // Serialise numbering with concurrent reviewers and recheck status after a decision.
    await c.query("select id from portal.versions where id=$1 for update", [versionId]);
    const current = await loadVersion(ctx, versionId, c);
    if (current.status !== "in_review" && !ctx.isAgency) throw conflict("This version is no longer open for comments.");
    const slide = await c.query<{ file_id: string; mime: string }>(
      `select vf.file_id, f.verified_mime mime from portal.version_files vf join portal.files f on f.id = vf.file_id where vf.version_id=$1 and vf.slide_no=$2`,
      [v.id, input.slideNo],
    );
    if (!slide.rows[0]) throw invalid({ slideNo: "That slide isn't part of this version." });
    if (!slide.rows[0].mime.startsWith("image/")) throw invalid({ position: "Pins work on images. Leave a general comment for documents." });
    const d = await c.query<{ project_id: string; title: string }>(`select project_id, title from portal.deliverables where id=$1`, [v.deliverable_id]);
    // Notes on work the client hasn't received are the agency's own and stay hidden after release too.
    const internal = ctx.isAgency && !current.published_at;
    if (internal && input.mentions.length) {
      const outside = await c.query(`select 1 from portal.memberships where account_id=$1 and user_id = any($2::uuid[]) and role like 'client_%'`, [ctx.accountId, input.mentions.filter(isUuid)]);
      if (outside.rowCount) throw invalid({ mentions: "This version is still internal. Mention agency colleagues only." });
    }
    const number = (await c.query<{ n: number }>(`select coalesce(max(number),0)+1 n from portal.pins where version_id=$1`, [v.id])).rows[0].n;
    const thread = await ensureThread(c, ctx, { projectId: d.rows[0].project_id, anchorKind: "pin", anchorId: null, title: `${d.rows[0].title} · V${v.seq} · Pin ${number}` });
    const pin = await c.query<{ id: string }>(
      `insert into portal.pins(version_id, file_id, slide_no, x, y, category, thread_id, number, created_by, internal) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [v.id, slide.rows[0].file_id, input.slideNo, input.x, input.y, input.category, thread.id, number, ctx.user.id, internal],
    );
    await c.query(`update portal.threads set anchor_id=$2 where id=$1`, [thread.id, pin.rows[0].id]);
    const msg = await postMessageTx(c, ctx, thread.id, { body: input.body, mentions: input.mentions, parentId: null, attachments: input.attachments }, `/w/${ctx.accountId}/approvals/${v.deliverable_id}?version=${v.id}&pin=${pin.rows[0].id}`);
    return { id: pin.rows[0].id, number, threadId: thread.id, messageId: msg.id };
  });
}

// Resolution is an alternating pair of immutable activity events. New pins start
// open at revision zero. A stale reviewer cannot undo a newer decision.
export async function setPinStatus(ctx: AccessCtx, versionId: string, input: {pinId:string; expectedRevision:number; resolved:boolean; requestId:string}) {
  const version = await loadVersion(ctx, versionId);
  const d = await loadDeliverable(ctx, version.deliverable_id);
  return runCommand(ctx,"pin.status",input.requestId,{versionId,...input},async c=>{
    const pin = await c.query("select number, internal from portal.pins where id=$1 and version_id=$2 and ($3::boolean or not internal) for update",[input.pinId,versionId,ctx.isAgency]);
    if (!pin.rowCount) throw notFound();
    const state = await c.query(`select count(*)::int revision from portal.activity
      where account_id=$1 and subject_kind='pin' and subject_id=$2 and kind in ('pin.resolved','pin.reopened')`, [ctx.accountId,input.pinId]);
    const revision = state.rows[0].revision;
    if (revision !== input.expectedRevision || (revision % 2 === 1) === input.resolved) throw conflict("This comment changed. Check its current status and try again.");
    const verb = input.resolved ? "resolved" : "reopened";
    await logActivity(c,{tenantId:ctx.tenantId,accountId:ctx.accountId,projectId:d.project_id,actorId:ctx.user.id,
      subjectKind:"pin",subjectId:input.pinId,kind:"pin."+verb,clientVisible:!!version.published_at && !pin.rows[0].internal,
      summary:`Pin ${pin.rows[0].number} on V${version.seq} ${verb} · ${d.title}`});
    return {revision:revision+1,resolved:input.resolved};
  });
}

/**
 * The deliverable decision (TRD §3 example). Lock the deliverable; the version must be the active, published,
 * QA-cleared, undecided review assigned to this actor. A unique decision insert wins races.
 */
export async function decide(ctx: AccessCtx, deliverableId: string, input: { requestId: string; expectedRevision: number; versionId: string; outcome: "approved" | "changes_requested"; note: string; pinIds: string[] }) {
  if (!canDecideCreative(ctx)) throw forbidden("Only the named approver can decide this review.");
  const d = await loadDeliverable(ctx, deliverableId);
  if (input.outcome === "changes_requested" && !input.note.trim()) throw invalid({ note: "Summarise the changes you need in one note." });
  if (!input.pinIds.every(isUuid)) throw invalid({ pinIds: "Check the selected pins." });
  return runCommand(ctx, "deliverable.decide", input.requestId, { deliverableId, ...input }, async (c) => {
    const locked = await c.query<{ revision: number; active_version_id: string | null }>(`select revision, active_version_id from portal.deliverables where id=$1 for update`, [d.id]);
    const cur = locked.rows[0];
    const v = await c.query<{ id: string; seq: number; status: string; reviewer_user_id: string | null; qa_at: Date | null; published_at: Date | null }>(
      `select id, seq, status, reviewer_user_id, qa_at, published_at from portal.versions where id=$1 and deliverable_id=$2`, [input.versionId, d.id]);
    const ver = v.rows[0];
    if (!ver || !ver.published_at) throw new ApiError(404, "not_found", "We couldn't find that version.");
    if (ver.status === "superseded" || (cur.active_version_id && cur.active_version_id !== ver.id)) {
      const latest = await c.query<{ seq: number }>(`select seq from portal.versions where id=$1`, [cur.active_version_id]);
      throw conflict(`A newer version is ready. Open V${latest.rows[0]?.seq ?? ""} to review it.`, { activeVersionId: cur.active_version_id });
    }
    if (ver.status !== "in_review") throw conflict(`V${ver.seq} has already been decided.`);
    if (ver.reviewer_user_id !== ctx.user.id && !ctx.anyApproverDecides) throw forbidden("This review is assigned to someone else.");
    if (!ver.qa_at) throw conflict("This version hasn't cleared agency QA.");
    if (cur.revision !== input.expectedRevision) throw conflict("This review changed since you opened it. Reload to see the latest.", { currentRevision: cur.revision });
    if (input.pinIds.length) {
      const ok = await c.query(`select count(*)::int n from portal.pins where id = any($1::uuid[]) and version_id=$2 and not internal`, [input.pinIds, ver.id]);
      if (ok.rows[0].n !== new Set(input.pinIds).size) throw invalid({ pinIds: "Pins must belong to this version." });
    }
    const at = now();
    // Revisions are due the same working day (AGENCY_DECISIONS.md).
    const fixBy = input.outcome === "changes_requested" ? await revisionDue(ctx.accountId, at, c) : null;
    await c.query(
      `insert into portal.decisions(version_id, deliverable_id, outcome, note, pin_ids, decided_by, decided_at, revision_due_at) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [ver.id, d.id, input.outcome, input.note, input.pinIds, ctx.user.id, at, fixBy],
    );
    await c.query(`update portal.versions set status=$2 where id=$1`, [ver.id, input.outcome]);
    await c.query(`update portal.deliverables set revision=revision+1, released_version_id = case when $2 then $3::uuid else released_version_id end, revision_due_at=$4, stage='making' where id=$1`, [d.id, input.outcome === "approved", ver.id, fixBy]);
    await syncTaskFromCreatives(c, d.task_id, at);
    await c.query(`update portal.blockers set resolved_at=$2, resolution='Decision recorded' where episode_key like $1 and resolved_at is null`, [`review:${ver.id}:%`, at]);
    await c.query(`update portal.outbox set status='cancelled' where status='pending' and dedupe_key like $1 and dedupe_key not like '%:decided:%'`, [`review:${ver.id}:%`]);
    const label = input.outcome === "approved" ? `V${ver.seq} approved` : `Changes requested on V${ver.seq}`;
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: d.project_id, actorId: ctx.user.id, kind: `version.${input.outcome}`, subjectKind: "version", subjectId: ver.id, summary: `${label}: ${d.title}` });
    const agency = (await c.query<{ user_id: string }>(`select submitted_by user_id from portal.versions where id=$1 union select owner_user_id from portal.deliverables where id=$2 and owner_user_id is not null`, [ver.id, d.id])).rows.map((r) => r.user_id);
    await queueNotice(c, {
      tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [...(await accountPMs(c, ctx.accountId, ctx.tenantId)), ...agency], kind: `review.${input.outcome}`,
      title: `${label}: ${d.title}`, body: `${ctx.user.displayName}: ${input.note || "Approved."}`,
      link: `/agency/production?client=${ctx.accountId}&creative=${d.id}`, eventKey: `review:${ver.id}:decided:${input.outcome}`,
    });
    return { deliverableId: d.id, versionId: ver.id, seq: ver.seq, outcome: input.outcome, decidedAt: at.toISOString(), decidedBy: ctx.user.displayName, revision: cur.revision + 1 };
  });
}

export async function deliverableRevision(ctx: AccessCtx, id: string) {
  return (await loadDeliverable(ctx, id)).revision;
}


export async function getVersionLogoFiles(ctx: AccessCtx, versionId: string, logoId: string) {
  requireAgency(ctx);
  const version = await loadVersion(ctx, versionId);
  const files = await q<{ filename: string; verified_mime: string; storage_key: string; bytes: number }>(
    `select f.filename, f.verified_mime, f.storage_key, f.bytes::int, coalesce(vf.slide_no, 0) slide_no
       from portal.files f left join portal.version_files vf on vf.file_id=f.id and vf.version_id=$1
      where f.tenant_id=$2 and f.account_id=$3 and f.state='clean'
        and (vf.version_id=$1 or (f.id=$4 and f.purpose in ('brand','reference')))
      order by case when f.id=$4 then 0 else 1 end, vf.slide_no`,
    [version.id, ctx.tenantId, ctx.accountId, logoId],
  );
  const logo = await one("select 1 from portal.files where id=$1 and tenant_id=$2 and account_id=$3 and state='clean' and purpose in ('brand','reference')", [logoId, ctx.tenantId, ctx.accountId]);
  if (!logo || files.length < 2) throw notFound();
  return files;
}
