// F8 the day plan and swaps, F5 realistic finish, F10 revisions ahead.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "@/lib/server/db";
import { setFakeNow } from "@/lib/server/clock";
import { ApiError } from "@/lib/server/errors";
import { agencyCtx, type AgencyCtx } from "@/lib/server/agency";
import { dayView, moveSlot, placeSlots, removeSlot, saveBlocks, swapSlots } from "@/lib/server/services/agency/day";
import { realisticView, revisionOutlook, saveIncludedRounds } from "@/lib/server/services/agency/realistic";
import { updateTask } from "@/lib/server/services/planning";
import { mins } from "@/lib/shared/day-plan";
import { closePool, dropWorld, ist, makeWorld, rid } from "./fixture";

type World = Awaited<ReturnType<typeof makeWorld>>;
let w: World, pm: AgencyCtx, staff: AgencyCtx;
const DAY = "2027-01-11", status = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof ApiError ? e.status : Promise.reject(e)));
const task = async (title: string, owner: string | null, x: { account?: string; project?: string; minutes?: number; due?: Date } = {}) => (await q(`insert into portal.tasks(tenant_id, account_id, project_id, title, side, stage, shared, estimated_minutes, original_due, owner_user_id) values ($1,$2,$3,$4,'agency','in_progress',true,$5,$6,$7) returning id`, [w.t1, x.account ?? w.A, x.project ?? w.pA, title, x.minutes ?? 120, x.due ?? ist("2027-01-12T17:00:00"), owner && w.users[owner].id]))[0].id as string;
const put = async (a: AgencyCtx, id: string, user: string, at: string, minutes = 60) => (await placeSlots(a, { requestId: rid(), date: DAY, slots: [{ kind: "task", id, userId: w.users[user].id, start: mins(at), minutes }] })).ids[0];
const rowOf = async (a: AgencyCtx, user: string) => (await dayView(a, DAY)).people.find((p) => p.id === w.users[user].id)!;
const find = async (id: string) => { const d = await dayView(pm, DAY); for (const p of d.people) { const s = p.slots.find((x) => x.id === id); if (s) return { ...s, person: p.name }; } };
const told = (user: string, like: string) => q<{ title: string; body: string; mail: boolean }>(`select n.title, n.body, exists (select 1 from portal.outbox o where o.user_id=n.user_id and o.subject=n.title) mail from portal.notifications n where n.user_id=$1 and n.title like $2`, [w.users[user].id, like]);

beforeAll(async () => { w = await makeWorld(); setFakeNow(ist("2027-01-10T12:00:00")); await q(`insert into portal.memberships(tenant_id, account_id, user_id, role) values ($1,$2,$3,'agency_member')`, [w.t1, w.B, w.users.staff.id]); [pm, staff] = await Promise.all([agencyCtx(w.users.pm), agencyCtx(w.users.staff)]); });
afterAll(async () => { await dropWorld(w); await closePool(); });

describe("the day plan", () => {
  it("suggests due work across lunch, and keeps it once accepted", async () => {
    const id = await task("Caption sheet", "staff", { minutes: 300 });
    const s = (await rowOf(staff, "staff")).suggested.find((x) => x.key === `task:${id}`)!;
    expect(s).toMatchObject({ start: mins("09:00"), minutes: 240 });
    const slot = await put(staff, id, "staff", "11:00", 180);
    expect(await find(slot)).toMatchObject({ start: mins("11:00"), minutes: 180, client: expect.stringContaining(" A") });
    // Two of the five hours are left to plan.
    expect((await dayView(staff, DAY)).open.find((x) => x.id === id)).toMatchObject({ left: 120 });
    expect((await rowOf(staff, "staff")).minutes).toBe(180);
  });
  it("refuses a taken time, a time in the break, a day off and someone else's day", async () => {
    const id = await task("Extra", "staff"), theirs = await task("PM work", "pm");
    expect(await status(put(staff, id, "staff", "12:00"))).toBe(409);
    expect(await status(put(staff, id, "staff", "13:15"))).toBe(422);
    expect(await status(put(staff, id, "staff", "17:45"))).toBe(422);
    expect(await status(put(staff, theirs, "pm", "09:00"))).toBe(403);
    expect(await status(put(staff, theirs, "staff", "09:00"))).toBe(403);
    expect(await status(placeSlots(await agencyCtx(w.users.staff), { requestId: rid(), date: DAY, slots: [{ kind: "task", id: "00000000-0000-4000-8000-000000000000", userId: w.users.staff.id, start: 540, minutes: 60 }] }))).toBe(404);
    await q(`insert into portal.absences(tenant_id, user_id, starts_on, ends_on, kind, created_by) values ($1,$2,'2027-01-20','2027-01-20','leave',$2)`, [w.t1, w.users.staff.id]);
    expect(await status(placeSlots(staff, { requestId: rid(), date: "2027-01-20", slots: [{ kind: "task", id, userId: w.users.staff.id, start: 540, minutes: 60 }] }))).toBe(422);
  });
  it("swaps work of two clients between two people and tells each side only about its own", async () => {
    const x = await task("Reel for A", "staff"), y = await task("Banner for B", "pm", { account: w.B, project: w.pB });
    const sx = await put(pm, x, "staff", "09:00"), sy = await put(pm, y, "pm", "15:00"), key = rid();
    const go = async () => swapSlots(pm, { requestId: key, date: DAY, first: { id: sx, revision: 1 }, second: { id: sy, revision: 1 } });
    await go(); await go();
    expect(await find(sx)).toMatchObject({ start: mins("15:00"), person: "pm" });
    expect(await find(sy)).toMatchObject({ start: mins("09:00"), person: "staff" });
    expect((await q(`select owner_user_id from portal.tasks where id=$1`, [y]))[0].owner_user_id).toBe(w.users.staff.id);
    const got = await told("staff", "pm swapped%");
    expect(got.map((n) => n.title).sort()).toEqual(["pm swapped Banner for B into another place", "pm swapped Reel for A into another place"]);
    expect(got.every((n) => n.mail)).toBe(true);
    expect(got.find((n) => n.title.includes("Reel"))!.body).not.toContain("Banner");
    for (const c of ["aContrib", "aApprover", "bClient"]) expect(await told(c, "%swapped%")).toHaveLength(0);
    expect(await status(swapSlots(pm, { requestId: rid(), date: DAY, first: { id: sx, revision: 1 }, second: { id: sy, revision: 2 } }))).toBe(409);
  });
  it("changes the order of two neighbours in one person's day, and only for their own work", async () => {
    const a = await task("Short", "staff"), b = await task("Long", "staff"), sa = await put(staff, a, "staff", "15:00", 60), sb = await put(staff, b, "staff", "16:00", 120);
    await swapSlots(staff, { requestId: rid(), date: DAY, first: { id: sa, revision: 1 }, second: { id: sb, revision: 1 } });
    expect([(await find(sb))!.start, (await find(sa))!.start]).toEqual([mins("15:00"), mins("17:00")]);
    const p = await task("PM only", "pm"), sp = await put(pm, p, "pm", "16:00");
    expect(await status(swapSlots(staff, { requestId: rid(), date: DAY, first: { id: sa, revision: 2 }, second: { id: sp, revision: 1 } }))).toBe(403);
    await moveSlot(staff, sa, { requestId: rid(), expectedRevision: 2, date: DAY, start: mins("10:00"), minutes: 45, userId: w.users.staff.id });
    expect(await find(sa)).toMatchObject({ start: mins("10:00"), minutes: 45 });
    await removeSlot(staff, sa, { requestId: rid(), expectedRevision: 3 });
    expect(await find(sa)).toBeUndefined();
  });
  it("two people can't fill the same hour at once", async () => {
    const a = await task("Race 1", "pm"), b = await task("Race 2", "pm"), r = await Promise.all([status(put(pm, a, "pm", "10:00")), status(put(pm, b, "pm", "10:00"))]);
    expect(r.sort()).toEqual([200, 409]);
  });
  it("hides which client someone else's work is for", async () => {
    await q(`update portal.memberships set active=false where user_id=$1 and account_id=$2`, [w.users.staff.id, w.B]);
    const d = await dayView(await agencyCtx(w.users.staff), DAY), seen = JSON.stringify(d);
    expect(seen).not.toContain("Banner for B");
    expect(d.people.flatMap((p) => p.slots).some((s) => s.title === "Another client" && !s.workId)).toBe(true);
    await q(`update portal.memberships set active=true where user_id=$1 and account_id=$2`, [w.users.staff.id, w.B]);
  });
  it("lets only an admin set the working hours, and uses them", async () => {
    expect(await status(saveBlocks(pm, { requestId: rid(), blocks: [["10:00", "14:00"], ["15:00", "19:00"]] }))).toBe(403);
    await q(`update portal.users set agency_admin=true where id=$1`, [w.users.pm.id]);
    const boss = await agencyCtx(w.users.pm);
    expect(await status(saveBlocks(boss, { requestId: rid(), blocks: [["10:00", "09:00"]] }))).toBe(422);
    await saveBlocks(boss, { requestId: rid(), blocks: [["10:00", "14:00"], ["15:00", "19:00"]] });
    expect((await dayView(boss, DAY)).blocks).toEqual([[600, 840], [900, 1140]]);
  });
  it("tells the people involved when the work is done, never the client", async () => {
    const id = await task("Finish me", "staff"), rev = (await q(`select revision from portal.tasks where id=$1`, [id]))[0].revision as number;
    await updateTask(await w.ctx("staff", w.A), id, { requestId: rid(), expectedRevision: rev, stage: "complete" } as never);
    expect(await told("pm", "Done: Finish me")).toEqual([{ title: "Done: Finish me", body: expect.any(String), mail: false }]);
    for (const c of ["staff", "aContrib", "aApprover"]) expect(await told(c, "Done: Finish me")).toHaveLength(0);
  });
});

describe("realistic finish", () => {
  it("learns from finished copy work, keeps it to the agency, and replays the sum without an item", async () => {
    setFakeNow(ist("2027-03-01T10:00:00"));
    const past = async (n: number, end: string, account = w.A, project = w.pA) => (await q(`insert into portal.tasks(tenant_id, account_id, project_id, title, workstream, side, stage, shared, duration_minutes, planned_start, original_due, actual_at) values ($1,$2,$3,$4,'Copy','agency','complete',true,480,$5,$6,$6) returning id`, [w.t1, account, project, `Past ${n}`, ist("2027-02-01T10:00:00"), ist(end)]))[0].id as string;
    const ids = [await past(1, "2027-02-02T14:00:00"), await past(2, "2027-02-02T14:00:00"), await past(3, "2027-02-02T14:00:00"), await past(4, "2027-02-03T18:00:00")];
    const open = (await q(`insert into portal.tasks(tenant_id, account_id, project_id, title, workstream, side, stage, shared, duration_minutes, planned_start, original_due) values ($1,$2,$3,'New copy','copy','agency','planned',true,960,$4,$5) returning id`, [w.t1, w.A, w.pA, ist("2027-03-02T10:00:00"), ist("2027-03-03T18:00:00")]))[0].id;
    const ctx = await w.ctx("staff", w.A), v = await realisticView(staff, ctx), t = v.tasks.find((x) => x.id === open)!;
    // 1.5, 1.5, 1.5 and 3 times as long as planned: 1.875 on average, so two days become 3.75.
    expect(t).toMatchObject({ planned: 960, minutes: 1800, finish: ist("2027-03-05T16:00:00").toISOString() });
    expect(v.rates.find((r) => r.key === "work:copy")).toMatchObject({ basis: "client", label: "Copy tasks" });
    expect((await realisticView(staff, ctx, [ids[3]])).tasks.find((x) => x.id === open)).toMatchObject({ minutes: 1440 });
    expect((await q(`select original_due, agreed_due from portal.tasks where id=$1`, [open]))[0]).toEqual({ original_due: ist("2027-03-03T18:00:00"), agreed_due: null });
    expect(await status(realisticView(staff, await w.ctx("aApprover", w.A)))).toBe(403);
  });
  it("counts revision rounds past the price, and only for a project manager", async () => {
    const person = w.users.staff.id;
    for (let i = 0; i < 3; i++) {
      const d = (await q(`insert into portal.deliverables(tenant_id, account_id, project_id, title, category, created_by) values ($1,$2,$3,$4,'posts',$5) returning id`, [w.t1, w.A, w.pA, `Old ${i}`, person]))[0].id;
      for (const [seq, outcome, made, said] of [[1, "changes_requested", "10:00", "11:00"], [2, "changes_requested", "13:00", "14:00"], [3, "approved", "16:00", "17:00"]] as const) {
        const v = (await q(`insert into portal.versions(deliverable_id, seq, status, manifest_hash, submitted_by, created_at, published_at) values ($1,$2,$3,$4,$5,$6,$6) returning id`, [d, seq, outcome, rid(), person, ist(`2027-02-1${i + 5}T${made}:00`)]))[0].id;
        await q(`insert into portal.decisions(version_id, deliverable_id, outcome, decided_by, decided_at) values ($1,$2,$3,$4,$5)`, [v, d, outcome, w.users.aApprover.id, ist(`2027-02-1${i + 5}T${said}:00`)]);
      }
    }
    await q(`insert into portal.deliverables(tenant_id, account_id, project_id, title, category, created_by, internal_due, estimated_minutes) values ($1,$2,$3,'Next',  'posts',$4,$5,240)`, [w.t1, w.A, w.pA, person, ist("2027-03-10T17:00:00")]);
    const at = async () => (await revisionOutlook(pm, w.A)).clients[0];
    expect(await at()).toMatchObject({ average: 2, perRound: 120, included: null, minutes: null, upcoming: 1 });
    await saveIncludedRounds(await w.ctx("pm", w.A), { requestId: rid(), rounds: 1 });
    expect(await at()).toMatchObject({ included: 1, minutes: 120, planned: 240, weeks: [{ minutes: 0 }, { minutes: 120 }, { minutes: 0 }] });
    expect((await revisionOutlook(staff)).clients).toEqual([]);
    expect(await status(saveIncludedRounds(await w.ctx("staff", w.A), { requestId: rid(), rounds: 3 }))).toBe(403);
  });
});
