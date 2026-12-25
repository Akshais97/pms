// F3, F4, F9 and F11: speech or text becomes a plan the person checks, runs and can undo. The model is a stand-in here.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "@/lib/server/db";
import { setFakeNow } from "@/lib/server/clock";
import { ApiError } from "@/lib/server/errors";
import { converse, listen } from "@/lib/server/services/assistant";
import { actorFor } from "@/lib/server/services/operator/world";
import { editStep, execute, plan, recent, undo, type Plan } from "@/lib/server/services/operator/run";
import type { Intent } from "@/lib/server/services/operator/plan";
import { closePool, dropWorld, ist, makeWorld, rid } from "./fixture";

let w: Awaited<ReturnType<typeof makeWorld>>;
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof ApiError ? e.status : Promise.reject(e)));
type Find = NonNullable<Intent["find"]>;
const find = (o: Partial<Find>): Find => ({ words: null, client: null, project: null, owner: null, type: null, state: null, every: false, ...o });
const want = (action: Intent["action"], o: Partial<Intent> = {}): Intent => ({ action, find: null, status: null, person: null, least_busy_in: null, when: null, title: null, text: null, people: null, minutes: null, ...o });
const call = (name: string, args: unknown) => ({ output: [{ type: "function_call", name, call_id: rid(), arguments: JSON.stringify(args) }], output_text: "" });
/** Answers each round with the next item. */
const model = (...rounds: unknown[]) => { const seen: { input: unknown; instructions: string; tools: { name: string }[] }[] = []; return { seen, client: { responses: { create: async (b: never) => { seen.push(structuredClone(b)); return rounds[seen.length - 1]; } } } as never }; };
const who = (name: string, client?: string) => actorFor(w.users[name] as never, client);
const ask = async (name: string, client: string | undefined, text: string, ...changes: Intent[]) => converse(await who(name, client), { text, source: "voice" }, model(call("propose_changes", { changes })).client);
const go = async (name: string, client: string | undefined, text: string, ...changes: Intent[]) => { const r = await ask(name, client, text, ...changes); if (!r.plan) throw new Error(r.text); return r.plan; };
const task = async (title: string, o: { owner?: string; account?: string; project?: string; due?: string; internal?: string; shared?: boolean; side?: string; type?: string; start?: string; deps?: string[]; minutes?: number } = {}) => (await q(`insert into portal.tasks(tenant_id, account_id, project_id, title, side, stage, shared, workstream, owner_user_id, original_due, internal_due, planned_start, depends_on, estimated_minutes) values ($1,$2,$3,$4,$5,'planned',$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
  [w.t1, o.account ?? w.A, o.project ?? w.pA, title, o.side ?? "agency", o.shared ?? false, o.type ?? "general", o.owner ? w.users[o.owner].id : null, o.due ? ist(o.due) : null, o.internal ? ist(o.internal) : null, o.start ? ist(o.start) : null, o.deps ?? [], o.minutes ?? null]))[0].id as string;
const row = async (id: string) => (await q(`select title, stage, owner_user_id "owner", original_due due, internal_due internal, agreed_due agreed, planned_start "start", revision from portal.tasks where id=$1`, [id]))[0];
const run = (name: string, p: Plan) => execute(w.users[name] as never, p.id, p.seal);
const user = (name: string) => w.users[name] as never;

beforeAll(async () => {
  w = await makeWorld(); setFakeNow(ist("2027-01-06T11:00:00")); // a Wednesday
  await q(`update portal.accounts set name=case id when $1 then 'Client A' else 'Client B' end where id in ($1,$2)`, [w.A, w.B]);
  await q(`update portal.users set display_name=case id when $1 then 'Priya Sharma' when $2 then 'Rahul Verma' else display_name end, job_title=case id when $1 then 'Ads lead' else 'Ads specialist' end where id in ($1,$2)`, [w.users.pm.id, w.users.staff.id]);
});
afterAll(async () => { await dropWorld(w); await closePool(); });

describe("the call from the requirements: approved, a new task and a date", () => {
  let p: Plan, launch: string, ads: string;
  it("becomes one card and changes nothing yet", async () => {
    launch = await task("Meta launch", { owner: "staff", due: "2027-01-07T17:00:00", start: "2027-01-07T10:00:00" });
    ads = await task("Launch report", { due: "2027-01-08T17:00:00", start: "2027-01-07T17:00:00", deps: [launch] });
    p = await go("pm", w.A, "Client finished the photo task. Landing page headline should focus on 0% EMI, assign that to Rahul for tomorrow, and push the Meta launch to Friday.",
      want("new_task", { title: "Update landing page headline", text: "Focus on 0% EMI", person: "Rahool", when: "tomorrow" }), want("date", { find: find({ words: "meta lunch" }), when: "Friday" }));
    expect(p.steps.map((s) => [s.kind, s.title, s.parent])).toEqual([["task", "Update landing page headline", null], ["date", "Meta launch", null], ["date", "Launch report", 1]]);
    expect(p.steps[0].changes).toEqual([{ label: "With", before: null, after: "Rahul Verma" }, { label: "Due", before: null, after: "Thu 7 Jan, 6:00 pm" }]);
    expect(p.steps[1].changes[0]).toEqual({ label: "Due", before: "Thu 7 Jan, 5:00 pm", after: "Fri 8 Jan, 5:00 pm" });
    expect(p.steps[2].why).toBe("Starts after Meta launch.");
    expect((await row(launch)).due).toEqual(ist("2027-01-07T17:00:00"));
    expect(await q(`select 1 from portal.tasks where title='Update landing page headline'`)).toHaveLength(0);
  });
  it("asks for the project when it can't be told, and refuses to run until then", async () => {
    expect(p.steps[0].edits.find((e) => e.field === "project")).toMatchObject({ needed: true });
    expect(await status(run("pm", p))).toBe(422);
    p = await editStep(user("pm"), p.id, 0, { field: "project", value: w.pA });
    expect(p.steps[0].edits.filter((e) => e.needed)).toEqual([]);
    expect(await status(editStep(user("pm"), p.id, 0, { field: "project", value: w.pB }))).toBe(422);
  });
  it("runs once, even when pressed twice, and only what was on screen", async () => {
    expect(await status(execute(user("pm"), p.id, "old"))).toBe(409);
    const [a, b] = await Promise.all([run("pm", p).catch((e) => e), run("pm", p).catch((e) => e)]);
    p = [a, b].find((x) => x.status === "done")!;
    expect(p.steps.map((s) => s.status)).toEqual(["done", "done", "done"]);
    expect((await run("pm", p)).status).toBe("done");
    expect(p.steps[0].link).toMatch(/^\/agency\/schedule\?client=.+&task=.+/);
    expect(await q(`select stage from portal.tasks where title='Update landing page headline'`)).toHaveLength(1);
    expect(await row(launch)).toMatchObject({ due: ist("2027-01-08T17:00:00"), start: ist("2027-01-08T10:00:00") });
    expect((await row(ads)).start.getTime()).toBeGreaterThanOrEqual(ist("2027-01-08T17:00:00").getTime());
  });
  it("undoes all of it except what someone changed since", async () => {
    await q(`update portal.tasks set revision=revision+1, title='Launch report v2' where id=$1`, [ads]);
    p = await undo(user("pm"), p.id);
    expect(p.steps.map((s) => s.status)).toEqual(["undone", "undone", "stays"]);
    expect(p.steps[2].error).toMatch(/changed this since/);
    expect(await row(launch)).toMatchObject({ due: ist("2027-01-07T17:00:00"), start: ist("2027-01-07T10:00:00") });
    expect((await q(`select stage from portal.tasks where title='Update landing page headline'`))[0].stage).toBe("cancelled");
    expect((await recent(user("pm")))[0]).toMatchObject({ id: p.id, status: "undone", source: "voice" });
  });
});

describe("the bulk request from the requirements", () => {
  it("finds overdue PPC work, gives it to the least busy person in Ads and leaves one note", async () => {
    const mine = [await task("PPC bids", { owner: "staff", internal: "2027-01-04T17:00:00", type: "PPC", minutes: 60 }), await task("Search terms", { owner: "staff", internal: "2027-01-05T17:00:00", type: "ppc", minutes: 60 })];
    const others = [await task("PPC plan", { owner: "staff", internal: "2027-01-20T17:00:00", type: "ppc" }), await task("PPC for B", { owner: "staff", internal: "2027-01-04T17:00:00", type: "ppc", account: w.B, project: w.pB })];
    const f = find({ type: "PPC tasks", client: "Client A", owner: "Rahul", state: "overdue", every: true }), text = "Find all overdue PPC tasks for Client A, reassign them from Rahul to whoever has the lowest workload in the Ads team, and leave a note saying we're prioritizing them today.";
    const p = await go("pm", undefined, text, want("assign", { find: f, least_busy_in: "Ads" }), want("note", { find: f, text: "We're prioritizing these today." }));
    expect(p.steps.map((s) => [s.kind, s.title])).toEqual([["assign", expect.any(String)], ["assign", expect.any(String)], ["note", expect.stringContaining("2 pieces of work")]]);
    expect(p.steps[0].why).toMatch(/^Priya Sharma has the least booked this week in Ads/);
    expect(p.steps[2].edits.find((e) => e.field === "where")?.value).toBe("private");
    const done = await run("pm", p);
    expect(done.steps.map((s) => s.status)).toEqual(["done", "done", "done"]);
    for (const id of mine) expect((await row(id)).owner).toBe(w.users.pm.id);
    for (const id of others) expect((await row(id)).owner).toBe(w.users.staff.id);
    expect(await q(`select title from portal.notifications where user_id=$1 and kind='work.note'`, [w.users.staff.id])).toHaveLength(1);
    expect(await q(`select 1 from portal.notifications n join portal.users u on u.id=n.user_id where n.kind='work.note' and u.side='client'`)).toHaveLength(0);
    const back = await undo(user("pm"), p.id);
    expect(back.steps.map((s) => s.status)).toEqual(["undone", "undone", "stays"]);
    for (const id of mine) expect((await row(id)).owner).toBe(w.users.staff.id);
  });
});

describe("what it won't do", () => {
  it("never approves for a client, and offers a reminder instead", async () => {
    const d = (await q(`insert into portal.deliverables(tenant_id, account_id, project_id, title, category, created_by) values ($1,$2,$3,'Diwali reel','reels',$4) returning id`, [w.t1, w.A, w.pA, w.users.staff.id]))[0].id;
    await q(`insert into portal.versions(deliverable_id, seq, status, manifest_hash, submitted_by, published_at, reviewer_user_id) values ($1,1,'in_review',$2,$3,$4,$5)`, [d, rid(), w.users.staff.id, ist("2027-01-05T10:00:00"), w.users.aApprover.id]);
    const p = await go("pm", w.A, "Client approved the Diwali Reels", want("status", { find: find({ words: "Diwali Reels", every: true }), status: "approved" }));
    expect(p.steps).toMatchObject([{ kind: "nudge", title: "Diwali reel", why: expect.stringContaining("Only the client can approve") }]);
    await run("pm", p);
    expect((await q(`select status from portal.versions where deliverable_id=$1`, [d]))[0].status).toBe("in_review");
    expect((await undo(user("pm"), p.id)).steps[0]).toMatchObject({ status: "stays", error: "The reminder was already sent." });
    const c = await go("aApprover", w.A, "approve the diwali reel", want("status", { find: find({ words: "diwali reel" }), status: "approved" }));
    expect(c.steps[0]).toMatchObject({ status: "skipped", blocked: expect.stringContaining("Open it to approve"), link: `/w/${w.A}/approvals/${d}` });
    expect(await status(run("aApprover", c))).toBe(422);
  });
  it("asks the client before a date they can see moves", async () => {
    const id = await task("Shoot day", { due: "2027-01-12T17:00:00", shared: true });
    const p = await go("pm", w.A, "move the shoot day 2 days later", want("date", { find: find({ words: "shoot day" }), when: "2 days later" }));
    expect(p.steps[0]).toMatchObject({ tags: ["Asks the client first"], changes: [{ label: "Client date", before: "Tue 12 Jan, 5:00 pm", after: "Thu 14 Jan, 5:00 pm" }] });
    await run("pm", p);
    expect(await row(id)).toMatchObject({ due: ist("2027-01-12T17:00:00"), agreed: null });
    expect(await q(`select 1 from portal.date_proposals where task_id=$1 and status='proposed'`, [id])).toHaveLength(1);
    expect((await undo(user("pm"), p.id)).steps[0].status).toBe("undone");
    const own = await editStep(user("pm"), (await go("pm", w.A, "shoot day to Friday", want("date", { find: find({ words: "shoot day" }), when: "Friday" }))).id, 0, { field: "which", value: "internal" });
    expect(own.steps[0].tags).toEqual([]);
    await run("pm", own);
    expect(await row(id)).toMatchObject({ due: ist("2027-01-12T17:00:00"), internal: ist("2027-01-08T17:00:00") });
  });
  it("remembers who was named when the client is chosen later, and takes the client from the rest of the request", async () => {
    let p = await go("pm", undefined, "have Rahul write the summer plan", want("new_task", { title: "Summer plan", person: "Rahul" }));
    expect(p.steps[0].edits.filter((e) => e.needed).map((e) => e.field)).toEqual(["client"]);
    p = await editStep(user("pm"), p.id, 0, { field: "client", value: w.A });
    expect(p.steps[0].changes[0]).toEqual({ label: "With", before: null, after: "Rahul Verma" });
    expect(p.steps[0].edits.filter((e) => e.needed).map((e) => e.field)).toEqual(["project"]);
    const both = await go("pm", undefined, "the shoot day is Friday and they want a call sheet from Rahul", want("date", { find: find({ words: "shoot day" }), when: "Friday" }), want("new_task", { title: "Call sheet", person: "Rahul" }));
    expect(both.steps[1]).toMatchObject({ client: "Client A", why: "For Client A, like the rest of your request." });
    expect(both.steps[1].edits.find((e) => e.field === "client")).toMatchObject({ value: w.A });
  });
  it("doesn't take a date the person never said", async () => {
    const p = await go("pm", w.A, "move the shoot day", want("date", { find: find({ words: "shoot day" }), when: "2027-02-01" }));
    expect(p.steps[0].edits.find((e) => e.field === "at")).toMatchObject({ needed: true, value: "" });
    expect(await status(editStep(user("pm"), p.id, 0, { field: "at", value: "2026-01-01T10:00:00Z" }))).toBe(422);
  });
  it("keeps to what each person may do and see", async () => {
    const id = await task("Private audit", { owner: "staff" });
    const s = await go("staff", w.A, "give the private audit to Priya", want("assign", { find: find({ words: "private audit" }), person: "Priya" }));
    expect(s.steps[0]).toMatchObject({ status: "skipped", blocked: expect.stringContaining("project manager") });
    expect((await ask("aContrib", w.A, "what about the private audit", want("note", { find: find({ words: "private audit" }), text: "hi" }))).plan).toBeUndefined();
    expect((await ask("pm", undefined, "ping Klient Zed", want("note", { find: find({ client: "Zed Industries" }), text: "hi" }))).text).toMatch(/None of your clients/);
    const p = await go("pm", w.A, "private audit is done", want("status", { find: find({ words: "private audit" }), status: "complete" }));
    for (const other of ["staff", "aApprover", "bClient"]) { expect(await status(plan(user(other), p.id))).toBe(404); expect(await status(execute(user(other), p.id, p.seal))).toBe(404); }
    expect(await status(who("bClient", w.A))).toBe(404);
    expect(await status(who("aApprover"))).toBe(404);
    expect((await row(id)).stage).toBe("planned");
  });
  it("stops a step when the work changed while the card was open, and does the rest", async () => {
    const a = await task("First thing"), b = await task("Second thing"), p = await go("pm", w.A, "first thing and second thing are done", want("status", { find: find({ words: "first thing" }), status: "complete" }), want("status", { find: find({ words: "second thing" }), status: "complete" }));
    await q(`update portal.tasks set revision=revision+1 where id=$1`, [a]);
    const done = await run("pm", p);
    expect(done).toMatchObject({ status: "partly", steps: [{ status: "failed", error: expect.stringContaining("Someone changed this") }, { status: "done" }] });
    expect([(await row(a)).stage, (await row(b)).stage]).toEqual(["planned", "complete"]);
  });
});

describe("a client using it", () => {
  it("finishes an own task, asks the agency for work and plans a call", async () => {
    const id = await task("Send logo files", { side: "client", shared: true, owner: "aContrib" });
    const p = await go("aContrib", w.A, "logo files are sent, we need a new banner by Monday, and a call with Priya tomorrow at 4pm",
      want("status", { find: find({ words: "logo files" }), status: "complete" }), want("new_task", { title: "New banner", when: "by Monday" }), want("meeting", { people: ["Priya"], when: "tomorrow at 4pm" }));
    expect(p.steps[1]).toMatchObject({ why: expect.stringContaining("Your agency chooses"), changes: [{ after: "Your agency" }, { label: "Wanted by", after: "Mon 11 Jan, 6:00 pm" }] });
    let s = p;
    if (s.steps[1].edits.some((e) => e.field === "project" && e.needed)) s = await editStep(user("aContrib"), p.id, 1, { field: "project", value: w.pA });
    const done = await run("aContrib", s);
    expect(done.steps.map((x) => x.status)).toEqual(["done", "done", "done"]);
    expect((await row(id)).stage).toBe("complete");
    expect((await q(`select k.side, k.owner_user_id, k.body from portal.tasks k where k.title='New banner'`))[0]).toMatchObject({ side: "agency", owner_user_id: null, body: expect.stringContaining("Asked for by Mon") });
    expect((await q(`select starts_at from portal.meetings where account_id=$1 order by created_at desc limit 1`, [w.A]))[0].starts_at).toEqual(ist("2027-01-07T16:00:00"));
    expect((await undo(user("aContrib"), p.id)).steps.map((x) => x.status)).toEqual(["undone", "stays", "undone"]);
  });
});

describe("talking to it", () => {
  it("reads the guide for how-to questions, and clients never get agency parts", async () => {
    const m = model(call("read_guide", { part: "approvals" }), { output: [], output_text: "Open Approvals and choose Approve." });
    const r = await converse(await who("aApprover", w.A), { text: "how do I approve?", source: "text" }, m.client);
    expect(r).toMatchObject({ ok: true, checked: ["read_guide"], links: [{ href: `/w/${w.A}/approvals` }] });
    expect(JSON.stringify(m.seen[1].input)).toContain("numbered pin");
    expect(JSON.stringify(m.seen[0].tools)).not.toMatch(/commercial|team_load|open_client/);
    const sly = model(call("read_guide", { part: "commercial" }), { output: [], output_text: "I can't see that." });
    await converse(await who("aApprover", w.A), { text: "commercial?", source: "text" }, sly.client);
    expect(JSON.stringify(sly.seen[1].input)).toContain("unknown_part");
  });
  it("needs a client before account questions, and remembers the conversation", async () => {
    await q(`insert into portal.memberships(tenant_id, account_id, user_id, role) values ($1,$2,$3,'agency_member') on conflict do nothing`, [w.t1, w.B, w.users.staff.id]);
    const m = model(call("list_records", { entity: "projects", limit: 5 }), call("open_client", { name: "client b" }), call("list_records", { entity: "projects", limit: 5 }), { output: [], output_text: "One project." });
    await converse(await who("pm"), { text: "and B?", source: "text", history: [{ role: "user", text: "projects for A?" }, { role: "assistant", text: "Two." }] }, m.client);
    expect(JSON.stringify(m.seen[1].input)).toContain("choose_a_client");
    expect(JSON.stringify(m.seen[0].input)).toContain("projects for A?");
    expect(JSON.stringify(m.seen[3].input)).toContain('opened');
  });
  it("still helps when the model is off or fails", async () => {
    const off = await converse(await who("pm", w.A), { text: "Meta launch", source: "text" });
    expect(off).toMatchObject({ ok: false, text: expect.stringContaining("isn't available"), links: expect.arrayContaining([expect.objectContaining({ label: expect.stringContaining("Meta launch") })]) });
    const broken = await converse(await who("pm"), { text: "x", source: "text" }, { responses: { create: async () => { throw new Error("429"); } } } as never);
    expect(broken).toMatchObject({ ok: false, links: [{ href: "/agency/today" }] });
  });
  it("turns a recording into text and says so when it can't", async () => {
    const got: { model: string; keywords?: string[] }[] = [], ai = (text: string) => ({ audio: { transcriptions: { create: async (b: { model: string; file: File; keywords?: string[] }) => { got.push(b); return { text }; } } } }), voice = (type = "audio/webm", size = 2000) => new File([new Uint8Array(size)], "v.webm", { type });
    expect(await listen(voice("audio/webm;codecs=opus"), ["Priya Sharma"], ai(" push the launch "))).toEqual({ text: "push the launch" });
    expect(got[0]).toMatchObject({ model: "gpt-transcribe", keywords: ["Priya Sharma"] });
    expect(await status(listen(voice("video/mp4"), [], ai("x")))).toBe(415);
    expect(await status(listen(voice("audio/webm", 6e6), [], ai("x")))).toBe(413);
    expect(await status(listen(voice(), [], ai("  ")))).toBe(422);
    expect(await status(listen(voice(), [], { audio: { transcriptions: { create: async () => { throw new Error("no"); } } } }))).toBe(502);
    expect(await status(listen(voice(), []))).toBe(503);
  });
});
