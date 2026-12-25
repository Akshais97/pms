// F2 invitations, F6 the 80% alert and F7 the emails before a deadline.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "@/lib/server/db";
import { setFakeNow } from "@/lib/server/clock";
import { ApiError } from "@/lib/server/errors";
import { agencyCtx } from "@/lib/server/agency";
import type { AccessCtx } from "@/lib/server/access";
import { createMeeting, listMeetings, updateMeeting } from "@/lib/server/services/collab";
import { answerInvitation, moveMeeting } from "@/lib/server/services/invites";
import { calendarEvents, pendingActions } from "@/lib/server/services/workspace";
import { today } from "@/lib/server/services/agency/today";
import { warnDeadlines, watchScope } from "@/lib/server/services/alerts";
import { dispatchOutbox, type MailTransport } from "@/lib/server/services/jobs";
import { saveScopeLine } from "@/lib/server/services/scope";
import { closePool, dropWorld, ist, makeWorld, rid } from "./fixture";

type World = Awaited<ReturnType<typeof makeWorld>>;
let w: World, pm: AccessCtx, staff: AccessCtx, client: AccessCtx, approver: AccessCtx;
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof ApiError ? e.status : Promise.reject(e)));
const at = ist("2026-12-21T11:00:00").toISOString(), later = ist("2026-12-22T15:00:00").toISOString();
const meet = (ctx: AccessCtx, extra: object = {}) => createMeeting(ctx, { requestId: rid(), title: "Kickoff", startsAt: at, durationMinutes: 30, location: "", agenda: "", projectId: null, attendeeIds: [client.user.id, approver.user.id], ...extra });
const get = async (ctx: AccessCtx, id: string) => (await listMeetings(ctx)).meetings.find((m) => m.id === id)!;
const mail = (user: string, like: string) => q<{ subject: string; body: string; status: string }>(`select subject, body, status from portal.outbox where user_id=$1 and subject like $2 order by created_at`, [w.users[user].id, like]);
const task = async (title: string, due: Date, extra: { stage?: string; side?: string; account?: string; project?: string } = {}) => (await q(`insert into portal.tasks(tenant_id, account_id, project_id, title, side, stage, shared, original_due, owner_user_id) values ($1,$2,$3,$4,$5,$6,true,$7,$8) returning id`, [w.t1, extra.account ?? w.A, extra.project ?? w.pA, title, extra.side ?? "agency", extra.stage ?? "in_progress", due, staff.user.id]))[0].id as string;

beforeAll(async () => { w = await makeWorld(); [pm, staff, client, approver] = await Promise.all([w.ctx("pm", w.A), w.ctx("staff", w.A), w.ctx("aContrib", w.A), w.ctx("aApprover", w.A)]); });
afterAll(async () => { await dropWorld(w); await closePool(); });

describe("invitations", () => {
  it("asks each person, shows it as waiting, and clears it once answered", async () => {
    const id = (await meet(pm)).id;
    expect((await pendingActions(client)).find((x) => x.id === id)).toMatchObject({ kind: "invitation", title: "Can you make it? Kickoff" });
    await answerInvitation(client, id, { requestId: rid(), answer: "accepted", forStartsAt: at });
    expect((await pendingActions(client)).some((x) => x.id === id)).toBe(false);
    expect((await get(pm, id)).invitation.guests.map((g) => [g.name, g.answer]).sort()).toEqual([["aApprover", "waiting"], ["aContrib", "accepted"], ["pm", "organiser"]]);
    const seen = (await calendarEvents(client, ist("2026-12-20T00:00:00"), ist("2026-12-23T00:00:00"))).find((e) => e.id === id)!;
    expect(seen.invitation).toMatchObject({ mine: "accepted", canEdit: false });
  });
  it("suggests another time, moves to it, asks the others again, and puts it back", async () => {
    const id = (await meet(pm)).id;
    await answerInvitation(approver, id, { requestId: rid(), answer: "accepted", forStartsAt: at });
    await answerInvitation(client, id, { requestId: rid(), answer: "suggested", forStartsAt: at, suggestedAt: later, note: "In class that morning" });
    const m = await get(pm, id);
    expect(m.invitation.guests.find((g) => g.id === client.user.id)).toMatchObject({ answer: "suggested", suggestedAt: later, note: "In class that morning" });
    expect((await mail("pm", "%suggested another time%")).length).toBe(1);
    expect(await status(moveMeeting(client, id, { requestId: rid(), expectedRevision: m.revision, startsAt: later }))).toBe(403);
    const moved = await moveMeeting(pm, id, { requestId: rid(), expectedRevision: m.revision, startsAt: later });
    // Suggesting this exact time counts as a yes; the other person's yes was for the old time.
    expect((await get(pm, id)).invitation).toMatchObject({ startsAt: later, previousStartsAt: at });
    expect((await get(pm, id)).invitation.guests.map((g) => [g.name, g.answer]).sort()).toEqual([["aApprover", "waiting"], ["aContrib", "accepted"], ["pm", "organiser"]]);
    expect(await status(moveMeeting(pm, id, { requestId: rid(), expectedRevision: m.revision, startsAt: at }))).toBe(409);
    await moveMeeting(pm, id, { requestId: rid(), expectedRevision: moved.revision, startsAt: at });
    expect((await get(approver, id)).invitation).toMatchObject({ startsAt: at, previousStartsAt: later, mine: "accepted" });
  });
  it("refuses an answer for a time that has changed, was cancelled or was never offered", async () => {
    const id = (await meet(pm)).id, m = await get(pm, id);
    await moveMeeting(pm, id, { requestId: rid(), expectedRevision: m.revision, startsAt: later });
    expect(await status(answerInvitation(client, id, { requestId: rid(), answer: "accepted", forStartsAt: at }))).toBe(409);
    expect(await status(answerInvitation(client, id, { requestId: rid(), answer: "suggested", forStartsAt: later, suggestedAt: later }))).toBe(422);
    expect(await status(answerInvitation(client, id, { requestId: rid(), answer: "suggested", forStartsAt: later, suggestedAt: ist("2026-12-01T10:00:00").toISOString() }))).toBe(422);
    expect(await status(answerInvitation(pm, id, { requestId: rid(), answer: "accepted", forStartsAt: later }))).toBe(422);
    expect(await status(answerInvitation(staff, id, { requestId: rid(), answer: "accepted", forStartsAt: later }))).toBe(403);
    expect(await status(answerInvitation(await w.ctx("bClient", w.B), id, { requestId: rid(), answer: "accepted", forStartsAt: later }))).toBe(404);
    await updateMeeting(pm, id, { requestId: rid(), expectedRevision: (await get(pm, id)).revision, status: "cancelled" });
    expect(await status(answerInvitation(client, id, { requestId: rid(), answer: "accepted", forStartsAt: later }))).toBe(409);
    expect((await pendingActions(client)).some((x) => x.id === id)).toBe(false);
  });
  it("lets a client add a date to remember and ask the agency, who sees it in Today", async () => {
    const id = (await meet(client, { kind: "event", title: "Store opening", attendeeIds: [staff.user.id] })).id;
    expect((await calendarEvents(staff, ist("2026-12-20T00:00:00"), ist("2026-12-23T00:00:00"))).find((e) => e.id === id)).toMatchObject({ kind: "event" });
    expect((await today(await agencyCtx(w.users.staff), w.A)).items.find((x) => x.id === id)).toMatchObject({ kind: "invitation", mine: true, action: "Answer" });
    expect((await today(await agencyCtx(w.users.pm), w.A)).items.some((x) => x.id === id)).toBe(false);
    await answerInvitation(staff, id, { requestId: rid(), answer: "declined", forStartsAt: at });
    expect((await today(await agencyCtx(w.users.staff), w.A)).items.some((x) => x.id === id)).toBe(false);
  });
});

describe("emails before a deadline", () => {
  const due = ist("2027-02-02T17:00:00"), run = async (time: string) => { setFakeNow(ist(time)); return (await warnDeadlines({ accountIds: [w.A] })).warned; };
  it("emails everyone on the agency side at 6 hours and again at 2, once each, sharing one email", async () => {
    await task("Reel edit", due); await task("Caption", ist("2027-02-02T16:30:00")); await task("Client photos", due, { side: "client" }); await task("Done already", due, { stage: "complete" });
    expect(await run("2027-02-02T10:00:00")).toBe(0);
    expect(await run("2027-02-02T11:05:00")).toBe(2);
    expect(await run("2027-02-02T11:06:00")).toBe(0);
    for (const who of ["pm", "staff"]) {
      const m = await mail(who, "2 things due in under 6 hours%");
      expect(m).toHaveLength(1);
      expect(m[0].body).toContain("16:30: Caption (staff)");
      expect(m[0].body).not.toMatch(/Client photos|Done already/);
    }
    expect(await mail("aContrib", "%due in under%")).toHaveLength(0);
    expect(await run("2027-02-02T15:01:00")).toBe(2);
    expect(await mail("staff", "%due in under 2 hours%")).toHaveLength(1);
  });
  it("sends one email for something added late, and drops it when the work is finished first", async () => {
    setFakeNow(ist("2027-02-03T15:30:00"));
    const id = await task("Rush story", ist("2027-02-03T17:00:00"));
    expect(await run("2027-02-03T15:31:00")).toBe(1);
    const m = await mail("staff", "Due in under 2 hours: Rush story%");
    expect(m).toHaveLength(1);
    await q(`update portal.tasks set stage='complete' where id=$1`, [id]);
    const sent: string[] = [], box: MailTransport = { name: "test", send: async (x) => { sent.push(x.subject); return { ref: "x" }; } };
    await q(`update portal.outbox set next_attempt_at=$2 where account_id=$1`, [w.A, ist("2027-02-03T15:00:00")]);
    for (let i = 0; i < 6; i++) await dispatchOutbox(box, 25, w.A);
    expect(sent.some((s) => s.includes("Rush story"))).toBe(false);
    expect((await mail("staff", "Due in under 2 hours: Rush story%"))[0].status).toBe("cancelled");
  });
  it("warns again when the date itself moves", async () => {
    const id = await task("Moved", ist("2027-02-04T17:00:00"));
    expect(await run("2027-02-04T12:00:00")).toBe(1);
    await q(`update portal.tasks set agreed_due=$2 where id=$1`, [id, ist("2027-02-05T17:00:00")]);
    expect(await run("2027-02-04T16:00:00")).toBe(0);
    expect(await run("2027-02-05T12:00:00")).toBe(1);
  });
});

describe("80% of the scope", () => {
  it("emails the client's project managers once a month; later kinds of work show in the app", async () => {
    setFakeNow(ist("2027-03-10T12:00:00"));
    const [posts, reels] = [(await saveScopeLine(pm, { requestId: rid(), period: "2027-03", category: "Posts", originalUnits: 10 })).id, (await saveScopeLine(pm, { requestId: rid(), period: "2027-03", category: "Reels", originalUnits: 5 })).id];
    const deliver = async (line: string, n: number) => { for (let i = 0; i < n; i++) { const d = (await q(`insert into portal.deliverables(tenant_id, account_id, project_id, title, category, created_by) values ($1,$2,$3,'x','posts',$4) returning id`, [w.t1, w.A, w.pA, pm.user.id]))[0].id; await q(`insert into portal.deliveries(scope_line_id, deliverable_id, recorded_by) values ($1,$2,$3)`, [line, d, pm.user.id]); } };
    const run = async () => (await watchScope({ accountIds: [w.A] })).alerted;
    await deliver(posts, 7);
    expect(await run()).toBe(0);
    await deliver(posts, 1);
    expect([await run(), await run()]).toEqual([1, 0]);
    const m = await mail("pm", "%at 80% of March 2027's scope");
    expect(m).toHaveLength(1);
    expect(m[0].body).toContain("Posts: 8 of 10 delivered (80%)");
    await deliver(reels, 4);
    expect(await run()).toBe(1);
    expect(await mail("pm", "%of March 2027's scope")).toHaveLength(1);
    expect((await q(`select 1 from portal.notifications where user_id=$1 and kind='scope.burn'`, [w.users.pm.id])).length).toBe(2);
    for (const who of ["staff", "aContrib", "aApprover"]) expect(await mail(who, "%scope")).toHaveLength(0);
  });
});
