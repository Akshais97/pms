import "server-only";
import type { PoolClient } from "pg";
import { one, q } from "../db";
import { now } from "../clock";
import { forbidden, invalid, notFound, ApiError } from "../errors";
import { isUuid, requireClient, requirePM, requireProject, type AccessCtx } from "../access";
import { lockRevision, runCommand } from "../commands";
import { accountPMs, logActivity, queueNotice } from "../notify";
import { assessBrief, monthlyFields, oneOffFields, FIELD_LABELS } from "@/lib/shared/brief";
import { assertFilesUsable, linkFilesShared } from "./files";

type BriefRow = {
  id: string; project_id: string; project_name: string; kind: "monthly" | "one_off"; title: string; status: string; draft: Record<string, unknown>;
  draft_file_ids: string[]; due_at: Date | null; owner_user_id: string | null; first_receipt_at: Date | null; complete_receipt_at: Date | null;
  accepted_at: Date | null; clarification: unknown; revision: number; created_at: Date;
};

const BRIEF_COLS = `b.id, b.project_id, p.name project_name, b.kind, b.title, b.status, b.draft, b.draft_file_ids, b.due_at, b.owner_user_id,
  b.first_receipt_at, b.complete_receipt_at, b.accepted_at, b.clarification, b.revision, b.created_at`;

export async function listBriefs(ctx: AccessCtx) {
  return q<BriefRow>(
    `select ${BRIEF_COLS} from portal.briefs b join portal.projects p on p.id = b.project_id
      where b.tenant_id = $1 and b.account_id = $2 and ($3::boolean or p.published)
      order by coalesce(b.due_at, b.created_at) desc`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency],
  );
}

async function loadBrief(ctx: AccessCtx, id: string, db?: PoolClient) {
  if (!isUuid(id)) throw notFound();
  const b = await one<BriefRow>(
    `select ${BRIEF_COLS} from portal.briefs b join portal.projects p on p.id = b.project_id
      where b.id = $1 and b.tenant_id = $2 and b.account_id = $3 and ($4::boolean or p.published)`,
    [id, ctx.tenantId, ctx.accountId, ctx.isAgency],
    db,
  );
  if (!b) throw notFound();
  // Drafts are private to the client side until shared; agency sees the request header only.
  return b;
}

export async function getBrief(ctx: AccessCtx, id: string) {
  const b = await loadBrief(ctx, id);
  const submissions = await q(
    `select s.id, s.seq, s.mode, s.fields, s.missing, s.file_ids, s.submitted_at, u.display_name submitted_by
       from portal.brief_submissions s join portal.users u on u.id = s.submitted_by where s.brief_id = $1 order by s.seq`,
    [b.id],
  );
  const reviews = await q(
    `select r.id, r.submission_id, r.outcome, r.accepted_fields, r.requested_fields, r.reason, r.input_due_at, r.decided_at, u.display_name reviewer
       from portal.brief_reviews r join portal.users u on u.id = r.reviewer_id where r.brief_id = $1 order by r.decided_at`,
    [b.id],
  );
  const fileIds = [...new Set([...(ctx.isAgency ? [] : b.draft_file_ids), ...submissions.flatMap((s) => s.file_ids as string[])])];
  const files = fileIds.length
    ? await q(`select id, filename, verified_mime mime, bytes from portal.files where id = any($1::uuid[]) and account_id = $2 and state = 'clean'`, [fileIds, ctx.accountId])
    : [];
  const blockers = await q(
    `select id, side, cause, next_action, due_at, opened_at, resolved_at, resolution from portal.blockers where brief_id = $1 order by opened_at`,
    [b.id],
  );
  return {
    ...b,
    draft: ctx.isAgency ? null : b.draft, // unshared draft stays with the client
    draft_file_ids: ctx.isAgency ? [] : b.draft_file_ids,
    submissions,
    reviews,
    files,
    blockers,
  };
}

function parseFields(kind: string, fields: unknown) {
  const r = (kind === "monthly" ? monthlyFields : oneOffFields).safeParse(fields ?? {});
  if (!r.success) {
    const fe: Record<string, string> = {};
    for (const i of r.error.issues) fe[String(i.path[0] ?? "fields")] ??= i.code === "unrecognized_keys" ? "Unexpected field." : "Check this value.";
    throw invalid(fe);
  }
  return r.data;
}

/** Agency PM requests a monthly brief, or a client starts a one-off request. */
export async function createBrief(ctx: AccessCtx, input: { requestId: string; projectId: string; kind: "monthly" | "one_off"; title: string; dueAt?: string; ownerUserId?: string }) {
  const project = await requireProject(ctx, input.projectId);
  if (input.kind === "monthly") requirePM(ctx);
  else requireClient(ctx);
  if (input.ownerUserId && !isUuid(input.ownerUserId)) throw invalid({ ownerUserId: "Choose a client contact." });
  return runCommand(ctx, "brief.create", input.requestId, input, async (c) => {
    if (input.ownerUserId) {
      const ok = await c.query(`select 1 from portal.memberships where account_id=$1 and user_id=$2 and active and role like 'client_%'`, [ctx.accountId, input.ownerUserId]);
      if (!ok.rowCount) throw invalid({ ownerUserId: "Choose a client contact on this account." });
    }
    const r = await c.query<{ id: string; revision: number }>(
      `insert into portal.briefs(tenant_id, account_id, project_id, kind, title, due_at, owner_user_id, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning id, revision`,
      [ctx.tenantId, ctx.accountId, project.id, input.kind, input.title, input.dueAt ?? null, input.ownerUserId ?? (ctx.isAgency ? null : ctx.user.id), ctx.user.id],
    );
    const id = r.rows[0].id;
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: project.id, actorId: ctx.user.id, kind: "brief.created", subjectKind: "brief", subjectId: id, summary: `${input.kind === "monthly" ? "Brief requested" : "Request started"}: ${input.title}` });
    if (input.ownerUserId) {
      await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [input.ownerUserId], kind: "brief.requested", title: `Brief requested: ${input.title}`, body: input.dueAt ? `Due ${new Date(input.dueAt).toUTCString()}.` : "Please add your inputs.", link: `/w/${ctx.accountId}/briefs/${id}`, eventKey: `brief:${id}:requested` });
    }
    return { id, revision: r.rows[0].revision };
  });
}

/** Save the private draft. Valid input is always preserved; completeness is reported, not enforced. */
export async function saveDraft(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; fields: unknown; fileIds: string[] }) {
  requireClient(ctx);
  const b = await loadBrief(ctx, id);
  if (b.status === "accepted") throw new ApiError(409, "brief_accepted", "This brief was accepted. Ask your agency contact to open an amendment.");
  const fields = parseFields(b.kind, input.fields);
  return runCommand(ctx, "brief.save", input.requestId, input, async (c) => {
    const revision = await lockRevision(c, "portal.briefs", b.id, input.expectedRevision, "This brief was updated elsewhere. Reload to see the latest draft. Your text is kept below.");
    await assertFilesUsable(c, ctx, input.fileIds, "brief");
    await c.query(`update portal.briefs set draft = $2, draft_file_ids = $3 where id = $1`, [b.id, JSON.stringify(fields), input.fileIds]);
    const { missing } = assessBrief(b.kind, fields);
    return { id: b.id, revision, missing, savedAt: now().toISOString() };
  });
}

/**
 * Submit. `partial` shares what is there now and stamps the first receipt once. `complete` requires every core input;
 * if any is missing the draft is saved and a 422 lists the gaps without creating a receipt.
 */
export async function submitBrief(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; mode: "partial" | "complete"; fields: unknown; fileIds: string[] }) {
  requireClient(ctx);
  const b = await loadBrief(ctx, id);
  if (b.status === "accepted") throw new ApiError(409, "brief_accepted", "This brief was already accepted.");
  const fields = parseFields(b.kind, input.fields);
  const { missing, errors } = assessBrief(b.kind, fields);
  const filledCount = Object.keys(fields).length;

  if (input.mode === "complete" && missing.length) {
    // Save the draft (separate command) so nothing typed is lost, then report gaps.
    const saved = await saveDraft(ctx, id, { requestId: `${input.requestId}-draft`, expectedRevision: input.expectedRevision, fields, fileIds: input.fileIds });
    throw new ApiError(422, "incomplete", `Saved as a draft. ${missing.length} required input${missing.length > 1 ? "s are" : " is"} still missing.`, errors, { revision: saved.revision, missing });
  }
  if (input.mode === "partial" && filledCount === 0) throw invalid({ fields: "Add at least one input before sharing." });

  return runCommand(ctx, "brief.submit", input.requestId, input, async (c) => {
    const revision = await lockRevision(c, "portal.briefs", b.id, input.expectedRevision, "This brief was updated elsewhere. Reload to see the latest version. Your text is kept below.");
    await assertFilesUsable(c, ctx, input.fileIds, "brief");
    const at = now();
    const seq = (await c.query<{ n: number }>(`select coalesce(max(seq),0)+1 n from portal.brief_submissions where brief_id=$1`, [b.id])).rows[0].n;
    const sub = await c.query<{ id: string }>(
      `insert into portal.brief_submissions(brief_id, seq, mode, fields, missing, file_ids, submitted_by, submitted_at) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [b.id, seq, missing.length ? "partial" : "complete", JSON.stringify(fields), missing, input.fileIds, ctx.user.id, at],
    );
    const complete = missing.length === 0;
    await c.query(
      `update portal.briefs set status = $2, draft = $3, draft_file_ids = $4,
              first_receipt_at = coalesce(first_receipt_at, $5),
              complete_receipt_at = case when $6 then coalesce(complete_receipt_at, $5) else complete_receipt_at end
        where id = $1`,
      [b.id, complete ? "submitted" : "shared_partial", JSON.stringify(fields), input.fileIds, at, complete],
    );
    await linkFilesShared(c, ctx, input.fileIds);
    // Close open waiting episodes for inputs now received; record a dated delay if it arrived late between sweeps.
    if (complete) await resolveBriefBlockers(c, ctx, b, at);
    const receipt = { submissionId: sub.rows[0].id, seq, receivedAt: at.toISOString(), complete, missing };
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: b.project_id, actorId: ctx.user.id, kind: complete ? "brief.submitted" : "brief.shared_partial", subjectKind: "brief", subjectId: b.id, summary: complete ? `Brief submitted: ${b.title}` : `Partial brief shared (${missing.length} missing): ${b.title}` });
    await queueNotice(c, {
      tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: await accountPMs(c, ctx.accountId, ctx.tenantId), kind: "brief.received",
      title: complete ? `Brief received: ${b.title}` : `Partial brief received: ${b.title}`,
      body: complete ? `Submitted by ${ctx.user.displayName}. Ready for review.` : `Missing: ${missing.map((m) => FIELD_LABELS[m]).join(", ")}.`,
      link: `/w/${ctx.accountId}/agency?brief=${b.id}`, eventKey: `brief:${b.id}:submission:${seq}`,
    });
    return { id: b.id, revision, status: complete ? "submitted" : "shared_partial", receipt };
  });
}

async function resolveBriefBlockers(c: PoolClient, ctx: AccessCtx, b: BriefRow, at: Date) {
  const open = await c.query(`update portal.blockers set resolved_at = $2, resolution = 'Input received' where brief_id = $1 and resolved_at is null returning id`, [b.id, at]);
  // Cancel still-queued reminders in the receipt transaction. Workers also
  // recheck a claimed reminder before sending it.
  for (const blocker of open.rows) {
    await c.query(`update portal.outbox set status='cancelled'
      where account_id=$1 and status='pending' and dedupe_key like $2`,
      [ctx.accountId, `blocker:${blocker.id}:%`]);
  }
  if (!open.rowCount && b.due_at && b.due_at.getTime() < at.getTime()) {
    // Arrived late between sweeps: a dated, already-resolved delay record, no mail.
    await c.query(
      `insert into portal.blockers(tenant_id, account_id, project_id, brief_id, episode_key, side, cause, next_action, due_at, opened_at, resolved_at, resolution)
       values ($1,$2,$3,$4,$5,'client','Brief inputs arrived after the due time','None',$6,$6,$7,'Input received') on conflict (episode_key) do nothing`,
      [ctx.tenantId, ctx.accountId, b.project_id, b.id, `brief:${b.id}:due:${b.due_at.toISOString()}`, b.due_at, at],
    );
  }
}

/** PM accepts or asks for clarification on the latest submission. Does not move client receipt times. */
export async function reviewBrief(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; outcome: "accepted" | "clarification_requested"; acceptedFields: string[]; requestedFields: string[]; reason?: string; inputDueAt?: string }) {
  requirePM(ctx);
  const b = await loadBrief(ctx, id);
  if (!["shared_partial", "submitted"].includes(b.status)) throw new ApiError(409, "nothing_to_review", "There is no new submission to review.");
  if (input.outcome === "clarification_requested" && (!input.reason || !input.requestedFields.length || !input.inputDueAt)) {
    throw invalid({ reason: input.reason ? "" : "Say what is needed.", requestedFields: input.requestedFields.length ? "" : "Name the affected inputs.", inputDueAt: input.inputDueAt ? "" : "Set a due time." });
  }
  if (input.outcome === "accepted" && b.status !== "submitted" && !input.acceptedFields.length) throw invalid({ acceptedFields: "Choose which supplied inputs to accept." });
  return runCommand(ctx, "brief.review", input.requestId, input, async (c) => {
    const revision = await lockRevision(c, "portal.briefs", b.id, input.expectedRevision);
    const sub = await c.query<{ id: string }>(`select id from portal.brief_submissions where brief_id=$1 order by seq desc limit 1`, [b.id]);
    if (!sub.rows[0]) throw new ApiError(409, "nothing_to_review", "There is no submission to review.");
    const at = now();
    await c.query(
      `insert into portal.brief_reviews(brief_id, submission_id, outcome, accepted_fields, requested_fields, reason, input_due_at, reviewer_id, decided_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [b.id, sub.rows[0].id, input.outcome, input.acceptedFields, input.requestedFields, input.reason ?? null, input.inputDueAt ?? null, ctx.user.id, at],
    );
    const fullyAccepted = input.outcome === "accepted" && b.status === "submitted";
    if (input.outcome === "accepted") {
      await c.query(`update portal.briefs set status = $2, accepted_at = case when $3 then $4::timestamptz else accepted_at end, accepted_by = case when $3 then $5::uuid else accepted_by end where id = $1`,
        [b.id, fullyAccepted ? "accepted" : b.status, fullyAccepted, at, ctx.user.id]);
    } else {
      await c.query(`update portal.briefs set status = 'clarification_requested', due_at = $2, clarification = $3 where id = $1`,
        [b.id, input.inputDueAt, JSON.stringify({ fields: input.requestedFields, reason: input.reason, requestedAt: at.toISOString() })]);
    }
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: b.project_id, actorId: ctx.user.id, kind: `brief.${input.outcome}`, subjectKind: "brief", subjectId: b.id, summary: input.outcome === "accepted" ? (fullyAccepted ? `Brief accepted: ${b.title}` : `Inputs accepted: ${input.acceptedFields.map((f) => FIELD_LABELS[f] ?? f).join(", ")}`) : `Clarification requested: ${b.title}` });
    const owners = b.owner_user_id ? [b.owner_user_id] : (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and role like 'client_%' and active`, [ctx.accountId])).rows.map((r) => r.user_id);
    await queueNotice(c, {
      tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: owners, kind: `brief.${input.outcome}`,
      title: input.outcome === "accepted" ? `Brief accepted: ${b.title}` : `Clarification needed: ${b.title}`,
      body: input.outcome === "accepted" ? `${ctx.user.displayName} accepted your inputs.` : `${input.reason} Needed: ${input.requestedFields.map((f) => FIELD_LABELS[f] ?? f).join(", ")}.`,
      link: `/w/${ctx.accountId}/briefs/${b.id}`, eventKey: `brief:${b.id}:review:${sub.rows[0].id}:${input.outcome}`,
    });
    return { id: b.id, revision, status: fullyAccepted ? "accepted" : input.outcome === "accepted" ? b.status : "clarification_requested", decidedAt: at.toISOString() };
  });
}

export function assertNotAgency(ctx: AccessCtx) {
  if (ctx.isAgency) throw forbidden();
}
