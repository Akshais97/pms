import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "@/lib/server/db";
import { setFakeNow } from "@/lib/server/clock";
import { ApiError } from "@/lib/server/errors";
import { overview, pendingActions, timeline } from "@/lib/server/services/workspace";
import { addMeetingItem, completeMeetingItem, createMeeting, createReminder, decideDate, fireReminders, listMeetings, listPublishedReports, openDateProposals, proposeDate, publishReport, raiseBlocker, resolveBlocker, search, setPref, campaignCalendar, schedulePublish } from "@/lib/server/services/collab";
import { createDeliverable } from "@/lib/server/services/reviews";
import { closePool, dropWorld, ist, makeWorld, rid } from "./fixture";

type World = Awaited<ReturnType<typeof makeWorld>>;
let w: World;
const status = async (p: Promise<unknown>) => {
  try {
    await p;
    return 200;
  } catch (e) {
    if (e instanceof ApiError) return e.status;
    throw e;
  }
};

beforeAll(async () => {
  w = await makeWorld();
});
afterAll(async () => {
  await dropWorld(w);
  await closePool();
});

describe("blockers", () => {
  it("links clients to the exact shared blocker and excludes blockers on private tasks", async () => {
    const pm = await w.ctx("pm", w.A);
    const client = await w.ctx("aContrib", w.A);
    const tasks = await q<{ id: string; shared: boolean }>("select id, shared from portal.tasks where project_id=$1", [w.pA]);
    async function raise(shared: boolean) {
      return raiseBlocker(pm, {
        requestId: rid(), projectId: w.pA, taskId: tasks.find(task => task.shared === shared)!.id,
        side: "client", cause: shared ? "Awaiting images" : "Internal checklist",
        nextAction: "Review the input", dueAt: ist("2027-01-15T12:00:00").toISOString(),
      });
    }
    const shared = await raise(true);
    const privateBlocker = await raise(false);
    const link = `/w/${w.A}/timeline?project=${w.pA}&blocker=${shared.id}#blocker-${shared.id}`;
    const summary = await overview(client);
    expect(summary.blockers).toEqual([expect.objectContaining({ id: shared.id, link })]);
    expect(summary.projects.find(p => p.id === w.pA)?.open_blockers).toBe(1);
    expect(summary.actions.find(a => a.id === shared.id)?.link).toBe(link);
    expect(summary.actions.some(a => a.id === privateBlocker.id)).toBe(false);
    expect((await timeline(client, w.pA, privateBlocker.id)).blockers.map(b => b.id)).toEqual([shared.id]);
    expect((await timeline(pm, w.pA, privateBlocker.id)).blockers[0].id).toBe(privateBlocker.id);
    await resolveBlocker(pm, privateBlocker.id, { requestId: rid(), resolution: "Reviewed privately" });
    await resolveBlocker(pm, shared.id, { requestId: rid(), resolution: "Images received" });
    expect((await overview(client)).blockers).toEqual([]);
  });

  it("a raised blocker emails the PM and every client user, and the client resolves its own", async () => {
    const pm = await w.ctx("pm", w.A);
    const b = await raiseBlocker(pm, { requestId: rid(), projectId: w.pA, side: "client", cause: "Waiting for product photos", nextAction: "Send photos", dueAt: ist("2026-12-21T12:00:00").toISOString() });
    const mails = await q<{ user_id: string }>(`select user_id from portal.outbox where dedupe_key like $1`, [`blocker:${b.id}:opened:%`]);
    const recipients = new Set(mails.map((m) => m.user_id));
    expect(recipients.has(w.users.aContrib.id) && recipients.has(w.users.aApprover.id) && recipients.has(w.users.aApprover2.id)).toBe(true);
    expect(recipients.has(w.users.pm.id)).toBe(false); // the person who raised it isn't emailed
    expect(recipients.has(w.users.bClient.id)).toBe(false);
    const contrib = await w.ctx("aContrib", w.A);
    expect((await pendingActions(contrib)).some((a) => a.kind === "blocker" && a.id === b.id)).toBe(true);
    expect(await status(resolveBlocker(await w.ctx("bClient", w.B), b.id, { requestId: rid(), resolution: "x" }))).toBe(404);
    await resolveBlocker(contrib, b.id, { requestId: rid(), resolution: "Photos sent" });
    expect(await status(resolveBlocker(contrib, b.id, { requestId: rid(), resolution: "again" }))).toBe(409);
  });
});

describe("revised dates: agency proposes, client approves", () => {
  it("only a client approver can accept; acceptance sets the agreed date and keeps the original", async () => {
    const [task] = await q<{ id: string }>(`select id from portal.tasks where project_id=$1 and title='Shared A task'`, [w.pA]);
    await q(`update portal.tasks set original_due=$2 where id=$1`, [task.id, ist("2027-01-05T18:00:00")]);
    const pm = await w.ctx("pm", w.A);
    expect(await status(proposeDate(await w.ctx("aApprover", w.A), task.id, { requestId: rid(), proposedDue: ist("2027-01-07T18:00:00").toISOString(), reason: "x" }))).toBe(403);
    const p = await proposeDate(pm, task.id, { requestId: rid(), proposedDue: ist("2027-01-07T18:00:00").toISOString(), reason: "Holiday" });
    expect(await status(proposeDate(pm, task.id, { requestId: rid(), proposedDue: ist("2027-01-08T18:00:00").toISOString(), reason: "again" }))).toBe(409);
    const [open] = await openDateProposals(await w.ctx("aApprover", w.A));
    expect(open.id).toBe(p.id);
    expect(await status(decideDate(pm, p.id, { requestId: rid(), expectedRevision: open.revision, outcome: "accepted", note: "" }))).toBe(403);
    expect(await status(decideDate(await w.ctx("aContrib", w.A), p.id, { requestId: rid(), expectedRevision: open.revision, outcome: "accepted", note: "" }))).toBe(403);
    expect(await status(decideDate(await w.ctx("aApprover", w.A), p.id, { requestId: rid(), expectedRevision: open.revision + 5, outcome: "accepted", note: "" }))).toBe(409);
    await decideDate(await w.ctx("aApprover", w.A), p.id, { requestId: rid(), expectedRevision: open.revision, outcome: "accepted", note: "" });
    const [t] = await q<{ original_due: Date; agreed_due: Date }>(`select original_due, agreed_due from portal.tasks where id=$1`, [task.id]);
    expect(t.original_due.toISOString()).toBe(ist("2027-01-05T18:00:00").toISOString());
    expect(t.agreed_due.toISOString()).toBe(ist("2027-01-07T18:00:00").toISOString());
  });
});

describe("meetings, reminders, reports, search and personal order", () => {
  it("meeting invites go to attendees; an owned action is a pending action until done", async () => {
    const approver = await w.ctx("aApprover", w.A);
    const m = await createMeeting(approver, { requestId: rid(), title: "Kickoff", startsAt: ist("2026-12-22T15:00:00").toISOString(), durationMinutes: 30, location: "Meet", agenda: "", projectId: w.pA, attendeeIds: [w.users.pm.id] });
    expect(await status(createMeeting(approver, { requestId: rid(), title: "x", startsAt: ist("2026-12-22T15:00:00").toISOString(), durationMinutes: 30, location: "", agenda: "", attendeeIds: [w.users.bClient.id] }))).toBe(422);
    const invites = await q(`select 1 from portal.outbox where dedupe_key like $1`, [`meeting:${m.id}:invite:%`]);
    expect(invites.length).toBe(1);
    const item = await addMeetingItem(approver, m.id, { requestId: rid(), kind: "action", body: "Send budget", ownerUserId: w.users.aContrib.id });
    const contrib = await w.ctx("aContrib", w.A);
    expect((await pendingActions(contrib)).some((a) => a.kind === "meeting_action" && a.id === item.id)).toBe(true);
    expect(await status(completeMeetingItem(await w.ctx("aApprover2", w.A), item.id, { requestId: rid(), done: true }))).toBe(403);
    await completeMeetingItem(contrib, item.id, { requestId: rid(), done: true });
    expect((await pendingActions(contrib)).some((a) => a.id === item.id)).toBe(false);
    expect((await listMeetings(await w.ctx("bClient", w.B))).meetings.length).toBe(0);
  });
  it("a due reminder fires once as a notification and an email to its owner only", async () => {
    const contrib = await w.ctx("aContrib", w.A);
    const r = await createReminder(contrib, { requestId: rid(), title: "Call Meera", remindAt: ist("2026-12-18T13:00:00").toISOString() });
    setFakeNow(ist("2026-12-18T13:05:00"));
    await fireReminders(w.A);
    await fireReminders(w.A);
    setFakeNow(ist("2026-12-18T12:00:00"));
    const n = await q<{ user_id: string }>(`select user_id from portal.notifications where kind='reminder' and dedupe_key like $1`, [`reminder:${r.id}:%`]);
    expect(n.map((x) => x.user_id)).toEqual([contrib.user.id]);
  });
  it("only the PM publishes reports; clients read them; other accounts can't", async () => {
    const input = { requestId: rid(), period: "2026-12", title: "December report", summary: "Good month", highlights: [{ label: "Orders", value: "312" }], dataAsOf: ist("2026-12-17T23:00:00").toISOString() };
    expect(await status(publishReport(await w.ctx("staff", w.A), input))).toBe(403);
    expect(await status(publishReport(await w.ctx("pm", w.A), { ...input, requestId: rid(), dataAsOf: ist("2027-02-01T00:00:00").toISOString() }))).toBe(422);
    await publishReport(await w.ctx("pm", w.A), input);
    expect((await listPublishedReports(await w.ctx("aContrib", w.A))).length).toBe(1);
    expect((await listPublishedReports(await w.ctx("bClient", w.B))).length).toBe(0);
  });
  it("keeps the opening campaign month specific to the workspace", async () => {
    await q("update portal.accounts set settings=jsonb_set(settings,'{campaignMonth}',to_jsonb($2::text)) where id=$1", [w.A, "2027-01"]);
    expect((await w.ctx("aApprover", w.A)).campaignMonth).toBe("2027-01");
    expect((await w.ctx("pm", w.A)).campaignMonth).toBe("2027-01");
    expect((await w.ctx("bClient", w.B)).campaignMonth).toBeUndefined();
  });
  it("campaign dates are set by the agency only and hidden from other accounts", async () => {
    const pm = await w.ctx("pm", w.A);
    const d = await createDeliverable(pm, { requestId: rid(), projectId: w.pA, title: "Launch post", category: "posts" });
    expect(await status(schedulePublish(await w.ctx("aApprover", w.A), d.id, { requestId: rid(), publishAt: ist("2027-01-08T10:45:00").toISOString(), channel: "Instagram" }))).toBe(403);
    await schedulePublish(pm, d.id, { requestId: rid(), publishAt: ist("2027-01-08T10:45:00").toISOString(), channel: "Instagram" });
    await q("update portal.deliverables set campaign_name='Travel edit', creative_note='Proposed creator post' where id=$1", [d.id]);
    const client = await campaignCalendar(await w.ctx("aApprover", w.A), ist("2027-01-01T00:00:00"), ist("2027-01-31T00:00:00"));
    expect(client.scheduled.find(post => post.id === d.id)).toMatchObject({
      campaign: "Travel edit", note: "Proposed creator post", state: "planned", version: null,
    });
    const cal = await campaignCalendar(pm, ist("2027-01-01T00:00:00"), ist("2027-01-31T00:00:00"));
    expect(cal.scheduled.some((x) => x.id === d.id && x.localDate === "2027-01-08")).toBe(true);
    const other = await campaignCalendar(await w.ctx("bClient", w.B), ist("2027-01-01T00:00:00"), ist("2027-01-31T00:00:00"));
    expect(other.scheduled.length + other.unscheduled.length).toBe(0);
  });
  it("search stays inside the account and hides unpublished projects from clients", async () => {
    const a = await w.ctx("aContrib", w.A);
    expect((await search(a, "Jan campaign")).results.map((r) => r.title)).toContain("A Jan campaign");
    expect((await search(a, "unpublished")).results).toEqual([]);
    expect((await search(a, "secret")).results).toEqual([]);
    expect((await search(a, "Private QA")).results).toEqual([]);
    expect((await search(await w.ctx("pm", w.A), "Private QA")).results.length).toBe(1);
  });
  it("personal order of pending actions applies to that person only", async () => {
    const contrib = await w.ctx("aContrib", w.A);
    const before = await pendingActions(contrib);
    if (before.length < 2) return;
    const keys = before.map((a) => `${a.kind}:${a.id}`).reverse();
    await setPref(contrib, "actions.order", keys);
    expect((await pendingActions(contrib)).map((a) => `${a.kind}:${a.id}`)).toEqual(keys);
    const other = await pendingActions(await w.ctx("aApprover", w.A));
    expect(other.map((a) => `${a.kind}:${a.id}`)).not.toEqual(keys);
  });
});
