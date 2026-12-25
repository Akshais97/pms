import "server-only";
import { one, q } from "../db";
import { now } from "../clock";
import { canDecideCommercial, canDecideCreative, requireProject, VISIBLE_PROJECT_SQL, type AccessCtx } from "../access";
import { calendarFromSettings, localDate, workingMinutesBetween, type WorkCalendar } from "../calendar";
import { CycleError, forecast, simulate, type SchedTask } from "../schedule";
import { invalid, notFound } from "../errors";
import { listThreads } from "./threads";
import { campaignRules } from "./agency/settings";
import { delayKind } from "@/lib/shared/delays";
import { invitations, openInvitations, type Invitation } from "./invites";
import { Temporal } from "@js-temporal/polyfill";

export type PendingAction = {
  kind: "review" | "brief" | "quote" | "brief_intake" | "qa" | "publish" | "change_request" | "failed_notice" | "date" | "meeting_action" | "blocker" | "task" | "invitation";
  id: string;
  title: string;
  project: string | null;
  owner: string;
  consequence: string;
  nextAction: string;
  dueAt: string | null;
  overdue: boolean;
  link: string;
};

const base = (ctx: AccessCtx) => `/w/${ctx.accountId}`;
/** Never a delay recorded by mistake; and for clients, never one about a private task. */
const visibleBlocker = `(b.voided_at is null and ($3::boolean or b.task_id is null or exists (
  select 1 from portal.tasks k where k.id=b.task_id and k.project_id=p.id and k.shared
)))`;
const blockerLink = (ctx: AccessCtx, projectId: string, id: string) =>
  `${base(ctx)}/timeline?project=${projectId}&blocker=${id}#blocker-${id}`;

/** The single queue that Overview, Inbox, badges and the assistant all read. */
export async function pendingActions(ctx: AccessCtx): Promise<PendingAction[]> {
  const t = now();
  const out: PendingAction[] = [];
  const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  if (!ctx.isAgency) {
    const reviews = await q<{ id: string; deliverable_id: string; seq: number; title: string; project: string; review_due_at: Date | null }>(
      `select v.id, d.id deliverable_id, v.seq, d.title, p.name project, v.review_due_at
         from portal.versions v join portal.deliverables d on d.id = v.deliverable_id join portal.projects p on p.id = d.project_id
        where d.tenant_id=$1 and d.account_id=$2 and p.published and v.status='in_review' and (v.reviewer_user_id=$3 or $4::boolean) and d.active_version_id = v.id`,
      [ctx.tenantId, ctx.accountId, ctx.user.id, ctx.anyApproverDecides && canDecideCreative(ctx)],
    );
    for (const r of reviews) out.push({ kind: "review", id: r.id, title: `Review V${r.seq}: ${r.title}`, project: r.project, owner: "You", consequence: "Production of the next step waits for your decision.", nextAction: "Approve or request changes", dueAt: iso(r.review_due_at), overdue: !!r.review_due_at && r.review_due_at < t, link: `${base(ctx)}/approvals/${r.deliverable_id}?version=${r.id}` });
    const briefs = await q<{ id: string; title: string; project: string; due_at: Date | null; status: string; owner: string | null; owner_id: string | null }>(
      `select b.id, b.title, p.name project, case when b.status='clarification_requested' then coalesce(b.clarification_due_at, b.due_at) else b.due_at end due_at, b.status, u.display_name owner, b.owner_user_id owner_id from portal.briefs b left join portal.projects p on p.id = b.project_id
         left join portal.users u on u.id = b.owner_user_id
        where b.tenant_id=$1 and b.account_id=$2 and b.closed_at is null and (p.published or b.project_id is null) and b.status in ('draft','shared_partial','clarification_requested')`,
      [ctx.tenantId, ctx.accountId],
    );
    for (const b of briefs) out.push({ kind: "brief", id: b.id, title: b.status === "clarification_requested" ? `Clarify: ${b.title}` : `Brief: ${b.title}`, project: b.project, owner: b.owner_id === ctx.user.id ? "You" : b.owner ?? "Your team", consequence: b.status === "shared_partial" ? "Work that depends on the missing inputs is waiting." : "Planning starts when the brief is complete.", nextAction: b.status === "clarification_requested" ? "Answer the clarification" : "Complete and submit the brief", dueAt: iso(b.due_at), overdue: !!b.due_at && b.due_at < t, link: `${base(ctx)}/briefs/${b.id}` });
    // Client tasks with my name on them. Steps finished by a brief or a review are listed above instead.
    const tasks = await q<{ id: string; title: string; project: string; project_id: string; due: Date | null }>(
      `select k.id, k.title, p.name project, p.id project_id, coalesce(k.agreed_due, k.original_due) due from portal.tasks k join portal.projects p on p.id=k.project_id
        where k.tenant_id=$1 and k.account_id=$2 and p.published and k.shared and k.side='client' and k.owner_user_id=$3 and k.stage not in ('complete','cancelled')
          and not exists (select 1 from portal.briefs b where b.task_id=k.id and b.closed_at is null) and not exists (select 1 from portal.deliverables d where d.task_id=k.id and d.archived_at is null)`,
      [ctx.tenantId, ctx.accountId, ctx.user.id],
    );
    for (const k of tasks) out.push({ kind: "task", id: k.id, title: k.title, project: k.project, owner: "You", consequence: "Later steps in this project wait for it.", nextAction: "Finish it, then mark it done", dueAt: iso(k.due), overdue: !!k.due && k.due < t, link: `${base(ctx)}/projects/${k.project_id}?task=${k.id}` });
    if (canDecideCommercial(ctx)) {
      const quotes = await q<{ id: string; category: string; units: number; period: string }>(
        `select cr.id, sl.category, cr.units, sl.period from portal.change_requests cr join portal.scope_lines sl on sl.id = cr.scope_line_id where sl.tenant_id=$1 and sl.account_id=$2 and cr.status='quoted'`,
        [ctx.tenantId, ctx.accountId],
      );
      for (const x of quotes) out.push({ kind: "quote", id: x.id, title: `Quote: ${x.units} extra ${x.category}`, project: null, owner: "You", consequence: "Extra work starts only after you approve the quote.", nextAction: "Approve or decline the quote", dueAt: null, overdue: false, link: `${base(ctx)}/scope?period=${x.period}&change=${x.id}` });
    }
  } else {
    const briefs = await q<{ id: string; title: string; project: string; status: string; review_due_at: Date | null }>(
      `select b.id, b.title, p.name project, b.status, b.review_due_at from portal.briefs b left join portal.projects p on p.id=b.project_id where b.tenant_id=$1 and b.account_id=$2 and b.closed_at is null and b.status in ('submitted','shared_partial')`,
      [ctx.tenantId, ctx.accountId],
    );
    for (const b of briefs) out.push({ kind: "brief_intake", id: b.id, title: `Review brief: ${b.title}`, project: b.project, owner: ctx.isPM ? "You" : "PM", consequence: b.status === "submitted" ? "Agency review time is running." : "Partial inputs can be accepted so independent work proceeds.", nextAction: "Accept or request clarification", dueAt: iso(b.review_due_at), overdue: !!b.review_due_at && b.review_due_at < t, link: `/agency/intake?client=${ctx.accountId}&brief=${b.id}` });
    const versions = await q<{ id: string; deliverable_id: string; seq: number; title: string; project: string; status: string }>(
      `select v.id, d.id deliverable_id, v.seq, d.title, p.name project, v.status from portal.versions v join portal.deliverables d on d.id=v.deliverable_id join portal.projects p on p.id=d.project_id where d.tenant_id=$1 and d.account_id=$2 and d.archived_at is null and v.status in ('draft','qa_passed')
          and v.id = (select x.id from portal.versions x where x.deliverable_id=d.id order by x.seq desc limit 1)`,
      [ctx.tenantId, ctx.accountId],
    );
    for (const v of versions) out.push({ kind: v.status === "draft" ? "qa" : "publish", id: v.id, title: `${v.status === "draft" ? "QA sign-off" : "Publish"} V${v.seq}: ${v.title}`, project: v.project, owner: "PM", consequence: "The client can't review until this is released.", nextAction: v.status === "draft" ? "Record QA checks" : "Publish to the approver", dueAt: null, overdue: false, link: `/agency/production?client=${ctx.accountId}&creative=${v.deliverable_id}` });
    const crs = await q<{ id: string; category: string; units: number }>(
      `select cr.id, sl.category, cr.units from portal.change_requests cr join portal.scope_lines sl on sl.id=cr.scope_line_id where sl.tenant_id=$1 and sl.account_id=$2 and cr.status='requested'`,
      [ctx.tenantId, ctx.accountId],
    );
    for (const x of crs) out.push({ kind: "change_request", id: x.id, title: `Quote ${x.units} extra ${x.category}`, project: null, owner: "PM", consequence: "The client is waiting for a price and timing.", nextAction: "Send a quote", dueAt: null, overdue: false, link: `/agency/commercial?client=${ctx.accountId}&change=${x.id}` });
    if (ctx.isPM) {
      const failed = await q<{ id: string; subject: string }>(`select id, subject from portal.outbox where account_id=$1 and status in ('failed','unknown') order by created_at desc limit 20`, [ctx.accountId]);
      for (const f of failed) out.push({ kind: "failed_notice", id: f.id, title: `Email not delivered: ${f.subject}`, project: null, owner: "PM", consequence: "The recipient may not know about this event.", nextAction: "Contact the recipient directly", dueAt: null, overdue: true, link: `/agency/today?item=failed_notice:${f.id}` });
    }
  }
  // Shared for both sides: revised dates waiting on a client approver, meeting actions owned by me, blockers on my side.
  if (!ctx.isAgency && canDecideCreative(ctx)) {
    const dates = await q<{ id: string; title: string; project: string; project_id: string; proposed_due: Date }>(
      `select d.id, k.title, p.name project, p.id project_id, d.proposed_due from portal.date_proposals d join portal.tasks k on k.id=d.task_id join portal.projects p on p.id=k.project_id
        where d.status='proposed' and p.tenant_id=$1 and p.account_id=$2 and p.published and k.shared`,
      [ctx.tenantId, ctx.accountId],
    );
    for (const d of dates) out.push({ kind: "date", id: d.id, title: `New date for ${d.title}`, project: d.project, owner: "You", consequence: "The plan keeps the current date until you agree the change.", nextAction: "Accept or decline the new date", dueAt: null, overdue: false, link: `${base(ctx)}/timeline?project=${d.project_id}#dates` });
  }
  const mine = await q<{ id: string; body: string; due_at: Date | null; meeting_id: string; title: string }>(
    `select i.id, i.body, i.due_at, m.id meeting_id, m.title from portal.meeting_items i join portal.meetings m on m.id=i.meeting_id
      where i.kind='action' and i.done_at is null and i.task_id is null and i.owner_user_id=$1 and m.account_id=$2 and m.tenant_id=$3`,
    [ctx.user.id, ctx.accountId, ctx.tenantId],
  );
  for (const m of mine) out.push({ kind: "meeting_action", id: m.id, title: m.body.length > 90 ? m.body.slice(0, 89) + "…" : m.body, project: m.title, owner: "You", consequence: "Agreed in a meeting; others are counting on it.", nextAction: "Do it, then mark it done", dueAt: iso(m.due_at), overdue: !!m.due_at && m.due_at < t, link: `${base(ctx)}/meetings#m-${m.meeting_id}` });
  for (const m of await openInvitations([ctx.accountId], ctx.user.id)) out.push({ kind: "invitation", id: m.id, title: `Can you make it? ${m.title}`, project: null, owner: "You", consequence: `${m.organiser} is waiting for your answer.`, nextAction: "Accept, decline or suggest another time", dueAt: iso(m.starts_at), overdue: false, link: `${base(ctx)}/meetings#m-${m.id}` });
  const blockers = await q<{ id: string; cause: string; project: string; project_id: string; due_at: Date }>(
    `select b.id, b.cause, p.name project, p.id project_id, b.due_at from portal.blockers b join portal.projects p on p.id=b.project_id
      where b.resolved_at is null and b.voided_at is null and b.brief_id is null and b.raised_by is not null and ${VISIBLE_PROJECT_SQL} and ${visibleBlocker} and b.side = $4`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, ctx.isAgency ? "agency" : "client"],
  );
  for (const b of blockers) out.push({ kind: "blocker", id: b.id, title: `Blocker: ${b.cause.length > 80 ? b.cause.slice(0, 79) + "…" : b.cause}`, project: b.project, owner: ctx.isAgency ? "Agency" : "Your team", consequence: "Dependent work is waiting on this.", nextAction: "Unblock it and mark it resolved", dueAt: iso(b.due_at), overdue: b.due_at < t, link: blockerLink(ctx, b.project_id, b.id) });

  out.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9"));
  // Personal order (set by moving items up and down) wins over the default order.
  const pref = await one<{ value: string[] }>(`select value from portal.user_prefs where user_id=$1 and account_id=$2 and key='actions.order'`, [ctx.user.id, ctx.accountId]);
  if (pref?.value?.length) {
    const rank = new Map(pref.value.map((k, i) => [k, i]));
    const key = (a: PendingAction) => `${a.kind}:${a.id}`;
    const dflt = new Map(out.map((a, i) => [a, 1e6 + i]));
    out.sort((a, b) => (rank.get(key(a)) ?? dflt.get(a)!) - (rank.get(key(b)) ?? dflt.get(b)!));
  }
  return out;
}

export async function unreadCounts(ctx: AccessCtx) {
  const threads = await listThreads(ctx);
  const n = await one<{ n: number; mentions: number }>(
    `select count(*) filter (where kind <> 'mention')::int n, count(*) filter (where kind = 'mention')::int mentions
       from portal.notifications where user_id=$1 and account_id=$2 and read_at is null`,
    [ctx.user.id, ctx.accountId],
  );
  return { conversations: threads.filter((t) => t.unread > 0).length, notifications: n?.n ?? 0, mentions: n?.mentions ?? 0 };
}

export async function listProjects(ctx: AccessCtx) {
  return q<{ id: string; name: string; description: string; period: string | null; published: boolean; task_total: number; task_done: number; pending_reviews: number; open_blockers: number }>(
    `select p.id, p.name, p.description, p.period, p.published,
            (select count(*)::int from portal.tasks k where k.project_id=p.id and k.required and k.stage <> 'cancelled' and ($3::boolean or k.shared)) task_total,
            (select count(*)::int from portal.tasks k where k.project_id=p.id and k.required and k.stage = 'complete' and ($3::boolean or k.shared)) task_done,
            (select count(*)::int from portal.versions v join portal.deliverables d on d.id=v.deliverable_id where d.project_id=p.id and v.status='in_review') pending_reviews,
            (select count(*)::int from portal.blockers b where b.project_id=p.id and b.resolved_at is null and ${visibleBlocker}) open_blockers
       from portal.projects p where ${VISIBLE_PROJECT_SQL} order by p.period desc nulls last, p.name`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency],
  );
}

/** Client-safe task columns. Internal due dates and notes are never selected for clients. */
const TASK_COLS = (agency: boolean) =>
  `k.id, k.project_id, k.title, k.body, k.workstream, k.side, k.stage, k.shared, k.owner_label, k.depends_on, k.duration_minutes, k.planned_start,
   k.original_due, k.agreed_due, k.actual_at, k.required, u.display_name owner_name${agency ? ", k.internal_due, k.internal_notes" : ""}`;

export async function projectDetail(ctx: AccessCtx, projectId: string) {
  const p = await requireProject(ctx, projectId);
  const [tasks, deliverables, briefs, activity, threads] = await Promise.all([
    q(`select ${TASK_COLS(ctx.isAgency)}, (not $2::boolean and k.side='client' and k.stage <> 'cancelled' and (k.owner_user_id is null or k.owner_user_id=$3)
              and not exists (select 1 from portal.briefs b where b.task_id=k.id and b.closed_at is null) and not exists (select 1 from portal.deliverables d where d.task_id=k.id and d.archived_at is null)) can_finish
         from portal.tasks k left join portal.users u on u.id = k.owner_user_id where k.project_id=$1 and ($2::boolean or k.shared) order by k.sort_order nulls last, coalesce(k.agreed_due, k.original_due) nulls last, k.title`, [p.id, ctx.isAgency, ctx.user.id]),
    q(`select d.id, d.title, d.category, v.seq, v.status from portal.deliverables d left join lateral (select seq, status from portal.versions v where v.deliverable_id=d.id and ($2::boolean or v.published_at is not null) order by seq desc limit 1) v on true where d.project_id=$1 and d.archived_at is null and ($2::boolean or v.seq is not null) order by d.created_at`, [p.id, ctx.isAgency]),
    q(`select id, title, kind, coalesce(closed_kind, status) status, due_at from portal.briefs where project_id=$1 order by created_at`, [p.id]),
    q(`select a.id, a.kind, a.summary, a.created_at, u.display_name actor from portal.activity a left join portal.users u on u.id=a.actor_id where a.project_id=$1 and ($2::boolean or a.client_visible) order by a.created_at desc limit 50`, [p.id, ctx.isAgency]),
    listThreads(ctx, p.id),
  ]);
  return { project: p, tasks, deliverables, briefs, activity, threads };
}

export async function accountCalendar(ctx: AccessCtx): Promise<WorkCalendar | null> {
  const a = await one<{ timezone: string; settings: unknown }>(`select timezone, settings from portal.accounts where id=$1`, [ctx.accountId]);
  return a ? calendarFromSettings(a.timezone, a.settings) : null;
}

async function schedTasks(ctx: AccessCtx, projectId?: string) {
  const rows = await q<{ id: string; project_id: string; title: string; side: string; stage: string; depends_on: string[]; duration_minutes: number | null; planned_start: Date | null; original_due: Date | null; agreed_due: Date | null; actual_at: Date | null; shared: boolean; project_name: string; workstream: string; owner_label: string | null }>(
    `select k.id, k.project_id, k.title, k.side, k.stage, k.depends_on, k.duration_minutes, k.planned_start, k.original_due, k.agreed_due, k.actual_at, k.shared, p.name project_name, k.workstream, k.owner_label
       from portal.tasks k join portal.projects p on p.id = k.project_id
      where ${VISIBLE_PROJECT_SQL} and k.stage <> 'cancelled' and ($4::uuid is null or k.project_id = $4)`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, projectId ?? null],
  );
  return rows;
}

function toSched(rows: Awaited<ReturnType<typeof schedTasks>>): SchedTask[] {
  const ids = new Set(rows.map((r) => r.id));
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    // Dependencies only within the same authorised project.
    dependsOn: (r.depends_on ?? []).filter((d) => ids.has(d) && rows.find((x) => x.id === d)!.project_id === r.project_id),
    durationMinutes: r.duration_minutes,
    isInput: r.side === "client" && r.duration_minutes == null,
    inputDue: r.agreed_due ?? r.original_due,
    plannedStart: r.planned_start,
    actualFinish: r.actual_at,
  }));
}

/** Timeline with original / forecast / agreed / actual kept separate. Forecast is computed, never stored over commitments. */
export async function timeline(ctx: AccessCtx, projectId?: string, blockerId?: string) {
  const all = await schedTasks(ctx, projectId);
  const cal = await accountCalendar(ctx);
  let fc: Map<string, { start?: Date; finish: Date; provisional: boolean; drivenBy: string | null }> | null = null;
  let problem: string | null = null;
  if (!cal) problem = "The working calendar for this account isn't configured, so forecasts aren't shown.";
  else {
    try {
      fc = forecast(toSched(all), cal, now());
    } catch (e) {
      problem = e instanceof CycleError ? "Some task dependencies form a loop, so forecasts can't be calculated. Your agency has been asked to fix it." : "Forecasts couldn't be calculated.";
    }
  }
  const visible = ctx.isAgency ? all : all.filter((t) => t.shared);
  const blockers = await q<{ id: string; project_id: string; side: string; cause: string; next_action: string; due_at: Date; opened_at: Date; resolved_at: Date | null; resolution: string | null; task_id: string | null; brief_id: string | null; episode_key: string; raised_by: string | null; disputed_at: Date | null; dispute_note: string | null; dispute_answer: string | null; dispute_closed_at: Date | null; corrected_at: Date | null }>(
    `select b.id, b.project_id, b.side, b.cause, b.next_action, b.due_at, b.opened_at, b.resolved_at, b.resolution, b.task_id, b.brief_id, b.episode_key, b.raised_by,
            b.disputed_at, b.dispute_note, b.dispute_answer, b.dispute_closed_at, (select max(x.corrected_at) from portal.blocker_corrections x where x.blocker_id=b.id) corrected_at
       from portal.blockers b join portal.projects p on p.id=b.project_id where ${VISIBLE_PROJECT_SQL}
       and ${visibleBlocker} and ($4::uuid is null or b.project_id=$4)
       order by (b.id is not distinct from $5::uuid) desc, b.opened_at desc limit 100`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, projectId ?? null, blockerId ?? null],
  );
  return {
    asOf: now().toISOString(),
    problem,
    timezone: cal?.zone ?? ctx.timezone,
    calendar: cal,
    campaignRules: await campaignRules(ctx.tenantId),
    tasks: visible.map((t) => {
      const f = fc?.get(t.id);
      const committed = t.agreed_due ?? t.original_due;
      return {
        id: t.id, projectId: t.project_id, project: t.project_name, title: t.title, side: t.side, stage: t.stage, workstream: t.workstream, owner: t.owner_label,
        dependsOn: (t.depends_on ?? []).filter((d) => visible.some((v) => v.id === d)),
        original: t.original_due, agreed: t.agreed_due, actual: t.actual_at,
        plannedStart: t.planned_start, forecastStart: f?.start?.toISOString() ?? null,
        forecast: f ? f.finish.toISOString() : null, provisional: f?.provisional ?? false,
        atRisk: !!(f && committed && !t.actual_at && f.finish > committed),
      };
    }),
    blockers: blockers.map(({ episode_key, ...b }) => ({ ...b, kind: delayKind(episode_key) })),
  };
}

export async function simulateTimeline(ctx: AccessCtx, input: { taskId: string; delayDays: number; projectId?: string }) {
  const cal = await accountCalendar(ctx);
  if (!cal) throw invalid({ taskId: "The working calendar isn't configured for this account yet." });
  const all = await schedTasks(ctx, input.projectId);
  const target = all.find((t) => t.id === input.taskId);
  if (!target || (!ctx.isAgency && !target.shared)) throw notFound();
  if (target.actual_at || target.stage === "complete") throw invalid({ taskId: "Choose unfinished work for a what-if preview." });
  const mins = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const dayMinutes = mins(cal.close) - mins(cal.open);
  const r = simulate(toSched(all), cal, now(), input.taskId, Math.round(input.delayDays * dayMinutes));
  const shared = new Set((ctx.isAgency ? all : all.filter((t) => t.shared)).map((t) => t.id));
  return { scenario: { taskId: input.taskId, delayDays: input.delayDays }, changed: r.changed.filter((c) => shared.has(c.id)), unchanged: r.unchanged.filter((c) => shared.has(c.id)), note: "This is a what-if only. No dates or commitments were changed." };
}

export type CalEvent = { kind: string; id: string; title: string; project: string | null; at: string; localDate: string; status: string; link: string; invitation?: Invitation };

export async function calendarEvents(ctx: AccessCtx, from: Date, to: Date): Promise<CalEvent[]> {
  if (to.getTime() - from.getTime() > 400 * 86400000) throw invalid({ range: "Choose a shorter date range." });
  const zone = ctx.timezone;
  const ev: CalEvent[] = [];
  const tasks = await q<{ id: string; title: string; project: string; project_id: string; at: Date; stage: string; agreed: boolean }>(
    `select k.id, k.title, p.name project, p.id project_id, coalesce(k.agreed_due, k.original_due) at, k.stage, k.agreed_due is not null agreed
       from portal.tasks k join portal.projects p on p.id=k.project_id
      where ${VISIBLE_PROJECT_SQL} and ($3::boolean or k.shared) and coalesce(k.agreed_due, k.original_due) between $4 and $5`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, from, to],
  );
  for (const t of tasks) ev.push({ kind: "deadline", id: t.id, title: t.title, project: t.project, at: t.at.toISOString(), localDate: localDate(t.at, zone), status: t.stage, link: `/w/${ctx.accountId}/projects/${t.project_id}?task=${t.id}` });
  const briefs = await q<{ id: string; title: string; project: string; due_at: Date; status: string }>(
    `select b.id, b.title, p.name project, b.due_at, b.status from portal.briefs b left join portal.projects p on p.id=b.project_id
      where b.tenant_id=$1 and b.account_id=$2 and b.closed_at is null and ($3::boolean or p.published or b.project_id is null) and b.due_at between $4 and $5`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, from, to],
  );
  for (const b of briefs) ev.push({ kind: "brief_due", id: b.id, title: `Brief due: ${b.title}`, project: b.project, at: b.due_at.toISOString(), localDate: localDate(b.due_at, zone), status: b.status, link: `/w/${ctx.accountId}/briefs/${b.id}` });
  const reviews = await q<{ id: string; deliverable_id: string; title: string; seq: number; project: string; review_due_at: Date; status: string }>(
    `select v.id, d.id deliverable_id, d.title, v.seq, p.name project, v.review_due_at, v.status from portal.versions v join portal.deliverables d on d.id=v.deliverable_id join portal.projects p on p.id=d.project_id
      where ${VISIBLE_PROJECT_SQL} and v.published_at is not null and v.review_due_at between $4 and $5`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, from, to],
  );
  for (const r of reviews) ev.push({ kind: "review_due", id: r.id, title: `Review V${r.seq}: ${r.title}`, project: r.project, at: r.review_due_at.toISOString(), localDate: localDate(r.review_due_at, zone), status: r.status, link: `/w/${ctx.accountId}/approvals/${r.deliverable_id}?version=${r.id}` });
  const meetings = await q<{ id: string; title: string; project: string | null; starts_at: Date; status: string; kind: string; previous_starts_at: Date | null; duration_minutes: number; location: string; attendee_ids: string[]; created_by: string; revision: number }>(
    `select m.id, m.title, p.name project, m.starts_at, m.status, m.kind, m.previous_starts_at, m.duration_minutes, m.location, m.attendee_ids, m.created_by, m.revision from portal.meetings m left join portal.projects p on p.id=m.project_id
      where m.tenant_id=$1 and m.account_id=$2 and (m.project_id is null or $3::boolean or p.published) and m.status <> 'cancelled' and m.starts_at between $4 and $5`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, from, to],
  );
  const asked = await invitations(ctx, meetings);
  for (const m of meetings) ev.push({ invitation: asked.get(m.id), kind: m.kind === "event" ? "event" : "meeting", id: m.id, title: m.title, project: m.project, at: m.starts_at.toISOString(), localDate: localDate(m.starts_at, zone), status: m.status, link: `/w/${ctx.accountId}/meetings#m-${m.id}` });
  // Follow-ups not yet converted to a task (a converted one appears once, as the task deadline).
  const followUps = await q<{ id: string; body: string; meeting_id: string; meeting: string; project: string | null; due_at: Date; done_at: Date | null }>(
    `select i.id, i.body, m.id meeting_id, m.title meeting, p.name project, i.due_at, i.done_at from portal.meeting_items i join portal.meetings m on m.id=i.meeting_id left join portal.projects p on p.id=m.project_id
      where m.tenant_id=$1 and m.account_id=$2 and (m.project_id is null or $3::boolean or p.published) and i.kind='action' and i.task_id is null and i.due_at between $4 and $5`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, from, to],
  );
  for (const f of followUps) ev.push({ kind: "follow_up", id: f.id, title: `Follow-up: ${f.body.slice(0, 120)}`, project: f.project ?? f.meeting, at: f.due_at.toISOString(), localDate: localDate(f.due_at, zone), status: f.done_at ? "complete" : "open", link: `/w/${ctx.accountId}/meetings#m-${f.meeting_id}` });
  const posts = await q<{ id: string; title: string; project: string; publish_at: Date; went_live_at: Date | null; channel: string }>(
    `select d.id, d.title, p.name project, d.publish_at, d.went_live_at, d.channel from portal.deliverables d join portal.projects p on p.id=d.project_id
      where ${VISIBLE_PROJECT_SQL} and d.publish_at between $4 and $5`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency, from, to],
  );
  for (const d of posts) ev.push({ kind: "go_live", id: d.id, title: `Go live${d.channel ? ` on ${d.channel}` : ""}: ${d.title}`, project: d.project, at: d.publish_at.toISOString(), localDate: localDate(d.publish_at, zone), status: d.went_live_at ? "live" : "scheduled", link: `/w/${ctx.accountId}/campaigns?month=${localDate(d.publish_at, zone).slice(0, 7)}#creative-${d.id}` });
  return ev.sort((a, b) => a.at.localeCompare(b.at));
}

/** Server-calculated metrics. Zero denominators return null ("No eligible items"), never 0%. */
export async function metrics(ctx: AccessCtx, period: { from: Date; to: Date }, projectId?: string) {
  const args = [ctx.tenantId, ctx.accountId, ctx.isAgency, projectId ?? null, period.from, period.to];
  const P = `${VISIBLE_PROJECT_SQL} and ($4::uuid is null or p.id = $4)`;
  const reviews = await one<{ pending: number; rounds: number; first_decided: number; first_approved: number; decided: number; mean_minutes: number | null }>(
    `select
       (select count(*)::int from portal.versions v join portal.deliverables d on d.id=v.deliverable_id join portal.projects p on p.id=d.project_id where ${P} and v.status='in_review') pending,
       (select count(*)::int from portal.decisions x join portal.deliverables d on d.id=x.deliverable_id join portal.projects p on p.id=d.project_id where ${P} and x.outcome='changes_requested' and x.decided_at between $5 and $6) rounds,
       (select count(*)::int from portal.decisions x join portal.versions v on v.id=x.version_id join portal.deliverables d on d.id=x.deliverable_id join portal.projects p on p.id=d.project_id where ${P} and v.seq=1 and x.decided_at between $5 and $6) first_decided,
       (select count(*)::int from portal.decisions x join portal.versions v on v.id=x.version_id join portal.deliverables d on d.id=x.deliverable_id join portal.projects p on p.id=d.project_id where ${P} and v.seq=1 and x.outcome='approved' and x.decided_at between $5 and $6) first_approved,
       (select count(*)::int from portal.decisions x join portal.deliverables d on d.id=x.deliverable_id join portal.projects p on p.id=d.project_id where ${P} and x.decided_at between $5 and $6) decided,
       (select avg(extract(epoch from (x.decided_at - v.published_at))/60)::float from portal.decisions x join portal.versions v on v.id=x.version_id join portal.deliverables d on d.id=x.deliverable_id join portal.projects p on p.id=d.project_id where ${P} and x.decided_at between $5 and $6) mean_minutes`,
    args,
  );
  const inputs = await one<{ due: number; on_time: number }>(
    `select count(*)::int due, count(*) filter (where b.complete_receipt_at is not null and b.complete_receipt_at <= b.due_at)::int on_time
       from portal.briefs b join portal.projects p on p.id=b.project_id where ${P} and b.closed_at is null and b.due_at between $5 and least($6::timestamptz,$7::timestamptz)`,
    [...args, now()],
  );
  const tasks = await one<{ total: number; done: number; completed_in_period: number }>(
    `select count(*) filter (where k.required and k.stage <> 'cancelled')::int total, count(*) filter (where k.required and k.stage='complete')::int done,
            count(*) filter (where k.actual_at between $5 and $6)::int completed_in_period
       from portal.tasks k join portal.projects p on p.id=k.project_id where ${P} and ($3::boolean or k.shared)`,
    args,
  );
  const cal = await accountCalendar(ctx);
  const blockers = await q<{ side: string; opened_at: Date; resolved_at: Date | null }>(
    `select b.side, b.opened_at, b.resolved_at from portal.blockers b join portal.projects p on p.id=b.project_id where ${P} and ${visibleBlocker} and b.opened_at <= $6 and coalesce(b.resolved_at, now()) >= $5`,
    args,
  );
  const delayBySide: Record<string, number | null> = { client: null, agency: null, external: null };
  if (cal) {
    for (const b of blockers) {
      const m = workingMinutesBetween(new Date(Math.max(b.opened_at.getTime(), period.from.getTime())), new Date(Math.min((b.resolved_at ?? now()).getTime(), period.to.getTime())), cal);
      delayBySide[b.side] = (delayBySide[b.side] ?? 0) + m;
    }
  }
  const ratio = (n: number, d: number) => (d > 0 ? { value: n / d, numerator: n, denominator: d } : null);
  return {
    asOf: now().toISOString(),
    period: { from: period.from.toISOString(), to: period.to.toISOString() },
    progress: ratio(tasks?.done ?? 0, tasks?.total ?? 0),
    completedInPeriod: tasks?.completed_in_period ?? 0,
    pendingReviews: reviews?.pending ?? 0,
    revisionRounds: reviews?.rounds ?? 0,
    firstPassApproval: ratio(reviews?.first_approved ?? 0, reviews?.first_decided ?? 0),
    meanApprovalHours: reviews?.decided ? { value: (reviews.mean_minutes ?? 0) / 60, sample: reviews.decided } : null,
    onTimeInputs: ratio(inputs?.on_time ?? 0, inputs?.due ?? 0),
    delayWorkingHoursBySide: cal ? Object.fromEntries(Object.entries(delayBySide).map(([k, v]) => [k, v == null ? null : Math.round((v / 60) * 10) / 10])) : null,
  };
}

export async function openBlockers(ctx: AccessCtx) {
  const rows = await q<{ id: string; cause: string; next_action: string; side: string; due_at: Date; opened_at: Date; project: string; project_id: string }>(
      `select b.id, b.cause, b.next_action, b.side, b.due_at, b.opened_at, p.name project, p.id project_id
       from portal.blockers b join portal.projects p on p.id=b.project_id
      where ${VISIBLE_PROJECT_SQL} and ${visibleBlocker} and b.resolved_at is null
      order by b.due_at, b.opened_at, b.id`,
      [ctx.tenantId, ctx.accountId, ctx.isAgency],
    );
  return rows.map(b => ({ ...b, link: blockerLink(ctx, b.project_id, b.id) }));
}

export async function overview(ctx: AccessCtx) {
  const t = now();
  const local = Temporal.Instant.fromEpochMilliseconds(t.getTime()).toZonedDateTimeISO(ctx.timezone);
  const monthStart = new Date(local.with({ day: 1 }).startOfDay().epochMilliseconds);
  const [actions, projects, next7, m, unread, blockers] = await Promise.all([
    pendingActions(ctx),
    listProjects(ctx),
    calendarEvents(ctx, t, new Date(t.getTime() + 7 * 86400000)),
    metrics(ctx, { from: monthStart, to: t }),
    unreadCounts(ctx),
    openBlockers(ctx),
  ]);
  const totalRounds = await one<{ n: number }>(
    `select count(*)::int n from portal.decisions x join portal.deliverables d on d.id=x.deliverable_id join portal.projects p on p.id=d.project_id where ${VISIBLE_PROJECT_SQL} and x.outcome='changes_requested'`,
    [ctx.tenantId, ctx.accountId, ctx.isAgency],
  );
  return { asOf: t.toISOString(), account: { id: ctx.accountId, name: ctx.accountName, role: ctx.role }, actions, projects, next7, metrics: m, unread, blockers, revisionTotal: totalRounds?.n ?? 0 };
}

export async function notificationsList(ctx: AccessCtx) {
  return q(`select id, kind, title, body, link, read_at, created_at from portal.notifications where user_id=$1 and account_id=$2 order by created_at desc limit 100`, [ctx.user.id, ctx.accountId]);
}

export async function markNotificationRead(ctx: AccessCtx, id: string) {
  await q(`update portal.notifications set read_at = coalesce(read_at, now()) where id=$1 and user_id=$2 and account_id=$3`, [id, ctx.user.id, ctx.accountId]);
  return { id };
}
