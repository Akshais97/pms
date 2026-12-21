import "server-only";
import { one, q } from "../db";
import { now } from "../clock";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { VISIBLE_PROJECT_SQL, accountMembers, isUuid, requireAgency, requireClient, requirePM, requireProject, type AccessCtx } from "../access";
import { lockRevision, runCommand } from "../commands";
import { accountPMs, logActivity, queueNotice } from "../notify";
import { localDate } from "../calendar";
import { assertFilesUsable, linkFilesShared } from "./files";

const base = (ctx: AccessCtx) => `/w/${ctx.accountId}`;
const fmt = (d: Date, tz: string) => d.toLocaleString("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const date = (v: string, field: string) => {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw invalid({ [field]: "Choose a valid date and time." });
  return d;
};
async function members(ctx: AccessCtx) {
  return accountMembers(ctx);
}

/* ================================================================ meetings & decisions */

export async function listMeetings(ctx: AccessCtx) {
  const rows = await q<{ id: string; project_id: string | null; project: string | null; title: string; starts_at: Date; duration_minutes: number; location: string; agenda: string; notes: string; status: string; attendee_ids: string[]; created_by: string; creator: string; revision: number }>(
    `select m.id, m.project_id, p.name project, m.title, m.starts_at, m.duration_minutes, m.location, m.agenda, m.notes, m.status, m.attendee_ids, m.created_by, u.display_name creator, m.revision
       from portal.meetings m left join portal.projects p on p.id = m.project_id join portal.users u on u.id = m.created_by
      where m.tenant_id=$1 and m.account_id=$2 and (m.project_id is null or $3::boolean or p.published)
      order by m.starts_at desc limit 200`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency],
  );
  const ids = rows.map((r) => r.id);
  const items = ids.length
    ? await q<{ id: string; meeting_id: string; kind: string; body: string; owner_user_id: string | null; owner: string | null; due_at: Date | null; done_at: Date | null }>(
        `select i.id, i.meeting_id, i.kind, i.body, i.owner_user_id, u.display_name owner, i.due_at, i.done_at from portal.meeting_items i left join portal.users u on u.id=i.owner_user_id where i.meeting_id = any($1::uuid[]) order by i.created_at`,
        [ids],
      )
    : [];
  const people = await members(ctx);
  const name = new Map(people.map((p) => [p.id, p.display_name]));
  return {
    asOf: now().toISOString(),
    people: people.map((p) => ({ id: p.id, name: p.display_name, side: p.side })),
    meetings: rows.map((m) => ({
      ...m,
      attendees: m.attendee_ids.map((id) => ({ id, name: name.get(id) ?? "Former member" })),
      canEdit: m.created_by === ctx.user.id || ctx.isPM,
      decisions: items.filter((i) => i.meeting_id === m.id && i.kind === "decision"),
      actions: items.filter((i) => i.meeting_id === m.id && i.kind === "action"),
    })),
  };
}

export async function createMeeting(ctx: AccessCtx, input: { requestId: string; title: string; startsAt: string; durationMinutes: number; location: string; agenda: string; projectId?: string | null; attendeeIds: string[] }) {
  const title = input.title.trim();
  if (!title) throw invalid({ title: "Give the meeting a title." });
  const starts = date(input.startsAt, "startsAt");
  if (starts.getTime() < now().getTime() - 5 * 60_000) throw invalid({ startsAt: "Choose a time in the future." });
  if (input.projectId) await requireProject(ctx, input.projectId);
  const people = await members(ctx);
  const valid = new Set(people.map((p) => p.id));
  const attendees = [...new Set([ctx.user.id, ...input.attendeeIds])];
  if (!attendees.every((a) => valid.has(a))) throw invalid({ attendeeIds: "Invite people from this account only." });
  return runCommand(ctx, "meeting.create", input.requestId, input, async (c) => {
    const r = await c.query<{ id: string }>(
      `insert into portal.meetings(tenant_id, account_id, project_id, title, starts_at, duration_minutes, location, agenda, attendee_ids, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [ctx.tenantId, ctx.accountId, input.projectId ?? null, title, starts, input.durationMinutes, input.location.trim(), input.agenda.trim(), attendees, ctx.user.id],
    );
    const id = r.rows[0].id;
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: input.projectId ?? null, actorId: ctx.user.id, kind: "meeting.scheduled", subjectKind: "meeting", subjectId: id, summary: `${ctx.user.displayName} scheduled “${title}”` });
    await queueNotice(c, {
      tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: attendees, excludeUserId: ctx.user.id, kind: "meeting.scheduled",
      title: `Meeting: ${title}`,
      body: `${ctx.user.displayName} invited you to “${title}” on ${fmt(starts, ctx.timezone)} (${input.durationMinutes} min)${input.location.trim() ? ` · ${input.location.trim()}` : ""}.${input.agenda.trim() ? `\n\nAgenda:\n${input.agenda.trim()}` : ""}`,
      link: `${base(ctx)}/meetings#m-${id}`, eventKey: `meeting:${id}:invite`,
    });
    return { id };
  });
}

async function meetingFor(ctx: AccessCtx, id: string) {
  if (!isUuid(id)) throw notFound();
  const m = await one<{ id: string; title: string; created_by: string; project_id: string | null; attendee_ids: string[]; revision: number; status: string }>(
    `select m.id, m.title, m.created_by, m.project_id, m.attendee_ids, m.revision, m.status from portal.meetings m left join portal.projects p on p.id=m.project_id
      where m.id=$1 and m.tenant_id=$2 and m.account_id=$3 and (m.project_id is null or $4::boolean or p.published)`,
    [id, ctx.tenantId, ctx.accountId, ctx.isAgency],
  );
  if (!m) throw notFound();
  return m;
}

export async function updateMeeting(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; notes?: string; status?: "scheduled" | "held" | "cancelled" }) {
  const m = await meetingFor(ctx, id);
  if (m.created_by !== ctx.user.id && !ctx.isPM) throw forbidden("Only the organiser or the agency PM can change this meeting.");
  return runCommand(ctx, "meeting.update", input.requestId, { id, ...input }, async (c) => {
    const revision = await lockRevision(c, "portal.meetings", id, input.expectedRevision);
    await c.query(`update portal.meetings set notes = coalesce($2, notes), status = coalesce($3, status) where id=$1`, [id, input.notes ?? null, input.status ?? null]);
    if (input.status === "cancelled" && m.status !== "cancelled") {
      await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: m.attendee_ids, excludeUserId: ctx.user.id, kind: "meeting.cancelled", title: `Cancelled: ${m.title}`, body: `${ctx.user.displayName} cancelled “${m.title}”.`, link: `${base(ctx)}/meetings#m-${id}`, eventKey: `meeting:${id}:cancelled` });
    }
    return { id, revision };
  });
}

export async function addMeetingItem(ctx: AccessCtx, meetingId: string, input: { requestId: string; kind: "decision" | "action"; body: string; ownerUserId?: string | null; dueAt?: string | null }) {
  const m = await meetingFor(ctx, meetingId);
  const text = input.body.trim();
  if (!text) throw invalid({ body: input.kind === "decision" ? "Write down what was decided." : "Describe the follow-up." });
  if (input.ownerUserId && !(await members(ctx)).some((p) => p.id === input.ownerUserId)) throw invalid({ ownerUserId: "Choose someone on this account." });
  const due = input.dueAt ? date(input.dueAt, "dueAt") : null;
  return runCommand(ctx, "meeting.item", input.requestId, { meetingId, ...input }, async (c) => {
    const r = await c.query<{ id: string }>(
      `insert into portal.meeting_items(meeting_id, account_id, kind, body, owner_user_id, due_at, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [meetingId, ctx.accountId, input.kind, text, input.ownerUserId ?? null, due, ctx.user.id],
    );
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: m.project_id, actorId: ctx.user.id, kind: `meeting.${input.kind}`, subjectKind: "meeting", subjectId: meetingId, summary: `${input.kind === "decision" ? "Decision" : "Action"} recorded in “${m.title}”: ${text.slice(0, 140)}` });
    if (input.kind === "action" && input.ownerUserId) {
      await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [input.ownerUserId], excludeUserId: ctx.user.id, kind: "meeting.action", title: `Action for you: ${text.slice(0, 80)}`, body: `From “${m.title}”${due ? `, due ${fmt(due, ctx.timezone)}` : ""}: ${text}`, link: `${base(ctx)}/meetings#m-${meetingId}`, eventKey: `meeting-item:${r.rows[0].id}:assigned` });
    }
    return { id: r.rows[0].id };
  });
}

export async function completeMeetingItem(ctx: AccessCtx, itemId: string, input: { requestId: string; done: boolean }) {
  if (!isUuid(itemId)) throw notFound();
  const it = await one<{ id: string; meeting_id: string; owner_user_id: string | null; kind: string }>(`select id, meeting_id, owner_user_id, kind from portal.meeting_items where id=$1 and account_id=$2`, [itemId, ctx.accountId]);
  if (!it || it.kind !== "action") throw notFound();
  await meetingFor(ctx, it.meeting_id);
  if (it.owner_user_id && it.owner_user_id !== ctx.user.id && !ctx.isPM) throw forbidden("Only the person who owns this action can mark it done.");
  return runCommand(ctx, "meeting.item.done", input.requestId, { itemId, ...input }, async (c) => {
    await c.query(`update portal.meeting_items set done_at = case when $2 then now() else null end, done_by = case when $2 then $3::uuid else null end where id=$1`, [itemId, input.done, ctx.user.id]);
    return { id: itemId, done: input.done };
  });
}

/* ================================================================ reminders */

export async function listReminders(ctx: AccessCtx) {
  return {
    asOf: now().toISOString(),
    reminders: await q(
      `select id, title, remind_at, link, fired_at, done_at, created_at from portal.reminders where user_id=$1 and account_id=$2 and tenant_id=$3 order by done_at nulls first, remind_at limit 300`,
      [ctx.user.id, ctx.accountId, ctx.tenantId],
    ),
  };
}

export async function createReminder(ctx: AccessCtx, input: { requestId: string; title: string; remindAt: string; link?: string }) {
  const title = input.title.trim();
  if (!title) throw invalid({ title: "What should we remind you about?" });
  const at = date(input.remindAt, "remindAt");
  if (at.getTime() < now().getTime() - 60_000) throw invalid({ remindAt: "Choose a time in the future." });
  const link = input.link && input.link.startsWith(base(ctx)) && !input.link.includes("//") ? input.link : "";
  return runCommand(ctx, "reminder.create", input.requestId, input, async (c) => {
    const r = await c.query<{ id: string }>(`insert into portal.reminders(tenant_id, account_id, user_id, title, remind_at, link) values ($1,$2,$3,$4,$5,$6) returning id`, [ctx.tenantId, ctx.accountId, ctx.user.id, title, at, link]);
    return { id: r.rows[0].id };
  });
}

export async function updateReminder(ctx: AccessCtx, id: string, input: { requestId: string; done?: boolean; snoozeMinutes?: number }) {
  if (!isUuid(id)) throw notFound();
  const r = await one(`select id from portal.reminders where id=$1 and user_id=$2 and account_id=$3`, [id, ctx.user.id, ctx.accountId]);
  if (!r) throw notFound();
  return runCommand(ctx, "reminder.update", input.requestId, { id, ...input }, async (c) => {
    if (input.snoozeMinutes) await c.query(`update portal.reminders set remind_at = $2, fired_at = null, done_at = null where id=$1`, [id, new Date(now().getTime() + input.snoozeMinutes * 60_000)]);
    else if (input.done !== undefined) await c.query(`update portal.reminders set done_at = case when $2 then now() else null end where id=$1`, [id, input.done]);
    return { id };
  });
}

/** Job: fire due reminders as an in-app notification plus an email. */
export async function fireReminders(accountId?: string) {
  const { tx } = await import("../db");
  const due = await q<{ id: string; tenant_id: string; account_id: string; user_id: string; title: string; link: string }>(
    `select id, tenant_id, account_id, user_id, title, link from portal.reminders where fired_at is null and done_at is null and remind_at <= $1 and ($2::uuid is null or account_id=$2) limit 200`,
    [now(),accountId ?? null],
  );
  for (const r of due) {
    await tx(async (c) => {
      const upd = await c.query(`update portal.reminders set fired_at=now() where id=$1 and fired_at is null`, [r.id]);
      if (!upd.rowCount) return;
      await queueNotice(c, { tenantId: r.tenant_id, accountId: r.account_id, userIds: [r.user_id], kind: "reminder", title: `Reminder: ${r.title}`, body: r.title, link: r.link || `/w/${r.account_id}/inbox?tab=reminders`, eventKey: `reminder:${r.id}:${Date.now()}` });
    });
  }
  return { fired: due.length };
}

/* ================================================================ campaign calendar */

export async function campaignCalendar(ctx: AccessCtx, from: Date, to: Date) {
  const rows = await q<{ id: string; title: string; category: string; channel: string; campaign_name: string | null; creative_note: string | null; publish_at: Date | null; project: string; project_id: string; status: string | null; seq: number | null; released: boolean }>(
    `select d.id, d.title, d.category, d.channel, d.campaign_name, d.creative_note, d.publish_at, p.name project, p.id project_id, v.status, v.seq, d.released_version_id is not null released
       from portal.deliverables d join portal.projects p on p.id = d.project_id
       left join lateral (select status, seq from portal.versions v where v.deliverable_id = d.id and ($3::boolean or v.published_at is not null) order by seq desc limit 1) v on true
      where ${VISIBLE_PROJECT_SQL} and ($3::boolean or v.seq is not null or d.publish_at is not null)
        and (d.publish_at is null or d.publish_at between $4 and $5)
      order by d.publish_at nulls last, d.title`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, from, to],
  );
  const state = (r: (typeof rows)[number]) =>
    r.released || r.status === "approved" ? "approved" : r.status === "in_review" ? "in_review" : r.status === "changes_requested" ? "changes" : r.status ? "in_production" : "planned";
  return {
    asOf: now().toISOString(),
    canSchedule: ctx.isAgency,
    scheduled: rows.filter((r) => r.publish_at).map((r) => ({ id: r.id, title: r.title, category: r.category, campaign: r.campaign_name, note: r.creative_note, channel: r.channel, at: r.publish_at!.toISOString(), localDate: localDate(r.publish_at!, ctx.timezone), project: r.project, state: state(r), version: r.seq, link: `${base(ctx)}/approvals/${r.id}` })),
    unscheduled: rows.filter((r) => !r.publish_at).map((r) => ({ id: r.id, title: r.title, category: r.category, project: r.project, state: state(r), link: `${base(ctx)}/approvals/${r.id}` })),
  };
}

export async function schedulePublish(ctx: AccessCtx, deliverableId: string, input: { requestId: string; publishAt: string | null; channel: string }) {
  requireAgency(ctx);
  if (!isUuid(deliverableId)) throw notFound();
  const d = await one<{ id: string; title: string; project_id: string }>(`select id, title, project_id from portal.deliverables where id=$1 and account_id=$2 and tenant_id=$3`, [deliverableId, ctx.accountId, ctx.tenantId]);
  if (!d) throw notFound();
  const at = input.publishAt ? date(input.publishAt, "publishAt") : null;
  return runCommand(ctx, "deliverable.schedule", input.requestId, { deliverableId, ...input }, async (c) => {
    await c.query(`update portal.deliverables set publish_at=$2, channel=$3 where id=$1`, [deliverableId, at, input.channel.trim().slice(0, 60)]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: d.project_id, actorId: ctx.user.id, kind: "deliverable.scheduled", subjectKind: "deliverable", subjectId: deliverableId, summary: at ? `“${d.title}” scheduled to go live ${fmt(at, ctx.timezone)}${input.channel.trim() ? ` on ${input.channel.trim()}` : ""}` : `“${d.title}” unscheduled` });
    return { id: deliverableId };
  });
}

/* ================================================================ blockers & revised dates */

export async function raiseBlocker(ctx: AccessCtx, input: { requestId: string; projectId: string; taskId?: string | null; side: "client" | "agency" | "external"; cause: string; nextAction: string; dueAt: string }) {
  const p = await requireProject(ctx, input.projectId);
  if (input.taskId) {
    const t = await one(`select id from portal.tasks where id=$1 and project_id=$2 and ($3::boolean or shared)`, [input.taskId, p.id, ctx.isAgency]);
    if (!t) throw invalid({ taskId: "Choose a task in this project." });
  }
  if (!input.cause.trim()) throw invalid({ cause: "Say what is blocked and why." });
  if (!input.nextAction.trim()) throw invalid({ nextAction: "Say what would unblock it." });
  const due = date(input.dueAt, "dueAt");
  return runCommand(ctx, "blocker.raise", input.requestId, input, async (c) => {
    const r = await c.query<{ id: string }>(
      `insert into portal.blockers(tenant_id, account_id, project_id, task_id, episode_key, side, cause, next_action, due_at, opened_at, raised_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [ctx.tenantId, ctx.accountId, p.id, input.taskId ?? null, `manual:${input.requestId}:${ctx.user.id}`, input.side, input.cause.trim(), input.nextAction.trim(), due, now(), ctx.user.id],
    );
    const id = r.rows[0].id;
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: p.id, actorId: ctx.user.id, kind: "blocker.opened", subjectKind: "blocker", subjectId: id, summary: `${ctx.user.displayName} raised a blocker: ${input.cause.trim().slice(0, 140)}` });
    // Everyone on the account hears about a blocker: the PM plus all client users.
    const recipients = (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and tenant_id=$2 and active and revoked_at is null and (role='agency_pm' or role like 'client_%')`, [ctx.accountId, ctx.tenantId])).rows.map((x) => x.user_id);
    await queueNotice(c, {
      tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: recipients, excludeUserId: ctx.user.id, kind: "blocker.opened",
      title: `Blocker raised: ${p.name}`,
      body: `${ctx.user.displayName} raised a blocker on ${p.name}.\n\nWhat's blocked: ${input.cause.trim()}\nNeeded to unblock: ${input.nextAction.trim()} (${input.side === "client" ? "client" : input.side === "agency" ? "agency" : "third party"}) by ${fmt(due, ctx.timezone)}.`,
      link: `${base(ctx)}/timeline?project=${p.id}`, eventKey: `blocker:${id}:opened`,
    });
    return { id };
  });
}

export async function resolveBlocker(ctx: AccessCtx, id: string, input: { requestId: string; resolution: string }) {
  if (!isUuid(id)) throw notFound();
  const b = await one<{ id: string; project_id: string; cause: string; resolved_at: Date | null; raised_by: string | null; side: string }>(
    `select b.id, b.project_id, b.cause, b.resolved_at, b.raised_by, b.side from portal.blockers b join portal.projects p on p.id=b.project_id where b.id=$1 and p.tenant_id=$2 and p.account_id=$3 and ($4::boolean or p.published)`,
    [id, ctx.tenantId, ctx.accountId, ctx.isAgency],
  );
  if (!b) throw notFound();
  if (b.resolved_at) throw conflict("This blocker is already resolved.");
  if (!ctx.isAgency && b.side !== "client" && b.raised_by !== ctx.user.id) throw forbidden("The agency resolves blockers on its side.");
  if (!input.resolution.trim()) throw invalid({ resolution: "Say how it was resolved." });
  return runCommand(ctx, "blocker.resolve", input.requestId, { id, ...input }, async (c) => {
    await c.query(`update portal.blockers set resolved_at=now(), resolution=$2, resolved_by=$3 where id=$1 and resolved_at is null`, [id, input.resolution.trim(), ctx.user.id]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: b.project_id, actorId: ctx.user.id, kind: "blocker.resolved", subjectKind: "blocker", subjectId: id, summary: `${ctx.user.displayName} resolved: ${b.cause.slice(0, 120)}` });
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [...(await accountPMs(c, ctx.accountId, ctx.tenantId)), ...(b.raised_by ? [b.raised_by] : [])], excludeUserId: ctx.user.id, kind: "blocker.resolved", title: `Unblocked: ${b.cause.slice(0, 70)}`, body: `${ctx.user.displayName}: ${input.resolution.trim()}`, link: `${base(ctx)}/timeline?project=${b.project_id}`, eventKey: `blocker:${id}:resolved`, email: false });
    return { id };
  });
}

/** Agency proposes a revised commitment; a client approver accepts or declines it (clients approve agency commitments). */
export async function proposeDate(ctx: AccessCtx, taskId: string, input: { requestId: string; proposedDue: string; reason: string }) {
  requireAgency(ctx);
  if (!isUuid(taskId)) throw notFound();
  const t = await one<{ id: string; title: string; project_id: string; agreed_due: Date | null; original_due: Date | null; shared: boolean }>(`select id, title, project_id, agreed_due, original_due, shared from portal.tasks where id=$1 and account_id=$2 and tenant_id=$3`, [taskId, ctx.accountId, ctx.tenantId]);
  if (!t) throw notFound();
  if (!t.shared) throw invalid({ taskId: "Share the task with the client before proposing a date." });
  const due = date(input.proposedDue, "proposedDue");
  if (!input.reason.trim()) throw invalid({ reason: "Explain why the date needs to move." });
  return runCommand(ctx, "date.propose", input.requestId, { taskId, ...input }, async (c) => {
    const open = await c.query(`select 1 from portal.date_proposals where task_id=$1 and status='proposed'`, [taskId]);
    if (open.rowCount) throw conflict("A date change is already waiting for the client on this task.");
    const r = await c.query<{ id: string }>(
      `insert into portal.date_proposals(tenant_id, account_id, task_id, proposed_due, previous_due, reason, proposed_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [ctx.tenantId, ctx.accountId, taskId, due, t.agreed_due ?? t.original_due, input.reason.trim(), ctx.user.id],
    );
    const approvers = (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and tenant_id=$2 and active and revoked_at is null and (role='client_approver' or 'approve_creative' = any(capabilities))`, [ctx.accountId, ctx.tenantId])).rows.map((x) => x.user_id);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: t.project_id, actorId: ctx.user.id, kind: "date.proposed", subjectKind: "task", subjectId: taskId, summary: `New date proposed for “${t.title}”: ${fmt(due, ctx.timezone)}` });
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: approvers, kind: "date.proposed", title: `Approve a new date: ${t.title}`, body: `${ctx.user.displayName} proposes moving “${t.title}” to ${fmt(due, ctx.timezone)}${t.agreed_due ?? t.original_due ? ` (currently ${fmt((t.agreed_due ?? t.original_due)!, ctx.timezone)})` : ""}.\n\nReason: ${input.reason.trim()}`, link: `${base(ctx)}/timeline?project=${t.project_id}`, eventKey: `date-proposal:${r.rows[0].id}` });
    return { id: r.rows[0].id };
  });
}

export async function decideDate(ctx: AccessCtx, proposalId: string, input: { requestId: string; expectedRevision: number; outcome: "accepted" | "declined"; note: string }) {
  requireClient(ctx);
  if (!(ctx.role === "client_approver" || ctx.capabilities.includes("approve_creative"))) throw forbidden("You need approval rights to agree a new date.");
  if (!isUuid(proposalId)) throw notFound();
  const p = await one<{ id: string; task_id: string; proposed_due: Date; title: string; project_id: string; proposed_by: string; status: string }>(
    `select d.id, d.task_id, d.proposed_due, k.title, k.project_id, d.proposed_by, d.status from portal.date_proposals d join portal.tasks k on k.id=d.task_id join portal.projects pr on pr.id=k.project_id
      where d.id=$1 and d.account_id=$2 and d.tenant_id=$3 and pr.published and k.shared`,
    [proposalId, ctx.accountId, ctx.tenantId],
  );
  if (!p) throw notFound();
  if (p.status !== "proposed") throw conflict("This proposal was already decided.");
  if (input.outcome === "declined" && !input.note.trim()) throw invalid({ note: "Say why, so the agency can suggest another date." });
  return runCommand(ctx, "date.decide", input.requestId, { proposalId, ...input }, async (c) => {
    await lockRevision(c, "portal.date_proposals", proposalId, input.expectedRevision);
    await c.query(`update portal.date_proposals set status=$2, decided_by=$3, decided_at=now(), decision_note=$4 where id=$1`, [proposalId, input.outcome, ctx.user.id, input.note.trim()]);
    if (input.outcome === "accepted") await c.query(`update portal.tasks set agreed_due=$2 where id=$1`, [p.task_id, p.proposed_due]);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: p.project_id, actorId: ctx.user.id, kind: `date.${input.outcome}`, subjectKind: "task", subjectId: p.task_id, summary: `${ctx.user.displayName} ${input.outcome} the new date for “${p.title}”: ${fmt(p.proposed_due, ctx.timezone)}` });
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [p.proposed_by, ...(await accountPMs(c, ctx.accountId, ctx.tenantId))], kind: `date.${input.outcome}`, title: `Date ${input.outcome}: ${p.title}`, body: `${ctx.user.displayName} ${input.outcome} ${fmt(p.proposed_due, ctx.timezone)}.${input.note.trim() ? ` “${input.note.trim()}”` : ""}`, link: `${base(ctx)}/timeline?project=${p.project_id}`, eventKey: `date-proposal:${proposalId}:${input.outcome}` });
    return { id: proposalId, outcome: input.outcome };
  });
}

export async function openDateProposals(ctx: AccessCtx) {
  return q<{ id: string; task_id: string; title: string; project: string; project_id: string; proposed_due: Date; previous_due: Date | null; reason: string; revision: number; proposer: string; created_at: Date }>(
    `select d.id, d.task_id, k.title, p.name project, p.id project_id, d.proposed_due, d.previous_due, d.reason, d.revision, u.display_name proposer, d.created_at
       from portal.date_proposals d join portal.tasks k on k.id=d.task_id join portal.projects p on p.id=k.project_id join portal.users u on u.id=d.proposed_by
      where d.status='proposed' and ${VISIBLE_PROJECT_SQL} and ($3::boolean or k.shared) order by d.created_at`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency],
  );
}

/* ================================================================ published reports */

export async function listPublishedReports(ctx: AccessCtx) {
  return q(
    `select r.id, r.period, r.title, r.summary, r.highlights, r.file_id, f.filename, r.data_as_of, r.published_at, u.display_name published_by, p.name project
       from portal.published_reports r join portal.users u on u.id=r.published_by left join portal.files f on f.id=r.file_id left join portal.projects p on p.id=r.project_id
      where r.tenant_id=$1 and r.account_id=$2 and (r.project_id is null or $3::boolean or p.published) order by r.period desc, r.published_at desc`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency],
  );
}

export async function publishReport(ctx: AccessCtx, input: { requestId: string; period: string; title: string; summary: string; highlights: { label: string; value: string }[]; fileId?: string | null; dataAsOf: string; projectId?: string | null }) {
  requirePM(ctx);
  if (!/^\d{4}-\d{2}$/.test(input.period)) throw invalid({ period: "Choose the month this report covers." });
  if (!input.title.trim()) throw invalid({ title: "Give the report a title." });
  if (input.projectId) await requireProject(ctx, input.projectId);
  const asOfDate = date(input.dataAsOf, "dataAsOf");
  if (asOfDate.getTime() > now().getTime() + 60_000) throw invalid({ dataAsOf: "The data can't be from the future." });
  return runCommand(ctx, "report.publish", input.requestId, input, async (c) => {
    if (input.fileId) {
      await assertFilesUsable(c, ctx, [input.fileId], "reference");
      await linkFilesShared(c, ctx, [input.fileId]);
    }
    const r = await c.query<{ id: string }>(
      `insert into portal.published_reports(tenant_id, account_id, project_id, period, title, summary, highlights, file_id, data_as_of, published_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [ctx.tenantId, ctx.accountId, input.projectId ?? null, input.period, input.title.trim(), input.summary.trim(), JSON.stringify(input.highlights.filter((h) => h.label.trim() && h.value.trim()).slice(0, 8)), input.fileId ?? null, asOfDate, ctx.user.id],
    );
    const clients = (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and tenant_id=$2 and active and revoked_at is null and role like 'client_%'`, [ctx.accountId, ctx.tenantId])).rows.map((x) => x.user_id);
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: input.projectId ?? null, actorId: ctx.user.id, kind: "report.published", subjectKind: "report", subjectId: r.rows[0].id, summary: `${input.title.trim()} published` });
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: clients, kind: "report.published", title: `Report ready: ${input.title.trim()}`, body: input.summary.trim() || "Your agency published a new report.", link: `${base(ctx)}/reports#published`, eventKey: `report:${r.rows[0].id}` });
    return { id: r.rows[0].id };
  });
}

/* ================================================================ personal order & search */

export async function getPref<T>(ctx: AccessCtx, key: string, fallback: T): Promise<T> {
  const r = await one<{ value: T }>(`select value from portal.user_prefs where user_id=$1 and account_id=$2 and key=$3`, [ctx.user.id, ctx.accountId, key]);
  return r?.value ?? fallback;
}

export async function setPref(ctx: AccessCtx, key: string, value: unknown) {
  if (!/^[a-z_.]{2,40}$/.test(key)) throw invalid({ key: "Unknown setting." });
  const json = JSON.stringify(value);
  if (json.length > 20_000) throw invalid({ value: "Too large." });
  await q(`insert into portal.user_prefs(user_id, account_id, key, value) values ($1,$2,$3,$4) on conflict (user_id, account_id, key) do update set value=excluded.value, updated_at=now()`, [ctx.user.id, ctx.accountId, key, json]);
  return { ok: true };
}

/** Workspace search over records this user can read. */
export async function search(ctx: AccessCtx, text: string) {
  const term = text.trim().slice(0, 80);
  if (term.length < 2) return { results: [] };
  const like = `%${term.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
  const P = [ctx.tenantId, ctx.accountId, ctx.isAgency, like];
  const [projects, tasks, deliverables, briefs, files, meetings] = await Promise.all([
    q<{ id: string; name: string }>(`select p.id, p.name from portal.projects p where ${VISIBLE_PROJECT_SQL} and p.name ilike $4 limit 5`, P),
    q<{ id: string; title: string; project_id: string; project: string }>(`select k.id, k.title, p.id project_id, p.name project from portal.tasks k join portal.projects p on p.id=k.project_id where ${VISIBLE_PROJECT_SQL} and ($3::boolean or k.shared) and k.title ilike $4 limit 6`, P),
    q<{ id: string; title: string; project: string }>(`select d.id, d.title, p.name project from portal.deliverables d join portal.projects p on p.id=d.project_id where ${VISIBLE_PROJECT_SQL} and d.title ilike $4 and ($3::boolean or exists (select 1 from portal.versions v where v.deliverable_id=d.id and v.published_at is not null)) limit 6`, P),
    q<{ id: string; title: string; project: string }>(`select b.id, b.title, p.name project from portal.briefs b join portal.projects p on p.id=b.project_id where ${VISIBLE_PROJECT_SQL} and b.title ilike $4 limit 5`, P),
    q<{ id: string; filename: string }>(`select f.id, f.filename from portal.files f where f.tenant_id=$1 and f.account_id=$2 and f.state='clean' and ($3::boolean or f.visibility='shared' or f.owner_user_id=$5) and f.filename ilike $4 limit 5`, [...P, ctx.user.id]),
    q<{ id: string; title: string }>(`select m.id, m.title from portal.meetings m left join portal.projects p on p.id=m.project_id where m.tenant_id=$1 and m.account_id=$2 and (m.project_id is null or $3::boolean or p.published) and m.title ilike $4 limit 4`, P),
  ]);
  const b = base(ctx);
  return {
    results: [
      ...projects.map((x) => ({ kind: "Project", title: x.name, sub: "", href: `${b}/projects/${x.id}` })),
      ...deliverables.map((x) => ({ kind: "Creative", title: x.title, sub: x.project, href: `${b}/approvals/${x.id}` })),
      ...briefs.map((x) => ({ kind: "Brief", title: x.title, sub: x.project, href: `${b}/briefs/${x.id}` })),
      ...tasks.map((x) => ({ kind: "Task", title: x.title, sub: x.project, href: `${b}/projects/${x.project_id}?task=${x.id}` })),
      ...meetings.map((x) => ({ kind: "Meeting", title: x.title, sub: "", href: `${b}/meetings#m-${x.id}` })),
      ...files.map((x) => ({ kind: "File", title: x.filename, sub: "", href: `/api/portal/clients/${ctx.accountId}/files/${x.id}/download` })),
    ],
  };
}
