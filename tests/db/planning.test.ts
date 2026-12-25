import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "@/lib/server/db";
import { setFakeNow } from "@/lib/server/clock";
import { ApiError } from "@/lib/server/errors";
import { createBrief, getBrief, listBriefs, reviewBrief, submitBrief } from "@/lib/server/services/briefs";
import { decideDate, proposeDate } from "@/lib/server/services/collab";
import { createMonthlyCampaign, createProject, createTask, findCycle, planningView, reorderTasks, updateTask } from "@/lib/server/services/planning";
import { listProjects, pendingActions, timeline } from "@/lib/server/services/workspace";
import { closePool, dropWorld, ist, makeWorld, rid } from "./fixture";

type World = Awaited<ReturnType<typeof makeWorld>>;
let w: World;
const status = async (p: Promise<unknown>) => {
  try { await p; return 200; } catch (e) { if (e instanceof ApiError) return e.status; throw e; }
};
const ONE_OFF = { title: "Diwali landing page", type: "website", description: "A landing page for the Diwali sale.", deliverables: "1 landing page, 3 banners", priority: "high" };

beforeAll(async () => { w = await makeWorld(); setFakeNow(ist("2026-12-18T10:00:00")); });
afterAll(async () => { await dropWorld(w); await closePool(); });

describe("Stage B: one-off request → accepted → project, tasks, dates, dependencies, completion", () => {
  let briefId = "", projectId = "";

  it("a client starts a request without a project; it is visible to the account and the agency", async () => {
    const client = await w.ctx("aContrib", w.A), pm = await w.ctx("pm", w.A), other = await w.ctx("bClient", w.B);
    briefId = (await createBrief(client, { requestId: rid(), kind: "one_off", title: "Diwali landing page" })).id;
    expect((await listBriefs(client)).map(b => b.id)).toContain(briefId);
    expect((await listBriefs(pm)).find(b => b.id === briefId)?.project_id).toBeNull();
    expect(await status(getBrief(other, briefId))).toBe(404);
    expect(await status(createBrief(client, { requestId: rid(), kind: "monthly", title: "x" }))).toBe(422);
  });

  it("the agency asks for clarification, the client answers, the client can't accept their own brief", async () => {
    const client = await w.ctx("aContrib", w.A), pm = await w.ctx("pm", w.A);
    let b = await getBrief(client, briefId);
    await submitBrief(client, briefId, { requestId: rid(), expectedRevision: b.revision, mode: "complete", fields: ONE_OFF, fileIds: [] });
    b = await getBrief(pm, briefId);
    await reviewBrief(pm, briefId, { requestId: rid(), expectedRevision: b.revision, outcome: "clarification_requested", acceptedFields: [], requestedFields: ["deliverables"], reason: "Which banner sizes?", inputDueAt: ist("2026-12-21T18:00:00").toISOString() });
    expect((await pendingActions(client)).some(a => a.id === briefId)).toBe(true);
    b = await getBrief(client, briefId);
    await submitBrief(client, briefId, { requestId: rid(), expectedRevision: b.revision, mode: "complete", fields: { ...ONE_OFF, deliverables: "1 landing page, 3 banners (1080x1080)" }, fileIds: [] });
    b = await getBrief(client, briefId);
    expect(await status(reviewBrief(client, briefId, { requestId: rid(), expectedRevision: b.revision, outcome: "accepted", acceptedFields: [], requestedFields: [] }))).toBe(403);
  });

  it("acceptance requires a project, creates exactly one even when retried, and links the brief", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aContrib", w.A);
    const b = await getBrief(pm, briefId);
    expect(await status(reviewBrief(pm, briefId, { requestId: rid(), expectedRevision: b.revision, outcome: "accepted", acceptedFields: [], requestedFields: [] }))).toBe(422);
    const reqId = rid();
    const input = { requestId: reqId, expectedRevision: b.revision, outcome: "accepted" as const, acceptedFields: [], requestedFields: [], project: { mode: "create" as const, template: "blank" as const, name: "Diwali landing page" } };
    const r1 = await reviewBrief(pm, briefId, input);
    const r2 = await reviewBrief(pm, briefId, input); // network retry, same request
    expect(r2.projectId).toBe(r1.projectId);
    expect(await status(reviewBrief(pm, briefId, { ...input, requestId: rid() }))).toBe(409); // a second accept has nothing to review
    expect((await q(`select id from portal.projects where source_brief_id=$1`, [briefId])).length).toBe(1);
    projectId = r1.projectId!;
    expect((await getBrief(client, briefId))).toMatchObject({ status: "accepted", project_id: projectId });
    expect((await listProjects(client)).some(p => p.id === projectId)).toBe(true);
  });

  it("the PM adds tasks with owners, dates and dependencies; cross-workspace owners, bad dates and loops are rejected", async () => {
    const pm = await w.ctx("pm", w.A), staff = await w.ctx("staff", w.A);
    const mk = (title: string, extra: Record<string, unknown> = {}) => createTask(pm, projectId, { requestId: rid(), title, side: "agency", shared: true, durationMinutes: 540, ...extra });
    const design = await mk("Design landing page", { ownerUserId: w.users.staff.id, plannedStart: ist("2026-12-21T09:00:00").toISOString(), due: ist("2026-12-23T18:00:00").toISOString() });
    const copy = await createTask(pm, projectId, { requestId: rid(), title: "Approve copy", side: "client", shared: true, ownerUserId: w.users.aApprover.id, due: ist("2026-12-22T18:00:00").toISOString() });
    const build = await mk("Build and publish", { dependsOn: [design.id, copy.id], due: ist("2026-12-28T18:00:00").toISOString() });
    expect(await status(mk("Cross-workspace owner", { ownerUserId: w.users.bClient.id }))).toBe(422);
    expect(await status(mk("Other tenant owner", { ownerUserId: w.users.cClient.id }))).toBe(422);
    expect(await status(mk("Client owns agency task", { ownerUserId: w.users.aApprover.id }))).toBe(422);
    expect(await status(mk("Backwards", { plannedStart: ist("2026-12-24T09:00:00").toISOString(), due: ist("2026-12-23T18:00:00").toISOString() }))).toBe(422);
    expect(await status(mk("Foreign dependency", { dependsOn: [(await q<{ id: string }>(`select id from portal.tasks where project_id=$1 limit 1`, [w.pA]))[0].id] }))).toBe(422);
    expect(await status(createTask(staff, projectId, { requestId: rid(), title: "Staff can't add structure", side: "agency" }))).toBe(403);
    // design → build already; making design depend on build closes a loop.
    const view = await planningView(pm, projectId);
    const d = view.tasks.find(t => t.id === design.id)!;
    const loop = await updateTask(pm, design.id, { requestId: rid(), expectedRevision: d.revision, dependsOn: [build.id] }).catch(e => e);
    expect(loop).toBeInstanceOf(ApiError);
    expect(loop.fieldErrors.dependsOn).toMatch(/Design landing page → Build and publish → Design landing page/);
    expect(findCycle(new Map([["a", ["b"]], ["b", ["c"]], ["c", []]]))).toBeNull();
  });

  it("reordering changes the display order only; dependencies and dates stay", async () => {
    const pm = await w.ctx("pm", w.A);
    const before = await planningView(pm, projectId);
    const order = before.tasks.map(t => t.id).reverse();
    await reorderTasks(pm, projectId, { requestId: rid(), expectedRevision: before.project.revision, order });
    const after = await planningView(pm, projectId);
    expect(after.tasks.map(t => t.id)).toEqual(order);
    for (const t of after.tasks) {
      const was = before.tasks.find(x => x.id === t.id)!;
      expect([t.depends_on, t.original_due]).toEqual([was.depends_on, was.original_due]);
    }
    expect(await status(reorderTasks(pm, projectId, { requestId: rid(), expectedRevision: before.project.revision, order }))).toBe(409);
    expect(await status(reorderTasks(pm, projectId, { requestId: rid(), expectedRevision: after.project.revision, order: order.slice(1) }))).toBe(422);
  });

  it("edits and completion show in the timeline (Gantt) and the client's Inbox after refresh; stale edits conflict", async () => {
    const pm = await w.ctx("pm", w.A), staff = await w.ctx("staff", w.A), client = await w.ctx("aApprover", w.A);
    const view = await planningView(pm, projectId);
    const design = view.tasks.find(t => t.title === "Design landing page")!;
    // The client can see this date, so the PM proposes a new one and only the client's yes moves it.
    const due = ist("2026-12-24T18:00:00");
    expect(await status(updateTask(pm, design.id, { requestId: rid(), expectedRevision: design.revision, due: due.toISOString() }))).toBe(409);
    const proposal = await proposeDate(pm, design.id, { requestId: rid(), proposedDue: due.toISOString(), reason: "Copy arrives later" });
    expect((await timeline(client, projectId)).tasks.find(t => t.id === design.id)?.agreed).toBeNull();
    await decideDate(client, proposal.id, { requestId: rid(), expectedRevision: 1, outcome: "accepted", note: "" });
    const moved = await updateTask(pm, design.id, { requestId: rid(), expectedRevision: design.revision + 1, title: "Design landing page" });
    expect(await status(updateTask(pm, design.id, { requestId: rid(), expectedRevision: design.revision, title: "stale" }))).toBe(409);
    const tl = await timeline(client, projectId);
    const shown = tl.tasks.find(t => t.id === design.id)!;
    expect([shown.agreed, shown.original]).toEqual([due, design.original_due]);
    expect(tl.tasks.find(t => t.title === "Build and publish")?.dependsOn.length).toBe(2);
    expect(tl.problem).toBeNull();
    // Staff can move stages but not dates.
    expect(await status(updateTask(staff, design.id, { requestId: rid(), expectedRevision: moved.revision, due: null }))).toBe(403);
    setFakeNow(ist("2026-12-23T16:00:00"));
    const done = await updateTask(staff, design.id, { requestId: rid(), expectedRevision: moved.revision, stage: "complete" });
    expect(done.completedAt).toBe(ist("2026-12-23T16:00:00").toISOString());
    expect((await timeline(client, projectId)).tasks.find(t => t.id === design.id)?.actual).toEqual(ist("2026-12-23T16:00:00"));
    const proj = (await listProjects(client)).find(p => p.id === projectId)!;
    expect([proj.task_done, proj.task_total]).toEqual([1, 3]);
  });
});

describe("Stage B: recurring monthly campaign from the 8-step template", () => {
  it("creates one project with 8 dependent tasks in one transaction; duplicates are refused unless additional", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    const reqId = rid();
    const r = await createMonthlyCampaign(pm, { requestId: reqId, period: "2027-03", published: true });
    expect(r.tasks).toBe(8);
    expect((await createMonthlyCampaign(pm, { requestId: reqId, period: "2027-03", published: true })).id).toBe(r.id);
    const dup = await createMonthlyCampaign(pm, { requestId: rid(), period: "2027-03" }).catch(e => e);
    expect(dup).toMatchObject({ status: 409 });
    expect(dup.extra.projectId).toBe(r.id);
    const extra = await createMonthlyCampaign(pm, { requestId: rid(), period: "2027-03", additional: true, name: "March influencer push" });
    expect(extra.id).not.toBe(r.id);
    const tasks = (await planningView(pm, r.id)).tasks;
    expect(tasks.map(t => t.template_step)).toEqual(["brief", "concepts", "feedback", "production", "review", "revisions", "approval", "rollout"]);
    const byStep = new Map(tasks.map(t => [t.template_step, t]));
    expect(byStep.get("concepts")!.depends_on).toEqual([byStep.get("brief")!.id]);
    expect(byStep.get("rollout")!.depends_on).toEqual([byStep.get("approval")!.id]);
    expect(new Set(tasks.flatMap(t => t.depends_on)).size).toBe(7);
    // Rollout falls on 1 March in the account time zone; dependencies never point outside the project.
    expect(byStep.get("rollout")!.original_due.toISOString()).toBe(ist("2027-03-01T18:00:00").toISOString());
    const tl = await timeline(client, r.id);
    expect(tl.tasks.length).toBe(8);
    expect(tl.problem).toBeNull();
    expect(await status(createMonthlyCampaign(client, { requestId: rid(), period: "2027-04" }))).toBe(403);
    expect(await status(createProject(await w.ctx("staff", w.A), { requestId: rid(), name: "x" }))).toBe(403);
  });
});
