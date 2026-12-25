import "server-only";
import { Temporal } from "@js-temporal/polyfill";
import { q } from "../../db";
import { now } from "../../clock";
import { conflict } from "../../errors";
import { requirePM, type AccessCtx } from "../../access";
import { scopeIds, type AgencyCtx } from "../../agency";
import { runCommand } from "../../commands";
import { localDate } from "../../calendar";
import { clientList, peopleByClient } from "./common";
import { unit } from "@/lib/shared/agency";

export type TodayKind = "task" | "creative" | "brief" | "amendment" | "internal_review" | "quality" | "release" | "message" | "change_request" | "new_work" | "dispute" | "blocker" | "follow_up" | "invitation" | "chase_brief" | "chase_review" | "failed_notice";
export type TodayGroup = "tasks" | "reviews" | "feedback" | "client";
export type TodayItem = {
  key: string; id: string; kind: TodayKind; group: TodayGroup; clientId: string; client: string; title: string; detail: string; due: string | null; bucket: "overdue" | "today" | "week" | "later" | "none";
  /** On the signed-in person's own list, rather than a colleague's. */
  mine: boolean; owner: string | null; action: string; link: string; revision?: number; stage?: string; canAssign?: boolean;
};

const GROUP: Record<TodayKind, TodayGroup> = {
  task: "tasks", creative: "tasks", new_work: "tasks", follow_up: "tasks", invitation: "tasks", blocker: "tasks", failed_notice: "tasks", brief: "reviews", internal_review: "reviews", quality: "reviews", release: "reviews",
  message: "feedback", amendment: "feedback", change_request: "feedback", dispute: "feedback", chase_brief: "client", chase_review: "client",
};
type Row = { kind: TodayKind; id: string; account_id: string; title: string; detail: string; due: Date | null; owner_id: string | null; owner: string | null; link: string; revision: number | null; stage: string | null; by_id: string | null };

/**
 * One list for everything waiting on the agency across the caller's clients. Project managers and admins also
 * hold whatever nobody owns yet. Each row links to the place where it gets done.
 */
export async function today(a: AgencyCtx, clientId?: string | null) {
  const ids = scopeIds(a, clientId);
  const t = now();
  const horizon = new Date(t.getTime() + 14 * 86400_000);
  const rows = await q<Row>(
    `select 'task' kind, k.id, k.account_id, k.title, p.name detail, coalesce(k.internal_due, k.agreed_due, k.original_due) due, k.owner_user_id owner_id, u.display_name "owner", '/agency/schedule?client='||k.account_id||'&task='||k.id link, k.revision, k.stage, null::uuid by_id
       from portal.tasks k join portal.projects p on p.id=k.project_id left join portal.users u on u.id=k.owner_user_id
      where k.account_id = any($1::uuid[]) and k.side='agency' and k.stage not in ('complete','cancelled') and not exists (select 1 from portal.deliverables d where d.task_id=k.id and d.archived_at is null)
        and (k.stage='in_progress' or coalesce(k.internal_due, k.agreed_due, k.original_due) <= $3 or (k.owner_user_id=$2 and coalesce(k.internal_due, k.agreed_due, k.original_due) is null) or (k.owner_user_id is null and k.source_message_id is not null))
     union all
     select case when v.id is null or v.status in ('changes_requested','superseded') or ir.outcome='changes_requested' or (v.status='draft' and ir.id is null) then 'creative'
                 when v.status='draft' and ir.outcome is null then 'internal_review' when v.status='draft' then 'quality' when v.status='qa_passed' then 'release' else 'chase_review' end,
            d.id, d.account_id, d.title || case when v.id is null then '' else ' · V'||v.seq end,
            case when v.status='changes_requested' then 'Client asked for changes: '||coalesce(nullif((select left(x.note,120) from portal.decisions x where x.version_id=v.id),''),'see the pinned comments')
                 when ir.outcome='changes_requested' then 'Brand review: '||left(ir.note,120) else p.name end,
            case when v.status='in_review' then v.review_due_at when v.status='draft' and ir.id is not null and ir.outcome is null then coalesce(ir.due_at, d.revision_due_at, d.internal_due) else coalesce(d.revision_due_at, d.internal_due, k.internal_due, k.agreed_due, k.original_due) end,
            case when v.status='draft' and ir.id is not null and ir.outcome is null then ir.reviewer_user_id when v.status in ('qa_passed','in_review') or (v.status='draft' and ir.outcome='approved') then null else d.owner_user_id end,
            case when v.status='draft' and ir.id is not null and ir.outcome is null then iu.display_name when v.status='in_review' then ru.display_name else u.display_name end,
            '/agency/production?client='||d.account_id||'&creative='||d.id, d.revision, case when v.id is null then d.stage else v.status end, v.submitted_by
       from portal.deliverables d join portal.projects p on p.id=d.project_id left join portal.tasks k on k.id=d.task_id left join portal.users u on u.id=d.owner_user_id
       left join lateral (select * from portal.versions x where x.deliverable_id=d.id order by x.seq desc limit 1) v on true left join portal.users ru on ru.id=v.reviewer_user_id
       left join lateral (select * from portal.internal_reviews x where x.version_id=v.id and x.outcome is distinct from 'withdrawn' order by x.requested_at desc limit 1) ir on true left join portal.users iu on iu.id=ir.reviewer_user_id
      where d.account_id = any($1::uuid[]) and d.archived_at is null and coalesce(v.status,'') <> 'approved' and (coalesce(v.status,'') <> 'in_review' or v.review_due_at < $4)
     union all
     select case when b.amend_requested_at is not null then 'amendment' when b.status in ('submitted','shared_partial') then 'brief' else 'chase_brief' end, b.id, b.account_id, b.title,
            case when b.amend_requested_at is not null then left(b.amend_request,140) when b.status='shared_partial' then 'Some inputs are still missing' when b.status='submitted' then coalesce(p.name,'New request, no project yet') else 'Waiting for the client’s inputs' end,
            case when b.status='submitted' then b.review_due_at when b.status='clarification_requested' then coalesce(b.clarification_due_at,b.due_at) when b.status='draft' then b.due_at end,
            b.assignee_user_id, u.display_name, '/agency/intake?client='||b.account_id||'&brief='||b.id, b.revision, b.status, null
       from portal.briefs b left join portal.projects p on p.id=b.project_id left join portal.users u on u.id=b.assignee_user_id
      where b.account_id = any($1::uuid[]) and b.closed_at is null and (b.amend_requested_at is not null or b.status in ('submitted','shared_partial')
            or (b.status in ('draft','clarification_requested') and coalesce(p.published, b.status='clarification_requested') and (case when b.status='clarification_requested' then coalesce(b.clarification_due_at,b.due_at) else b.due_at end) < $4))
     union all
     select case when cr.status='requested' then 'change_request' else 'new_work' end, cr.id, sl.account_id, cr.units||' extra '||sl.category, case when cr.status='requested' then left(cr.reason,140) else 'The client approved the quote' end, null, null, null,
            '/agency/commercial?client='||sl.account_id||'&change='||cr.id, cr.revision, cr.status, null
       from portal.change_requests cr join portal.scope_lines sl on sl.id=cr.scope_line_id
      where sl.account_id = any($1::uuid[]) and (cr.status='requested' or (cr.status='approved' and not exists (select 1 from portal.tasks k where k.change_request_id=cr.id)))
     union all
     select case when b.disputed_at is not null and b.dispute_closed_at is null then 'dispute' else 'blocker' end, b.id, b.account_id, b.cause, case when b.disputed_at is not null and b.dispute_closed_at is null then left(b.dispute_note,140) else b.next_action end,
            case when b.disputed_at is not null and b.dispute_closed_at is null then null else b.due_at end, null, null, '/agency/schedule?client='||b.account_id||'&view=delays&delay='||b.id, null, null, null
       from portal.blockers b where b.account_id = any($1::uuid[]) and b.voided_at is null and ((b.disputed_at is not null and b.dispute_closed_at is null) or (b.resolved_at is null and b.side='agency' and b.raised_by is not null))
     union all
     select 'follow_up', i.id, m.account_id, i.body, m.title, i.due_at, i.owner_user_id, null, '/w/'||m.account_id||'/meetings#m-'||m.id, null, null, null
       from portal.meeting_items i join portal.meetings m on m.id=i.meeting_id where m.account_id = any($1::uuid[]) and i.kind='action' and i.done_at is null and i.task_id is null and i.owner_user_id=$2
     union all
     select 'invitation', m.id, m.account_id, m.title, u.display_name||' is waiting for your answer', m.starts_at, $2::uuid, null, '/agency/calendar?client='||m.account_id||'&month='||to_char(m.starts_at at time zone ac.timezone,'YYYY-MM')||'&day='||to_char(m.starts_at at time zone ac.timezone,'YYYY-MM-DD'), null, null, null
       from portal.meetings m join portal.users u on u.id=m.created_by join portal.accounts ac on ac.id=m.account_id where m.account_id = any($1::uuid[]) and $2::uuid = any(m.attendee_ids) and m.created_by<>$2 and m.status='scheduled' and m.starts_at > $4
        and not exists (select 1 from portal.meeting_responses r where r.meeting_id=m.id and r.user_id=$2 and r.for_starts_at=m.starts_at)
     union all
     select 'failed_notice', o.id, o.account_id, o.subject, 'Email to '||u.display_name||' wasn’t delivered', null, null, null, '', null, null, null
       from portal.outbox o join portal.users u on u.id=o.user_id where o.account_id = any($1::uuid[]) and o.status in ('failed','unknown')
     union all
     select 'message', th.id, th.account_id, th.title, x.author||': '||left(x.body,140), null, null, null, '/w/'||th.account_id||'/inbox?thread='||th.id, x.unread::int, null, null
       from portal.threads th left join portal.read_cursors rc on rc.thread_id=th.id and rc.user_id=$2
       join lateral (select m.body, u.display_name author, count(*) over () unread from portal.messages m join portal.users u on u.id=m.author_id where m.removed_at is null and m.thread_id=th.id and u.side='client' and m.seq > coalesce(rc.last_seq,0) order by m.seq desc limit 1) x on true
      where th.account_id = any($1::uuid[])`,
    [ids, a.user.id, horizon, t]);

  const access = new Map(a.accounts.map((x) => [x.accountId, x]));
  const ACTION: Record<TodayKind, string> = { task: "Open", creative: "Open", brief: "Review brief", amendment: "Answer", internal_review: "Review", quality: "Check quality", release: "Release", message: "Reply", change_request: "Send a price", new_work: "Create the work", dispute: "Answer", blocker: "Open", follow_up: "Open", chase_brief: "Chase", chase_review: "Remind", failed_notice: "Handled", invitation: "Answer" };
  const PM_ONLY: TodayKind[] = ["amendment", "quality", "release", "change_request", "new_work", "dispute", "failed_notice", "message", "blocker", "chase_brief", "chase_review"];
  const items = rows.flatMap((r): TodayItem[] => {
    const ctx = access.get(r.account_id)!;
    if (["change_request", "new_work", "failed_notice"].includes(r.kind) && !ctx.isPM) return [];
    const owned = r.owner_id === a.user.id;
    const mine = r.kind === "internal_review" ? owned || (!r.owner_id && ctx.canReviewInternally && r.by_id !== a.user.id)
      : PM_ONLY.includes(r.kind) ? ctx.isPM || owned : owned || (!r.owner_id && ctx.isPM);
    const due = r.due;
    const zone = ctx.timezone, d = due ? localDate(due, zone) : null, day = localDate(t, zone);
    const week = Temporal.PlainDate.from(day).add({ days: 7 }).toString();
    const bucket = !due ? "none" : due < t ? "overdue" : d === day ? "today" : d! <= week ? "week" : "later";
    const title = r.kind === "change_request" || r.kind === "new_work" ? unit(r.title.startsWith("1 ") ? 1 : 2, r.title) : r.title;
    return [{ key: `${r.kind}:${r.id}`, id: r.id, kind: r.kind, group: GROUP[r.kind], clientId: r.account_id, client: ctx.accountName, title, detail: r.detail, due: due?.toISOString() ?? null, bucket, mine, owner: owned ? "You" : r.owner,
      action: r.kind === "creative" && !r.owner_id && ctx.isPM ? "Assign" : r.kind === "task" && !r.owner_id && ctx.isPM ? "Assign" : ACTION[r.kind], link: r.link, revision: r.revision ?? undefined, stage: r.stage ?? undefined, canAssign: ctx.isPM && !r.owner_id && (r.kind === "task" || r.kind === "creative") }];
  });
  const rank = { overdue: 0, today: 1, week: 2, later: 3, none: 4 };
  items.sort((x, y) => rank[x.bucket] - rank[y.bucket] || (x.due ?? "").localeCompare(y.due ?? "") || x.title.localeCompare(y.title));
  return { asOf: t.toISOString(), clients: clientList(a), people: await peopleByClient(ids), isAdmin: a.isAdmin, items };
}

/** Numbers for the menu badge: what is on this person's own list. */
export async function badge(a: AgencyCtx) {
  const { items } = await today(a);
  const mine = items.filter((i) => i.mine);
  const n = (await q<{ id: string; kind: string; title: string; body: string; link: string; read_at: Date | null; created_at: Date; client: string; account_id: string }>(
    `select n.id, n.kind, n.title, n.body, n.link, n.read_at, n.created_at, a.name client, n.account_id from portal.notifications n join portal.accounts a on a.id=n.account_id
      where n.user_id=$1 and n.account_id = any($2::uuid[]) order by n.created_at desc limit 40`, [a.user.id, a.ids]));
  const total = (await q<{ n: number }>(`select count(*)::int n from portal.notifications where user_id=$1 and account_id = any($2::uuid[]) and read_at is null`, [a.user.id, a.ids]))[0].n;
  return { waiting: mine.length, overdue: mine.filter((i) => i.bucket === "overdue").length, notifications: n, unread: total };
}

export async function readNotifications(a: AgencyCtx, id?: string) {
  await q(`update portal.notifications set read_at=$4 where user_id=$1 and account_id = any($2::uuid[]) and read_at is null and ($3::uuid is null or id=$3)`, [a.user.id, a.ids, id ?? null, now()]);
  return { ok: true };
}

/** The PM reached the person another way, so the failed email needs nothing more. */
export async function handleFailedNotice(ctx: AccessCtx, id: string, input: { requestId: string }) {
  requirePM(ctx);
  return runCommand(ctx, "notice.handled", input.requestId, { id }, async (c) => {
    const r = await c.query(`update portal.outbox set status='cancelled', last_error_category='handled_by_person' where id=$1 and account_id=$2 and status in ('failed','unknown')`, [id, ctx.accountId]);
    if (!r.rowCount) throw conflict("This was already handled.");
    return { id };
  });
}
