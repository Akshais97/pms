import "server-only";
import type { PoolClient } from "pg";
import { Temporal } from "@js-temporal/polyfill";
import { one, q } from "../db";
import { now } from "../clock";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { isUuid, requireAgency, requireClient, requirePM, type AccessCtx } from "../access";
import { lockRevision, runCommand } from "../commands";
import { logActivity, queueNotice } from "../notify";
import { ensureThread } from "./threads";
import { stakeholders } from "./agency/stakeholders";
import { settleDelays } from "./agency/sla";
import { campaignRules } from "./agency/settings";
import { calendarFromSettings, WORKDAY_MINUTES } from "../calendar";
import { campaignPlan, ganttCalendar, WEEKDAYS } from "@/lib/shared/campaign-plan";
import { toIso } from "@/components/gantt/schedule";

/**
 * Agency planning: projects, tasks, ordering, dependencies and the recurring monthly campaign.
 * Every write is PM- or agency-only, idempotent by request ID and revision-checked on update.
 */

export { TASK_STAGES } from "@/lib/shared/planning-input";
import { TASK_STAGES } from "@/lib/shared/planning-input";
export const CAMPAIGN_SERIES = "monthly-campaign";
export const CAMPAIGN_TEMPLATE = "campaign-8-step-v1";
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

type ProjectRow = { id: string; name: string; period: string | null; series_key: string | null; published: boolean; revision: number };

async function agencyProject(ctx: AccessCtx, id: string, c?: PoolClient) {
  requireAgency(ctx);
  if (!isUuid(id)) throw notFound();
  const p = await one<ProjectRow>(`select id, name, period, series_key, published, revision from portal.projects where id=$1 and tenant_id=$2 and account_id=$3`, [id, ctx.tenantId, ctx.accountId], c);
  if (!p) throw notFound();
  return p;
}

/** An owner must be an active member of this same workspace. Users from another workspace are rejected. */
async function assertOwner(c: PoolClient, ctx: AccessCtx, userId: string | null | undefined, side?: string) {
  if (userId == null) return null;
  if (!isUuid(userId)) throw invalid({ ownerUserId: "Choose someone on this workspace." });
  const m = await c.query<{ role: string; display_name: string }>(
    `select m.role, u.display_name from portal.memberships m join portal.users u on u.id = m.user_id
      where m.account_id=$1 and m.tenant_id=$2 and m.user_id=$3 and m.active`,
    [ctx.accountId, ctx.tenantId, userId],
  );
  const row = m.rows[0];
  if (!row) throw invalid({ ownerUserId: "Choose someone on this workspace." });
  if (side === "client" && !row.role.startsWith("client_")) throw invalid({ ownerUserId: "A client task needs a client owner." });
  if (side === "agency" && !row.role.startsWith("agency_")) throw invalid({ ownerUserId: "An agency task needs an agency owner." });
  return row.display_name;
}

export const parseInstant = (v: string | null | undefined, field: string) => {
  if (v == null || v === "") return null;
  const d = new Date(v);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(v) || Number.isNaN(d.getTime())) throw invalid({ [field]: "Enter a valid date and time." });
  return d;
};

/** Throws when adding these edges would create a loop. `edges` maps task → prerequisites. */
export function findCycle(edges: Map<string, string[]>, startAt?: string): string[] | null {
  const state = new Map<string, 1 | 2>();
  const path: string[] = [];
  const visit = (id: string): string[] | null => {
    if (state.get(id) === 2) return null;
    if (state.get(id) === 1) return path.slice(path.indexOf(id)).concat(id);
    state.set(id, 1);
    path.push(id);
    for (const d of edges.get(id) ?? []) {
      const loop = visit(d);
      if (loop) return loop;
    }
    path.pop();
    state.set(id, 2);
    return null;
  };
  for (const id of startAt ? [startAt, ...edges.keys()] : edges.keys()) {
    const loop = visit(id);
    if (loop) return loop;
  }
  return null;
}

async function assertDeps(c: PoolClient, projectId: string, taskId: string | null, deps: string[]) {
  if (deps.some((d) => !isUuid(d))) throw invalid({ dependsOn: "Choose tasks from this project." });
  if (taskId && deps.includes(taskId)) throw invalid({ dependsOn: "A task can't depend on itself." });
  const rows = (await c.query<{ id: string; depends_on: string[] }>(`select id, depends_on from portal.tasks where project_id=$1 and stage <> 'cancelled'`, [projectId])).rows;
  const ids = new Set(rows.map((r) => r.id));
  if (deps.some((d) => !ids.has(d))) throw invalid({ dependsOn: "Dependencies must be active tasks in the same project." });
  if (!taskId) return; // a new task has no dependants yet, so it can't close a loop
  const edges = new Map(rows.map((r) => [r.id, r.id === taskId ? deps : (r.depends_on ?? []).filter((d) => ids.has(d))]));
  const loop = findCycle(edges, taskId);
  if (loop) {
    const names = new Map((await c.query<{ id: string; title: string }>(`select id, title from portal.tasks where id = any($1::uuid[])`, [loop])).rows.map((r) => [r.id, r.title]));
    throw invalid({ dependsOn: `This would create a loop: ${loop.map((id) => names.get(id) ?? "task").join(" → ")}.` }, "Dependencies can't form a loop.");
  }
}

/* --------------------------------------------------------------------------------- projects */

export async function createProject(ctx: AccessCtx, input: { requestId: string; name: string; description?: string; period?: string | null; published?: boolean }) {
  requirePM(ctx);
  if (!input.name.trim()) throw invalid({ name: "Name the project." });
  if (input.period && !MONTH.test(input.period)) throw invalid({ period: "Use a month such as 2027-03." });
  return runCommand(ctx, "project.create", input.requestId, input, async (c) => {
    const r = await c.query<{ id: string; revision: number }>(
      `insert into portal.projects(tenant_id, account_id, name, description, period, published, pm_user_id, created_by) values ($1,$2,$3,$4,$5,$6,$7,$7) returning id, revision`,
      [ctx.tenantId, ctx.accountId, input.name.trim(), input.description?.trim() ?? "", input.period ?? null, !!input.published, ctx.user.id],
    );
    await ensureThread(c, ctx, { projectId: r.rows[0].id, anchorKind: "project", anchorId: r.rows[0].id, title: "Overall" });
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: r.rows[0].id, actorId: ctx.user.id, kind: "project.created", subjectKind: "project", subjectId: r.rows[0].id, summary: `Project created: ${input.name.trim()}` });
    return { id: r.rows[0].id, revision: r.rows[0].revision };
  });
}

export async function updateProject(ctx: AccessCtx, id: string, input: { requestId: string; expectedRevision: number; name?: string; description?: string; period?: string | null }) {
  requirePM(ctx);
  const p = await agencyProject(ctx, id);
  if (input.name !== undefined && !input.name.trim()) throw invalid({ name: "Name the project." });
  if (input.period && !MONTH.test(input.period)) throw invalid({ period: "Use a month such as 2027-03." });
  return runCommand(ctx, "project.update", input.requestId, { id, ...input }, async (c) => {
    const revision = await lockRevision(c, "portal.projects", p.id, input.expectedRevision);
    await c.query(`update portal.projects set name=coalesce($2,name), description=coalesce($3,description), period=case when $5 then $4 else period end where id=$1`,
      [p.id, input.name?.trim() ?? null, input.description?.trim() ?? null, input.period ?? null, input.period !== undefined]);
    return { id: p.id, revision };
  });
}

/* ------------------------------------------------------------------------------------ tasks */

export type TaskInput = {
  title?: string; body?: string; side?: "client" | "agency" | "external"; shared?: boolean; workstream?: string;
  ownerUserId?: string | null; plannedStart?: string | null; due?: string | null; durationMinutes?: number | null;
  dependsOn?: string[]; required?: boolean; stage?: (typeof TASK_STAGES)[number];
  /** Agency only, never sent to clients. */
  internalDue?: string | null; estimatedMinutes?: number | null;
};

/** Tell someone work is theirs. Agency people open it in the agency workspace, clients in their project. */
export async function noticeAssigned(c: PoolClient, ctx: AccessCtx, t: { id: string; title: string; projectId: string; side: string; shared: boolean; userId: string; revision: number }) {
  if (t.side === "client" && !t.shared) return; // the client can't see it yet
  await queueNotice(c, {
    tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [t.userId], excludeUserId: ctx.user.id, kind: "work.assigned", title: `New task for you: ${t.title}`,
    body: `${ctx.user.displayName} assigned you this task for ${ctx.accountName}.`, link: t.side === "client" ? `/w/${ctx.accountId}/projects/${t.projectId}?task=${t.id}` : `/agency/today?item=task:${t.id}`,
    eventKey: `task:${t.id}:owner:${t.userId}:${t.revision}`,
  });
}

function checkDates(start: Date | null, due: Date | null) {
  if (start && due && start > due) throw invalid({ plannedStart: "The start must be on or before the due date." });
}

export async function createTask(ctx: AccessCtx, projectId: string, input: TaskInput & { requestId: string; title: string; side: "client" | "agency" | "external" }) {
  requirePM(ctx);
  const p = await agencyProject(ctx, projectId);
  if (!input.title.trim()) throw invalid({ title: "Name the task." });
  const start = parseInstant(input.plannedStart, "plannedStart"), due = parseInstant(input.due, "due");
  checkDates(start, due);
  if (input.durationMinutes != null && (!Number.isInteger(input.durationMinutes) || input.durationMinutes < 0)) throw invalid({ durationMinutes: "Enter working minutes as a whole number." });
  const internal = parseInstant(input.internalDue, "internalDue");
  return runCommand(ctx, "task.create", input.requestId, { projectId, ...input }, (c) => addTask(c, ctx, p.id, input, { start, due, internal }));
}

/** Inserts a task, tells its owner and records it. The caller has checked who may do this. */
export async function addTask(c: PoolClient, ctx: AccessCtx, projectId: string, input: TaskInput & { title: string; side: "client" | "agency" | "external" }, at: { start: Date | null; due: Date | null; internal: Date | null }, sourceMessageId: string | null = null) {
    const p = { id: projectId }, { start, due, internal } = at;
    const owner = await assertOwner(c, ctx, input.ownerUserId, input.side);
    await assertDeps(c, p.id, null, input.dependsOn ?? []);
    const r = await c.query<{ id: string; revision: number }>(
      `insert into portal.tasks(tenant_id, account_id, project_id, title, body, workstream, side, shared, owner_user_id, owner_label, depends_on, duration_minutes,
                                planned_start, original_due, required, internal_due, estimated_minutes, source_message_id, sort_order)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,
               (select coalesce(max(sort_order), 0) + 1 from portal.tasks where project_id=$3)) returning id, revision`,
      [ctx.tenantId, ctx.accountId, p.id, input.title.trim(), input.body ?? "", input.workstream ?? "general", input.side, !!input.shared, input.ownerUserId ?? null,
        owner, input.dependsOn ?? [], input.durationMinutes ?? null, start, due, input.required ?? true, internal, input.estimatedMinutes ?? null, sourceMessageId],
    );
    if (input.ownerUserId) await noticeAssigned(c, ctx, { id: r.rows[0].id, title: input.title.trim(), projectId: p.id, side: input.side, shared: !!input.shared, userId: input.ownerUserId, revision: 1 });
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: p.id, actorId: ctx.user.id, kind: "task.created", subjectKind: "task", subjectId: r.rows[0].id, summary: `Task added: ${input.title.trim()}`, clientVisible: !!input.shared });
    return { id: r.rows[0].id, revision: r.rows[0].revision };
}

/**
 * Edit a task. Until the client can see a date it is the agency's to change. Once it is shared with them, or
 * agreed, it is a commitment: it moves only through a date proposal they accept. Every change is kept.
 */
export async function updateTask(ctx: AccessCtx, taskId: string, input: TaskInput & { requestId: string; expectedRevision: number }) {
  requireAgency(ctx);
  if (!isUuid(taskId)) throw notFound();
  const t = await one<{ id: string; project_id: string; side: string; title: string; planned_start: Date | null; original_due: Date | null; agreed_due: Date | null; internal_due: Date | null; stage: string; shared: boolean; published: boolean; owner_user_id: string | null }>(
    `select k.id, k.project_id, k.side, k.title, k.planned_start, k.original_due, k.agreed_due, k.internal_due, k.stage, k.shared, p.published, k.owner_user_id
       from portal.tasks k join portal.projects p on p.id=k.project_id where k.id=$1 and k.tenant_id=$2 and k.account_id=$3`,
    [taskId, ctx.tenantId, ctx.accountId],
  );
  if (!t) throw notFound();
  // Structure (dependencies, dates, owners) is the PM's; any agency member may move a task through its stages.
  const structural = ["title", "side", "ownerUserId", "plannedStart", "due", "durationMinutes", "dependsOn", "required", "shared", "internalDue", "estimatedMinutes"].some((k) => k in input);
  if (structural) requirePM(ctx);
  if (input.title !== undefined && !input.title.trim()) throw invalid({ title: "Name the task." });
  if (input.stage && !TASK_STAGES.includes(input.stage)) throw invalid({ stage: "Choose a stage." });
  const start = input.plannedStart === undefined ? t.planned_start : parseInstant(input.plannedStart, "plannedStart");
  const due = input.due === undefined ? t.original_due : parseInstant(input.due, "due");
  checkDates(start, due);
  const dueMoved = input.due !== undefined && due?.getTime() !== t.original_due?.getTime();
  if (dueMoved && t.agreed_due) throw conflict("This date was agreed with the client. Propose a new date from Schedule instead.");
  if (dueMoved && t.original_due && t.shared && t.published) throw conflict("The client can see this date, so it moves only when they agree. Propose a new date from Schedule instead.");
  const internal = input.internalDue === undefined ? t.internal_due : parseInstant(input.internalDue, "internalDue");
  return runCommand(ctx, "task.update", input.requestId, { taskId, ...input }, async (c) => {
    const revision = await lockRevision(c, "portal.tasks", t.id, input.expectedRevision);
    const side = input.side ?? t.side;
    const ownerLabel = input.ownerUserId === undefined ? undefined : await assertOwner(c, ctx, input.ownerUserId, side);
    if (input.dependsOn) await assertDeps(c, t.project_id, t.id, input.dependsOn);
    const at = now();
    const completing = input.stage === "complete" && t.stage !== "complete";
    await c.query(
      `update portal.tasks set
         title = coalesce($2, title), body = coalesce($3, body), side = coalesce($4, side), shared = coalesce($5, shared), workstream = coalesce($6, workstream),
         owner_user_id = case when $7 then $8::uuid else owner_user_id end, owner_label = case when $7 then $9 else owner_label end,
         planned_start = $10, original_due = $11, duration_minutes = case when $12 then $13::int else duration_minutes end,
         depends_on = coalesce($14::uuid[], depends_on), required = coalesce($15, required), stage = coalesce($16, stage),
         actual_at = case when $17 then $18::timestamptz when $16 is not null and $16 <> 'complete' then null else actual_at end,
         internal_due = $19, estimated_minutes = case when $20 then $21::int else estimated_minutes end,
         started_at = case when $16 = 'in_progress' then coalesce(started_at, $18::timestamptz) when $16 = 'planned' then null else started_at end
       where id = $1`,
      [t.id, input.title?.trim() ?? null, input.body ?? null, input.side ?? null, input.shared ?? null, input.workstream ?? null,
        input.ownerUserId !== undefined, input.ownerUserId ?? null, ownerLabel ?? null, start, due, input.durationMinutes !== undefined, input.durationMinutes ?? null,
        input.dependsOn ?? null, input.required ?? null, input.stage ?? null, completing, at, internal, input.estimatedMinutes !== undefined, input.estimatedMinutes ?? null],
    );
    const moves = [["original", t.original_due, due], ["internal", t.internal_due, internal]] as const;
    for (const [field, before, after] of moves) {
      if (before?.getTime() === after?.getTime()) continue;
      await c.query(`insert into portal.date_changes(tenant_id, account_id, task_id, field, before_at, after_at, changed_by, changed_at) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.tenantId, ctx.accountId, t.id, field, before, after, ctx.user.id, at]);
    }
    if (completing && side === "agency") await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: await stakeholders(c, ctx, "task", t.id), excludeUserId: ctx.user.id, kind: "work.done", title: `Done: ${t.title}`, body: `${ctx.user.displayName} finished this for ${ctx.accountName}.`, link: `/agency/schedule?client=${ctx.accountId}&task=${t.id}`, eventKey: `task:${t.id}:done:${revision}`, email: false });
    if (completing || input.stage === "cancelled") await settleDelays(c, ctx.accountId, `task:${t.id}:`, at, completing ? "Task completed" : "Task cancelled");
    if (input.ownerUserId && input.ownerUserId !== t.owner_user_id) await noticeAssigned(c, ctx, { id: t.id, title: input.title?.trim() ?? t.title, projectId: t.project_id, side, shared: input.shared ?? t.shared, userId: input.ownerUserId, revision });
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: t.project_id, actorId: ctx.user.id, kind: completing ? "task.completed" : "task.updated", subjectKind: "task", subjectId: t.id, summary: completing ? `Completed: ${t.title}` : `Task updated: ${input.title?.trim() ?? t.title}`, clientVisible: input.shared ?? t.shared });
    return { id: t.id, revision, completedAt: completing ? at.toISOString() : undefined };
  });
}

/** A client finishes a task that is theirs. Briefs, reviews and approvals finish by themselves when the client acts on them. */
export async function completeClientTask(ctx: AccessCtx, taskId: string, input: { requestId: string; done: boolean }) {
  requireClient(ctx);
  if (!isUuid(taskId)) throw notFound();
  const t = await one<{ id: string; title: string; project_id: string; stage: string; owner_user_id: string | null; linked: boolean }>(
    `select k.id, k.title, k.project_id, k.stage, k.owner_user_id,
            (exists (select 1 from portal.briefs b where b.task_id=k.id and b.closed_at is null) or exists (select 1 from portal.deliverables d where d.task_id=k.id and d.archived_at is null)) linked
       from portal.tasks k join portal.projects p on p.id=k.project_id
      where k.id=$1 and k.tenant_id=$2 and k.account_id=$3 and p.published and k.shared and k.side='client'`, [taskId, ctx.tenantId, ctx.accountId]);
  if (!t) throw notFound();
  if (t.linked) throw conflict("This finishes by itself when you submit the brief or decide the review.");
  if (t.owner_user_id && t.owner_user_id !== ctx.user.id) throw forbidden("Only the person this task is assigned to can finish it.");
  if (t.stage === "cancelled") throw conflict("This task was cancelled.");
  return runCommand(ctx, "task.client_done", input.requestId, { taskId, done: input.done }, async (c) => {
    const at = now();
    await c.query(`update portal.tasks set stage=$2, actual_at=$3, revision=revision+1 where id=$1`, [t.id, input.done ? "complete" : "in_progress", input.done ? at : null]);
    if (input.done) await settleDelays(c, ctx.accountId, `task:${t.id}:`, at, "Task completed");
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: t.project_id, actorId: ctx.user.id, kind: input.done ? "task.completed" : "task.reopened", subjectKind: "task", subjectId: t.id, summary: `${ctx.user.displayName} ${input.done ? "finished" : "reopened"}: ${t.title}` });
    return { id: t.id, done: input.done };
  });
}

/** Display order only. Dependencies and dates are untouched. */
export async function reorderTasks(ctx: AccessCtx, projectId: string, input: { requestId: string; expectedRevision: number; order: string[] }) {
  requirePM(ctx);
  const p = await agencyProject(ctx, projectId);
  return runCommand(ctx, "task.reorder", input.requestId, { projectId, order: input.order }, async (c) => {
    const revision = await lockRevision(c, "portal.projects", p.id, input.expectedRevision);
    const ids = (await c.query<{ id: string }>(`select id from portal.tasks where project_id=$1`, [p.id])).rows.map((r) => r.id);
    if (input.order.length !== ids.length || new Set(input.order).size !== ids.length || input.order.some((id) => !ids.includes(id))) throw invalid({ order: "List every task in this project once." });
    await c.query(`update portal.tasks t set sort_order = o.n from unnest($2::uuid[]) with ordinality as o(id, n) where t.id = o.id and t.project_id = $1`, [p.id, input.order]);
    return { id: p.id, revision };
  });
}

export async function planningView(ctx: AccessCtx, projectId: string) {
  const p = await agencyProject(ctx, projectId);
  const [tasks, people] = await Promise.all([
    q(`select k.id, k.title, k.side, k.stage, k.shared, k.workstream, k.owner_user_id, k.owner_label, k.depends_on, k.duration_minutes, k.planned_start, k.original_due,
              k.agreed_due, k.actual_at, k.required, k.sort_order, k.template_step, k.revision, k.internal_due, k.estimated_minutes
         from portal.tasks k where k.project_id=$1 order by k.sort_order nulls last, k.created_at`, [p.id]),
    q(`select u.id, u.display_name, m.role from portal.memberships m join portal.users u on u.id=m.user_id where m.account_id=$1 and m.active order by m.role, u.display_name`, [ctx.accountId]),
  ]);
  const acct = await one<{ timezone: string; settings: unknown }>(`select timezone, settings from portal.accounts where id=$1`, [ctx.accountId]);
  const wc = acct ? calendarFromSettings(acct.timezone, acct.settings) : null;
  return { project: p, tasks, people, dayMinutes: wc ? WORKDAY_MINUTES(wc) : 540 };
}

/** One request per brief, however many times the project is shared. */
export async function noticeBriefRequested(c: PoolClient, ctx: AccessCtx, b: { id: string; title: string; dueAt: Date | null }) {
  const people = (await c.query<{ user_id: string }>(`select user_id from portal.memberships where account_id=$1 and tenant_id=$2 and active and revoked_at is null and role like 'client_%'`, [ctx.accountId, ctx.tenantId])).rows.map((r) => r.user_id);
  await queueNotice(c, {
    tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: people, kind: "brief.requested", title: `Brief requested: ${b.title}`,
    body: b.dueAt ? `Due ${b.dueAt.toLocaleString("en-GB", { timeZone: ctx.timezone, dateStyle: "long", timeStyle: "short" })}.` : "Please add your inputs.",
    link: `/w/${ctx.accountId}/briefs/${b.id}`, eventKey: `brief:${b.id}:requested`,
  });
}

/* ------------------------------------------------------------------- recurring monthly campaign */

/**
 * Create one month of the recurring campaign from the 8-step template, in one transaction.
 * The same request ID returns the same project. A second campaign for the same month is refused unless
 * `additional` is set, which creates a separate project outside the monthly series.
 */
export async function createMonthlyCampaign(ctx: AccessCtx, input: { requestId: string; period: string; name?: string; additional?: boolean; published?: boolean; sourceBriefId?: string }, c0?: PoolClient) {
  requirePM(ctx);
  if (!MONTH.test(input.period)) throw invalid({ period: "Use a month such as 2027-03." });
  const run = async (c: PoolClient) => {
    if (!input.additional) {
      const existing = await c.query<{ id: string; name: string }>(`select id, name from portal.projects where account_id=$1 and series_key=$2 and period=$3`, [ctx.accountId, CAMPAIGN_SERIES, input.period]);
      if (existing.rows[0]) throw conflict(`${existing.rows[0].name} already covers ${input.period}. Open it, or create an additional project.`, { projectId: existing.rows[0].id });
    }
    const acct = (await c.query<{ timezone: string; settings: unknown }>(`select timezone, settings from portal.accounts where id=$1`, [ctx.accountId])).rows[0];
    const wc = calendarFromSettings(acct.timezone, acct.settings);
    const cal = wc ? ganttCalendar(wc) : WEEKDAYS;
    const { steps } = campaignPlan(input.period, cal.workdays.length ? cal : WEEKDAYS, await campaignRules(ctx.tenantId, c));
    const open = wc?.open ?? "09:00", close = wc?.close ?? "18:00", zone = acct.timezone;
    const at = (day: number, time: string) => new Date(Temporal.PlainDate.from(toIso(day)).toZonedDateTime({ timeZone: zone, plainTime: Temporal.PlainTime.from(time) }).epochMilliseconds);
    const label = Temporal.PlainYearMonth.from(input.period).toPlainDate({ day: 1 }).toLocaleString("en-GB", { month: "long", year: "numeric" });
    const name = input.name?.trim() || `${label} campaign${input.additional ? " (additional)" : ""}`;
    const pr = await c.query<{ id: string; revision: number }>(
      `insert into portal.projects(tenant_id, account_id, name, description, period, series_key, published, pm_user_id, created_by, template_key, source_brief_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10) returning id, revision`,
      [ctx.tenantId, ctx.accountId, name, `Monthly social media campaign for ${label}.`, input.period, input.additional ? null : CAMPAIGN_SERIES, !!input.published, ctx.user.id, CAMPAIGN_TEMPLATE, input.sourceBriefId ?? null],
    );
    const projectId = pr.rows[0].id;
    // Insert in template order, then remap template step ids to the new task ids for dependencies.
    const ids = new Map<string, string>();
    const dayMinutes = wc ? WORKDAY_MINUTES(wc) : 540;
    for (const [n, s] of steps.entries()) {
      const r = await c.query<{ id: string }>(
        `insert into portal.tasks(tenant_id, account_id, project_id, title, body, workstream, side, shared, depends_on, duration_minutes, planned_start, original_due, sort_order, template_step)
         values ($1,$2,$3,$4,$5,$6,$7,true,$8,$9,$10,$11,$12,$13) returning id`,
        [ctx.tenantId, ctx.accountId, projectId, s.title, s.description, s.responsibility, s.side, s.dependsOn.map((d) => ids.get(d)!), s.side === "client" ? null : s.days * dayMinutes,
          at(s.start, open), at(s.reconciledDate, close), n + 1, s.id],
      );
      ids.set(s.id, r.rows[0].id);
    }
    await ensureThread(c, ctx, { projectId, anchorKind: "project", anchorId: projectId, title: "Overall" });
    // Ask the client for the month's brief in the same step. When the usual date has already passed no due
    // date is set, so a campaign created late never counts as the client's delay; Intake asks the PM for one.
    let briefId: string | null = null;
    if (input.sourceBriefId) {
      // The accepted request already is this campaign's brief, so its step is done.
      await c.query(`update portal.briefs set task_id=$2 where id=$1`, [input.sourceBriefId, ids.get("brief")]);
      await c.query(`update portal.tasks set stage='complete', actual_at=coalesce((select complete_receipt_at from portal.briefs where id=$2), $3) where id=$1`, [ids.get("brief"), input.sourceBriefId, now()]);
    } else {
      const first = steps.find((s) => s.id === "brief")!;
      const due = at(first.reconciledDate, close);
      const open = due.getTime() > now().getTime();
      const b = await c.query<{ id: string }>(
        `insert into portal.briefs(tenant_id, account_id, project_id, kind, title, due_at, created_by, task_id) values ($1,$2,$3,'monthly',$4,$5,$6,$7) returning id`,
        [ctx.tenantId, ctx.accountId, projectId, `${label} brief`, open ? due : null, ctx.user.id, ids.get("brief")]);
      briefId = b.rows[0].id;
      if (input.published) await noticeBriefRequested(c, ctx, { id: briefId, title: `${label} brief`, dueAt: open ? due : null });
    }
    await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId, actorId: ctx.user.id, kind: "project.created", subjectKind: "project", subjectId: projectId, summary: `Campaign created from the monthly template: ${name}` });
    return { id: projectId, revision: pr.rows[0].revision, tasks: steps.length, briefId };
  };
  if (c0) return run(c0);
  try {
    return await runCommand(ctx, "campaign.create", input.requestId, input, run);
  } catch (e) {
    // Two different requests raced for the same month: the loser gets the same answer as a later duplicate.
    if ((e as { constraint?: string }).constraint === "projects_series_period_uq") {
      const won = await one<{ id: string; name: string }>(`select id, name from portal.projects where account_id=$1 and series_key=$2 and period=$3`, [ctx.accountId, CAMPAIGN_SERIES, input.period]);
      throw conflict(`${won?.name ?? "A campaign"} already covers ${input.period}. Open it, or create an additional project.`, { projectId: won?.id });
    }
    throw e;
  }
}
