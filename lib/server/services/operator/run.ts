import "server-only";
import { one, q, tx } from "../../db";
import { now } from "../../clock";
import { ApiError, conflict, invalid, notFound } from "../../errors";
import { isUuid, type AccessCtx } from "../../access";
import type { SessionUser } from "../../auth";
import { payloadHash, runCommand } from "../../commands";
import { accountPMs, logActivity, queueNotice } from "../../notify";
import { addWorkingMinutes, workingMinutesBetween } from "../../calendar";
import { completeClientTask, createTask, updateTask } from "../planning";
import { createMeeting, createReminder, proposeDate, updateMeeting, updateReminder } from "../collab";
import { assignFromMessage } from "../comments";
import { postMessage, threadForProject } from "../threads";
import { remindReviewer, updateCreative } from "../agency/production";
import { withdrawProposal } from "../agency/schedule";
import { actorFor, ctxOf, world, type Actor, type Row, type World } from "./world";
import { change, expand, followers, Unclear, view, type Args, type Field, type Intent, type Kind, type View } from "./plan";

type Status = "ready" | "done" | "failed" | "skipped" | "undone" | "stays";
type Result = Record<string, string | number | boolean | null>;
type StepRow = { n: number; account_id: string | null; kind: Kind; plan: { args: Args; view: View }; result: Result | null; status: Status; error: string | null };
type RunRow = { id: string; tenant_id: string; actor_id: string; account_id: string | null; source: "text" | "voice"; status: "proposed" | "running" | "done" | "partly" | "undone"; created_at: Date; executed_at: Date | null; undone_at: Date | null };
export type Step = View & { n: number; kind: Kind; parent: number | null; status: Status; error: string | null };
export type Plan = { id: string; status: RunRow["status"]; source: RunRow["source"]; at: string; seal: string; steps: Step[]; undoable: boolean };

/** These can be put back. A reminder, a private note or a request that was read can't be unread. */
const UNDO: Kind[] = ["status", "assign", "date", "task", "note", "reminder", "meeting"];
const stepsOf = (id: string) => q<StepRow>(`select n, account_id, kind, plan, result, status, error from portal.operator_steps where run_id=$1 order by n`, [id]);
const out = (r: RunRow, steps: StepRow[]): Plan => ({
  id: r.id, status: r.status, source: r.source, at: (r.executed_at ?? r.created_at).toISOString(), seal: payloadHash(steps.map((s) => [s.n, s.status, s.plan.args])),
  steps: steps.map((s) => ({ ...s.plan.view, n: s.n, kind: s.kind, parent: s.plan.args.parent, status: s.status, error: s.error })), undoable: ["done", "partly"].includes(r.status) && steps.some((s) => s.status === "done" && s.result && s.result.stays !== true),
});
/** A person only ever sees and runs their own requests. */
async function runFor(user: SessionUser, id: string) {
  const r = isUuid(id) ? await one<RunRow>(`select * from portal.operator_runs where id=$1 and actor_id=$2 and tenant_id=$3`, [id, user.id, user.tenantId]) : null;
  if (!r) throw notFound();
  return { r, actor: await actorFor(user, r.account_id) };
}
const save = (id: string, n: number, s: { args?: Args; view?: View; status?: Status; result?: Result | null; error?: string | null }) =>
  q(`update portal.operator_steps set plan=coalesce($3::jsonb, plan), status=coalesce($4, status), result=coalesce($5::jsonb, result), error=$6 where run_id=$1 and n=$2`, [id, n, s.args ? JSON.stringify({ args: s.args, view: s.view }) : null, s.status ?? null, s.result ? JSON.stringify(s.result) : null, s.error ?? null]);
const add = (id: string, n: number, args: Args, v: View) => q(`insert into portal.operator_steps(run_id, n, account_id, kind, plan, status) values ($1,$2,$3,$4,$5,$6)`, [id, n, args.accountId, args.kind, JSON.stringify({ args, view: v }), v.blocked ? "skipped" : "ready"]);

/** Keeps the plan. Nothing else has happened yet. */
export async function propose(actor: Actor, intents: Intent[], spoken: string, source: "text" | "voice"): Promise<Plan> {
  const w = await world(actor), steps = expand(w, intents, spoken);
  const id = (await one<{ id: string }>(`insert into portal.operator_runs(tenant_id, actor_id, account_id, source, created_at) values ($1,$2,$3,$4,$5) returning id`, [actor.tenantId, actor.user.id, actor.here?.accountId ?? null, source, now()]))!.id;
  for (const [n, a] of steps.entries()) await add(id, n, a, view(w, a));
  return plan(actor.user, id);
}
export async function plan(user: SessionUser, id: string) { const { r } = await runFor(user, id); return out(r, await stepsOf(id)); }

/** Leaves a step out, brings it back, or changes one thing on it. */
export async function editStep(user: SessionUser, id: string, n: number, input: { skip?: boolean; field?: Field; value?: string }) {
  const { r, actor } = await runFor(user, id);
  if (r.status !== "proposed") throw conflict("This has already run.");
  const steps = await stepsOf(id), s = steps.find((x) => x.n === n);
  if (!s) throw notFound();
  const kids = steps.filter((x) => x.plan.args.parent === n);
  if (input.skip !== undefined) {
    if (!input.skip && s.plan.view.blocked) throw conflict(s.plan.view.blocked);
    // Dates that follow this one have no reason to move without it.
    for (const x of input.skip ? [s, ...kids] : [s]) await save(id, x.n, { status: input.skip ? "skipped" : "ready" });
  } else if (input.field && input.value !== undefined) {
    const w = await world(actor);
    let args: Args;
    try { args = change(w, s.plan.args, input.field, input.value); } catch (e) { if (e instanceof Unclear) throw invalid({ [input.field]: e.message }); throw e; }
    const v = view(w, args);
    await save(id, n, { args, view: v, status: v.blocked ? "skipped" : "ready" });
    if (args.kind === "date" && args.parent === null && ["at", "record"].includes(input.field)) {
      await q(`delete from portal.operator_steps where run_id=$1 and (plan->'args'->>'parent')::int = $2`, [id, n]);
      const base = w.row(args.record), left = await stepsOf(id);
      let next = Math.max(...left.map((x) => x.n)) + 1;
      if (base && args.at) for (const a of followers(w, base, new Date(args.at), n, new Set(left.map((x) => x.plan.args.record)))) await add(id, next++, a, view(w, a));
    }
  } else throw invalid({ field: "Choose what to change." });
  return plan(user, id);
}

const wording = (e: unknown) => (e instanceof ApiError ? (Object.values((e as { fieldErrors?: Record<string, string> }).fieldErrors ?? {})[0] ?? e.message) : "This didn't go through. Try it on its own page.");

/** Runs what is on the card, one step at a time. A step that fails doesn't stop the others. */
export async function execute(user: SessionUser, id: string, seal: string) {
  const { r, actor } = await runFor(user, id);
  const steps = await stepsOf(id), before = out(r, steps);
  if (["done", "partly", "undone"].includes(r.status)) return before; // a second press shows the result of the first
  if (r.status === "proposed" && seal !== before.seal) throw conflict("The plan changed since you last looked. Check it once more.");
  const w = await world(actor), ready = steps.filter((s) => s.status === "ready");
  if (!ready.length) throw invalid({ steps: "Nothing is left to do." });
  if (r.status === "proposed" && ready.some((s) => s.plan.view.edits.some((e) => e.needed))) throw invalid({ steps: "Answer the open questions first, or leave those steps out." });
  // Only one request gets to run it. A run cut off halfway can be picked up again after a minute; finished steps don't repeat.
  const won = await q(`update portal.operator_runs set status='running', executed_at=$2 where id=$1 and (status='proposed' or (status='running' and executed_at < $2::timestamptz - interval '1 minute')) returning id`, [id, now()]);
  if (!won.length) throw conflict("This is already running.");
  const revisions = new Map<string, number>(), failed = new Set(steps.filter((s) => s.status !== "ready" && s.status !== "done").map((s) => s.n));
  for (const s of ready) {
    const a = s.plan.args;
    try {
      if (a.parent !== null && failed.has(a.parent)) throw conflict("The date this follows didn't move, so this stayed.");
      const fresh = view(w, a);
      if (fresh.blocked) throw conflict(fresh.blocked);
      const result = await run(w, a, `op-${id}-${s.n}`, revisions);
      // A new task has a page of its own from now on.
      const link = a.kind === "task" && actor.agency && result.task ? `/agency/schedule?client=${a.accountId}&task=${result.task}` : null;
      await save(id, s.n, { status: "done", result, ...(link ? { args: a, view: { ...s.plan.view, link } } : {}) });
    } catch (e) {
      if (!(e instanceof ApiError)) console.warn(`[portal] operator step failed kind=${a.kind}`);
      failed.add(s.n);
      await save(id, s.n, { status: "failed", error: wording(e) });
    }
  }
  await q(`update portal.operator_runs set status=$2 where id=$1`, [id, ready.some((s) => failed.has(s.n)) ? "partly" : "done"]);
  return plan(user, id);
}

const iso = (d: Date | null) => d?.toISOString() ?? null;
async function run(w: World, a: Args, requestId: string, revisions: Map<string, number>): Promise<Result> {
  const ctx = ctxOf(w.actor, a.accountId), r = w.row(a.record), rev = r ? (revisions.get(r.key) ?? r.revision) : 0, keep = (n: number) => { if (r) revisions.set(r.key, n); return n; };
  switch (a.kind) {
    case "status": {
      if (!ctx.isAgency) { await completeClientTask(ctx, r!.id, { requestId, done: a.status === "complete" }); return { from: r!.stage }; }
      const x = await updateTask(ctx, r!.id, { requestId, expectedRevision: rev, stage: a.status as never });
      return { from: r!.stage, revision: keep(x.revision) };
    }
    case "assign": {
      if (r!.kind === "creative") { await updateCreative(ctx, r!.id, { requestId, ownerUserId: a.person }); return { from: r!.ownerId, to: a.person }; }
      return { from: r!.ownerId, to: a.person, revision: keep((await updateTask(ctx, r!.id, { requestId, expectedRevision: rev, ownerUserId: a.person })).revision) };
    }
    case "date": return moveDate(w, ctx, a, r!, requestId, rev, keep);
    case "nudge": await remindReviewer(ctx, r!.id, { requestId }); return { stays: true };
    case "task": {
      const side = w.people(ctx.accountId).find((p) => p.id === a.person)?.side === "client" ? "client" : "agency";
      if (ctx.isPM) {
        const t = await createTask(ctx, a.projectId!, { requestId, title: a.title, body: a.text || undefined, side, ownerUserId: a.person, shared: side === "client", workstream: "general", required: false, ...(side === "client" ? { due: a.at } : { internalDue: a.at }) });
        return { task: t.id, revision: t.revision };
      }
      // Without the right to add tasks, the request is written in the project chat and made from there, as a person would.
      const m = await say(ctx, a.projectId!, `Could you do this: ${a.title}${a.text ? `\n${a.text}` : ""}`, `${requestId}-m`);
      const t = await assignFromMessage(ctx, m, { requestId: `${requestId}-t`, title: a.title, note: a.text || undefined, side: ctx.isAgency || !a.person ? "agency" : "client", ownerUserId: a.person, due: a.at, shared: false });
      return { task: t.id, message: m, stays: true };
    }
    case "note": {
      const rows = a.records.flatMap((k) => w.row(k) ?? []);
      if (a.where === "chat" || !ctx.isAgency) return { message: await say(ctx, a.projectId!, `${rows.length ? `${rows.map((x) => x.title).join(", ")}: ` : ""}${a.text}`, requestId) };
      await privateNote(ctx, a, rows, requestId);
      return { stays: true };
    }
    case "reminder": return { reminder: (await createReminder(ctx, { requestId, title: a.title, remindAt: a.at! })).id };
    case "meeting": return { meeting: (await createMeeting(ctx, { requestId, title: a.title, startsAt: a.at!, durationMinutes: a.minutes, location: "", agenda: a.text, projectId: null, attendeeIds: a.people })).id };
  }
}

/** The client's date only ever moves by asking them. An internal date moves at once, and an unshared start moves along with it. */
async function moveDate(w: World, ctx: AccessCtx, a: Args, r: Row, requestId: string, rev: number, keep: (n: number) => number): Promise<Result> {
  const to = new Date(a.at!), client = r.agreed ?? r.original;
  if (r.kind === "creative") { await updateCreative(ctx, r.id, { requestId, internalDue: iso(to) }); return { internal: iso(r.internal), to: iso(to) }; }
  if (r.shared && client && a.which === "client") return { proposal: (await proposeDate(ctx, r.id, { requestId, proposedDue: iso(to)!, reason: a.text || "Our plan for this work changed." })).id };
  const cal = w.calendar(ctx.accountId), before = { start: iso(r.start), due: iso(r.original), internal: iso(r.internal) }, was = client ?? r.internal;
  if (r.shared) return { ...before, only: "internal", revision: keep((await updateTask(ctx, r.id, { requestId, expectedRevision: rev, internalDue: iso(to) })).revision) };
  // One minute over and back again: a start that lands on closing time belongs to the next morning.
  const later = was && to > was && cal ? workingMinutesBetween(was, to, cal) : 0, shift = (d: Date) => (later && cal ? new Date(addWorkingMinutes(d, later + 1, cal).getTime() - 60_000) : was ? new Date(Math.min(to.getTime(), d.getTime() + to.getTime() - was.getTime())) : d);
  const patch = { ...(r.original || !r.internal ? { due: iso(to) } : {}), ...(r.internal ? { internalDue: iso(r.original ? shift(r.internal) : to) } : {}), ...(r.start ? { plannedStart: iso(shift(r.start)) } : {}) };
  return { ...before, revision: keep((await updateTask(ctx, r.id, { requestId, expectedRevision: rev, ...patch })).revision) };
}

async function say(ctx: AccessCtx, projectId: string, body: string, requestId: string) {
  const p = await one<{ name: string }>(`select name from portal.projects where id=$1 and account_id=$2 and tenant_id=$3 and ($4 or published)`, [projectId, ctx.accountId, ctx.tenantId, ctx.isAgency]);
  if (!p) throw notFound();
  const t = await tx((c) => threadForProject(ctx, c, projectId, p.name));
  const m = (await postMessage(ctx, t.id, { requestId, body: body.slice(0, 5000), mentions: [], parentId: null })) as { id: string };
  return m.id;
}
async function privateNote(ctx: AccessCtx, a: Args, rows: Row[], requestId: string) {
  await runCommand(ctx, "work.note", requestId, { records: a.records, text: a.text }, async (c) => {
    const what = rows.length === 1 ? rows[0].title : `${rows.length} pieces of work`;
    await queueNotice(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, userIds: [...rows.flatMap((r) => r.ownerId ?? []), ...(await accountPMs(c, ctx.accountId, ctx.tenantId))], excludeUserId: ctx.user.id, kind: "work.note", title: `${ctx.user.displayName} on ${what}`, body: `${a.text}${rows.length > 1 ? `\n\n${rows.map((r) => `- ${r.title}`).join("\n")}` : ""}`, link: `/agency/schedule?client=${ctx.accountId}`, eventKey: `note:${requestId}`, email: false });
    for (const r of rows) await logActivity(c, { tenantId: ctx.tenantId, accountId: ctx.accountId, projectId: r.projectId, actorId: ctx.user.id, kind: "work.note", subjectKind: r.kind === "task" ? "task" : "deliverable", subjectId: r.id, summary: `Note on ${r.title}: ${a.text}`.slice(0, 500), clientVisible: false });
    return { ok: true };
  });
}

/** Puts back every step nobody has touched since. The rest is listed with the reason. */
export async function undo(user: SessionUser, id: string) {
  const { r, actor } = await runFor(user, id);
  if (r.status === "undone") return plan(user, id);
  if (!["done", "partly"].includes(r.status)) throw conflict("There is nothing to undo.");
  if (!(await q(`update portal.operator_runs set status='undone', undone_at=$2 where id=$1 and status in ('done','partly') returning id`, [id, now()])).length) throw conflict("This was already undone.");
  const steps = (await stepsOf(id)).filter((s) => s.status === "done").reverse(), revisions = new Map<string, number>();
  for (const s of steps) {
    try {
      if (!UNDO.includes(s.kind) || !s.result || s.result.stays === true) throw conflict(s.kind === "nudge" ? "The reminder was already sent." : s.kind === "task" ? "Your request was already sent." : "People have already been told.");
      await revert(actor, s, `undo-${id}-${s.n}`, revisions);
      await save(id, s.n, { status: "undone" });
    } catch (e) {
      if (!(e instanceof ApiError)) console.warn(`[portal] operator undo failed kind=${s.kind}`);
      await save(id, s.n, { status: "stays", error: e instanceof ApiError && e.status === 409 && /changed by someone/.test(e.message) ? "Someone changed this since, so it stays as it is." : wording(e) });
    }
  }
  return plan(user, id);
}

async function revert(actor: Actor, s: StepRow, requestId: string, revisions: Map<string, number>) {
  const a = s.plan.args, x = s.result!, ctx = ctxOf(actor, a.accountId), id = a.record?.split(":")[1] ?? "", text = (k: string) => (x[k] as string | null) ?? null;
  // Several steps of one run may have changed the same task: each is undone from where the previous undo left it.
  const patch = async (fields: object) => { const last = revisions.get(id) ?? (x.revision as number), t = await updateTask(ctx, id, { requestId, expectedRevision: last, ...fields }); revisions.set(id, t.revision); };
  if (s.kind === "status") return ctx.isAgency ? patch({ stage: x.from }) : completeClientTask(ctx, id, { requestId, done: x.from === "complete" });
  if (s.kind === "assign" && a.record?.startsWith("task:")) return patch({ ownerUserId: x.from });
  if (s.kind === "date" && x.proposal) return withdrawProposal(ctx, text("proposal")!, { requestId });
  if (s.kind === "date" && a.record?.startsWith("task:")) return patch(x.only ? { internalDue: x.internal } : { due: x.due, plannedStart: x.start, internalDue: x.internal });
  if (s.kind === "assign" || s.kind === "date") {
    const d = await one<{ owner: string | null; internal: Date | null }>(`select owner_user_id "owner", internal_due internal from portal.deliverables where id=$1 and account_id=$2`, [id, ctx.accountId]);
    if (!d || (s.kind === "assign" ? d.owner !== x.to : iso(d.internal) !== x.to)) throw conflict("Someone changed this since, so it stays as it is.");
    return updateCreative(ctx, id, { requestId, ...(s.kind === "assign" ? { ownerUserId: text("from") } : { internalDue: text("internal") }) });
  }
  if (s.kind === "task") { const t = await one<{ revision: number }>(`select revision from portal.tasks where id=$1 and account_id=$2`, [x.task, ctx.accountId]); if (t?.revision !== x.revision) throw conflict("Someone changed this since, so it stays as it is."); return updateTask(ctx, text("task")!, { requestId, expectedRevision: x.revision as number, stage: "cancelled" }); }
  if (s.kind === "note") {
    const m = await one<{ id: string }>(`update portal.messages m set removed_at=$3 where id=$1 and author_id=$2 and removed_at is null and not exists (select 1 from portal.messages r where r.parent_id=m.id and r.removed_at is null) and not exists (select 1 from portal.tasks k where k.source_message_id=m.id and k.stage<>'cancelled') returning id`, [x.message, ctx.user.id, now()]);
    if (!m) throw conflict("Someone already answered this, so it stays.");
    return m;
  }
  if (s.kind === "reminder") return updateReminder(ctx, text("reminder")!, { requestId, done: true });
  const m = await one<{ revision: number }>(`select revision from portal.meetings where id=$1 and account_id=$2 and status='scheduled'`, [x.meeting, ctx.accountId]);
  if (!m) throw conflict("This meeting was already changed.");
  return updateMeeting(ctx, text("meeting")!, { requestId, expectedRevision: m.revision, status: "cancelled" });
}

/** The last things this person had the assistant do, newest first. */
export async function recent(user: SessionUser, clientId?: string | null) {
  const runs = await q<RunRow>(`select r.* from portal.operator_runs r where r.actor_id=$1 and r.tenant_id=$2 and r.status in ('done','partly','undone') and ($3::uuid is null or r.account_id=$3 or exists (select 1 from portal.operator_steps s where s.run_id=r.id and s.account_id=$3)) order by r.executed_at desc limit 8`, [user.id, user.tenantId, clientId && isUuid(clientId) ? clientId : null]);
  return Promise.all(runs.map(async (r) => out(r, await stepsOf(r.id))));
}
