import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "@/lib/server/db";
import { setFakeNow } from "@/lib/server/clock";
import { ApiError } from "@/lib/server/errors";
import { agencyCtx } from "@/lib/server/agency";
import { createBrief, getBrief, reviewBrief, submitBrief } from "@/lib/server/services/briefs";
import { decideDate, proposeDate } from "@/lib/server/services/collab";
import { sweepOverdue } from "@/lib/server/services/jobs";
import { completeClientTask, createMonthlyCampaign, createTask, updateTask } from "@/lib/server/services/planning";
import { addPin, createDeliverable, createVersion, decide, getDeliverable, publishVersion, signOffQa } from "@/lib/server/services/reviews";
import { decideQuote, quoteChange, requestChange, saveScopeLine } from "@/lib/server/services/scope";
import { projectDetail, timeline } from "@/lib/server/services/workspace";
import { adminView, claimAdmin, createClientAccount, saveClientSetup, saveMembership, saveTemplate, setAdmin, type ClientSetup } from "@/lib/server/services/agency/admin";
import { addNote, clientDetail, clientsView, saveContact, saveProfile } from "@/lib/server/services/agency/clients";
import { commercial, createWork } from "@/lib/server/services/agency/commercial";
import { ctxFor } from "@/lib/server/services/agency/common";
import { answerDispute, correctDelay, disputeDelay, listDelays } from "@/lib/server/services/agency/delays";
import { answerAmendment, chaseBrief, closeBrief, intakeDetail, intakeList, reopenBrief, requestAmendment, rescheduleBrief } from "@/lib/server/services/agency/intake";
import { briefReviewDue } from "@/lib/server/services/agency/sla";
import { decideInternalReview, requestInternalReview } from "@/lib/server/services/agency/internal-review";
import { archiveCreative, board, moveCreative, updateCreative } from "@/lib/server/services/agency/production";
import { delaysBySide, discardReportDraft, publishReportDraft, reportFacts, reporting, saveReportDraft } from "@/lib/server/services/agency/reporting";
import { lateInput, scheduleView, withdrawProposal } from "@/lib/server/services/agency/schedule";
import { addAbsence, coverAbsence, team } from "@/lib/server/services/agency/team";
import { agencyOverview, agencyCalendar } from "@/lib/server/services/agency/overview";
import { badge, today } from "@/lib/server/services/agency/today";
import { DEFAULT_RULES } from "@/lib/shared/campaign-plan";
import { closePool, dropWorld, ist, makeWorld, png, rid, uploadClean } from "./fixture";

type World = Awaited<ReturnType<typeof makeWorld>>;
let w: World;
const status = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { if (e instanceof ApiError) return e.status; throw e; } };
const agency = (u: string) => agencyCtx(w.users[u]);
const sweep = () => sweepOverdue({ accountIds: [w.A, w.B] });
const PASS = { spelling: "pass", logo: "pass", palette: "pass", offer: "pass", dimensions: "pass", product: "pass" } as const;
const BRIEF = { collections: "Linen", offers: { mode: "offer", text: "20% off" }, budget: { mode: "none" }, festiveDates: { mode: "dates", text: "Holi" }, objective: "Sell-through" };
const ONE_OFF = { title: "Pop-up banner", type: "website", description: "For the store", deliverables: "1 banner", priority: "high" };
const at = (s: string) => setFakeNow(ist(s));

beforeAll(async () => {
  w = await makeWorld();
  at("2027-02-01T11:00:00"); // a Monday
  await q(`update portal.accounts set delays_from='2027-01-31' where tenant_id=$1`, [w.t1]);
  // Turn the brand review on, as it is for a new client.
  await q(`update portal.accounts set settings = settings - 'agency' where id=$1`, [w.A]);
  // A second colleague on client A who prepares nothing, and works as the brand manager.
  await q(`insert into portal.users(id, tenant_id, email, display_name, side, is_synthetic) values (gen_random_uuid(), $1, $2, 'brand', 'agency', true)`, [w.t1, `brand-${rid()}@example.com`]);
  const id = (await q<{ id: string }>(`select id from portal.users where tenant_id=$1 and display_name='brand'`, [w.t1]))[0].id;
  await q(`insert into portal.memberships(tenant_id, account_id, user_id, role, capabilities) values ($1,$2,$3,'agency_member','{brand_manager}')`, [w.t1, w.A, id]);
  w.users.brand = { id, tenantId: w.t1, email: "brand@example.com", displayName: "brand", side: "agency" };
});
afterAll(async () => { await dropWorld(w); await closePool(); });

describe("Access", () => {
  it("client users get 404 from the agency workspace; colleagues see only their own clients", async () => {
    expect(await status(agency("aApprover"))).toBe(404);
    const staff = await agency("staff"), pm = await agency("pm");
    expect(staff.ids).toEqual([w.A]);
    expect(pm.ids.sort()).toEqual([w.A, w.B].sort());
    expect(await status(today(staff, w.B))).toBe(404);
    expect(await status(today(pm, w.C))).toBe(404);
    const hidden = (await q<{ id: string }>(`select id from portal.tasks where account_id=$1`, [w.B]))[0].id;
    expect(await status(ctxFor(staff, "task", hidden))).toBe(404);
    expect(JSON.stringify([await today(staff), await board(staff), await intakeList(staff), await clientsView(staff), await team(staff)])).not.toMatch(/B secret task|B project/);
  });
  it("scopes the dashboard and calendar to current agency memberships", async () => {
    const staff = await agency("staff"), pm = await agency("pm");
    const from = new Date("2026-12-01"), to = new Date("2027-02-28");
    expect(await status(agencyCalendar(staff, w.B, from, to))).toBe(404);
    expect(await status(agencyOverview(pm, w.C))).toBe(404);
    expect(await status(agencyCalendar(pm, null, to, from))).toBe(422);
    const overview = await agencyOverview(pm);
    expect(overview.totals.clients).toBe(2);
    expect(overview.projects.map(p => p.name)).toContain("B project");
    expect(overview.projects.some(p => p.clientId === w.C)).toBe(false);
    const filtered = await agencyOverview(pm, w.A);
    expect(filtered.projects.every(p => p.clientId === w.A)).toBe(true);
    expect(filtered.totals.projects).toBe(filtered.projects.length);
    expect(filtered.totals.dates).toBe(filtered.next7.length);
    const dates = await agencyCalendar(staff, null, from, to);
    expect(dates.items.every(e => e.clientId === w.A && e.link.startsWith("/w/" + w.A + "/"))).toBe(true);
    expect(JSON.stringify([dates, await agencyOverview(staff)])).not.toMatch(/B secret task|B project|SECRET cost/);
  });
  it("prices and retainers stay with the project manager", async () => {
    const pm = await w.ctx("pm", w.A), staff = await w.ctx("staff", w.A);
    await saveProfile(pm, { requestId: rid(), expectedRevision: 0, status: "active", contractStart: "2026-04-01", contractEnd: "2027-02-20", retainerMinor: 25000000, currency: "INR", terms: "Quarterly review" });
    expect((await clientDetail(pm)).profile.retainerMinor).toBe(25000000);
    expect((await clientDetail(staff)).profile).toMatchObject({ retainerMinor: null, currency: null });
    expect(await status(saveProfile(pm, { requestId: rid(), expectedRevision: 0, status: "active", contractStart: null, contractEnd: null, retainerMinor: null, currency: null, terms: "" }))).toBe(409);
    expect((await commercial(await agency("staff"), "2027-02")).lines).toEqual([]);
    expect(await status(clientDetail(await w.ctx("aApprover", w.A)))).toBe(403);
  });
});

describe("Intake", () => {
  let id = "";
  it("asks for a brief, moves its date, chases once an hour and starts the review clock on arrival", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aContrib", w.A);
    id = (await createBrief(pm, { requestId: rid(), projectId: w.pA, kind: "monthly", title: "April brief", dueAt: ist("2027-02-02T18:00:00").toISOString() })).id;
    let b = await getBrief(pm, id);
    await rescheduleBrief(pm, id, { requestId: rid(), expectedRevision: b.revision, dueAt: ist("2027-02-03T18:00:00").toISOString(), ownerUserId: w.users.aContrib.id });
    expect(await status(rescheduleBrief(pm, id, { requestId: rid(), expectedRevision: b.revision, dueAt: null }))).toBe(409);
    await chaseBrief(pm, id, { requestId: rid() });
    expect(await status(chaseBrief(pm, id, { requestId: rid() }))).toBe(409);
    at("2027-02-01T12:30:00");
    expect((await chaseBrief(pm, id, { requestId: rid() })).people).toBe(1);
    b = await getBrief(client, id);
    await submitBrief(client, id, { requestId: rid(), expectedRevision: b.revision, mode: "complete", fields: BRIEF, fileIds: [] });
    // Two working hours from 12:30.
    const row = (await intakeList(await agency("pm"))).items.find((x) => x.id === id)!;
    expect([row.status, row.review_due_at]).toEqual(["submitted", ist("2027-02-01T14:30:00")]);
    // The clock stops at closing time: a brief sent at 17:30 is due at 11:30 the next working day.
    expect(await briefReviewDue(pm, ist("2027-02-05T17:30:00"))).toEqual(ist("2027-02-08T11:30:00"));
    expect((await today(await agency("pm"))).items.find((i) => i.key === `brief:${id}`)).toMatchObject({ mine: true, bucket: "today", action: "Review brief" });
  });
  it("a late review counts against the agency and ends when the brief is reviewed", async () => {
    at("2027-02-02T14:30:00");
    await sweep(); await sweep();
    const pm = await w.ctx("pm", w.A);
    let d = (await listDelays([w.A])).filter((x) => x.brief_id === id);
    expect(d.map((x) => [x.side, x.kind, x.resolved_at])).toEqual([["agency", "intake", null]]);
    const b = await getBrief(pm, id);
    await reviewBrief(pm, id, { requestId: rid(), expectedRevision: b.revision, outcome: "accepted", acceptedFields: [], requestedFields: [] });
    d = (await listDelays([w.A])).filter((x) => x.brief_id === id);
    expect([d[0].opened_at, d[0].resolved_at]).toEqual([ist("2027-02-01T14:30:00"), ist("2027-02-02T14:30:00")]);
  });
  it("an accepted brief changes only through an amendment, and only the client rewrites it", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aContrib", w.A);
    let b = await getBrief(client, id);
    expect(await status(submitBrief(client, id, { requestId: rid(), expectedRevision: b.revision, mode: "complete", fields: BRIEF, fileIds: [] }))).toBe(409);
    await requestAmendment(client, id, { requestId: rid(), expectedRevision: b.revision, reason: "The offer is now 25%" });
    expect((await today(await agency("pm"))).items.some((i) => i.key === `amendment:${id}`)).toBe(true);
    b = await getBrief(pm, id);
    expect(await status(answerAmendment(client, id, { requestId: rid(), expectedRevision: b.revision, allow: true, reason: "ok" }))).toBe(403);
    await answerAmendment(pm, id, { requestId: rid(), expectedRevision: b.revision, allow: true, reason: "Update the offer", dueAt: ist("2027-02-03T18:00:00").toISOString() });
    b = await getBrief(client, id);
    expect(b.status).toBe("clarification_requested");
    await submitBrief(client, id, { requestId: rid(), expectedRevision: b.revision, mode: "complete", fields: { ...BRIEF, offers: { mode: "offer", text: "25% off" } }, fileIds: [] });
    expect((await q(`select seq from portal.brief_submissions where brief_id=$1`, [id])).length).toBe(2);
    b = await getBrief(pm, id);
    await reviewBrief(pm, id, { requestId: rid(), expectedRevision: b.revision, outcome: "accepted", acceptedFields: [], requestedFields: [] });
    expect((await intakeDetail(pm, id)).plan?.projectId).toBe(w.pA);
  });
  it("declining needs a reason, tells the client and can be undone", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    const one = (await createBrief(client, { requestId: rid(), kind: "one_off", title: "Pop-up banner" })).id;
    let b = await getBrief(client, one);
    await submitBrief(client, one, { requestId: rid(), expectedRevision: b.revision, mode: "complete", fields: ONE_OFF, fileIds: [] });
    b = await getBrief(pm, one);
    expect(await status(closeBrief(pm, one, { requestId: rid(), expectedRevision: b.revision, reason: " " }))).toBe(422);
    expect(await status(closeBrief(await w.ctx("staff", w.A), one, { requestId: rid(), expectedRevision: b.revision, reason: "x" }))).toBe(403);
    await closeBrief(pm, one, { requestId: rid(), expectedRevision: b.revision, reason: "Outside the contract" });
    b = await getBrief(client, one);
    expect(b.status).toBe("declined");
    expect((await q(`select 1 from portal.notifications where user_id=$1 and kind='brief.declined'`, [client.user.id])).length).toBe(1);
    await reopenBrief(pm, one, { requestId: rid(), expectedRevision: b.revision });
    b = await getBrief(client, one);
    expect(b.status).toBe("submitted");
    await closeBrief(client, one, { requestId: rid(), expectedRevision: b.revision, reason: "" });
    expect((await getBrief(client, one)).status).toBe("cancelled");
  });
});

describe("Production", () => {
  let d = "", v1 = "";
  const lane = async () => { const b = await board(await agency("pm"), w.A); return [...b.items, ...b.approved].find((x) => x.id === d)?.lane; };
  const cur = async () => (await getDeliverable(await w.ctx("pm", w.A), d)).revision;
  it("goes to a brand manager before quality and release, and nobody approves their own work", async () => {
    at("2027-02-02T15:00:00");
    const pm = await w.ctx("pm", w.A), staff = await w.ctx("staff", w.A), brand = await w.ctx("brand", w.A);
    d = (await createDeliverable(pm, { requestId: rid(), projectId: w.pA, title: "Hero reel", category: "reels", ownerUserId: staff.user.id, estimatedMinutes: 240, internalDue: ist("2027-02-03T18:00:00").toISOString() })).id;
    expect(await lane()).toBe("queued");
    expect(await status(moveCreative(staff, d, { requestId: rid(), to: "internal" }))).toBe(409);
    await moveCreative(staff, d, { requestId: rid(), to: "making" });
    expect(await lane()).toBe("making");
    v1 = (await createVersion(staff, d, { requestId: rid(), fileIds: [await uploadClean(staff, "version")], caption: "c", changeNote: "" })).id;
    expect(await status(signOffQa(pm, v1, { requestId: rid(), checks: { ...PASS } }))).toBe(409);
    await moveCreative(staff, d, { requestId: rid(), to: "internal" });
    expect(await lane()).toBe("internal");
    expect((await today(await agency("brand"))).items.find((i) => i.key === `internal_review:${d}`)?.mine).toBe(true);
    expect((await today(await agency("staff"))).items.find((i) => i.key === `internal_review:${d}`)?.mine).toBe(false);
    expect(await status(decideInternalReview(staff, v1, { requestId: rid(), outcome: "approved", note: "" }))).toBe(403);
    expect(await status(decideInternalReview(brand, v1, { requestId: rid(), outcome: "changes_requested", note: "" }))).toBe(422);
    await moveCreative(staff, d, { requestId: rid(), to: "making" });
    await requestInternalReview(staff, v1, { requestId: rid(), reviewerUserId: brand.user.id });
    await decideInternalReview(brand, v1, { requestId: rid(), outcome: "approved", note: "" });
    expect(await lane()).toBe("quality");
    expect(await status(moveCreative(pm, d, { requestId: rid(), to: "client" }))).toBe(409);
    expect(await status(moveCreative(pm, d, { requestId: rid(), to: "approved" }))).toBe(409);
    await signOffQa(pm, v1, { requestId: rid(), checks: { ...PASS } });
    await publishVersion(pm, v1, { requestId: rid(), reviewerUserId: w.users.aApprover.id, reviewDueAt: ist("2027-02-04T18:00:00").toISOString() });
    expect(await lane()).toBe("client");
  });
  it("nobody passes a version they prepared, and no setting allows it", async () => {
    const brand = await w.ctx("brand", w.A);
    const own = (await createDeliverable(await w.ctx("pm", w.A), { requestId: rid(), projectId: w.pA, title: "Own work", category: "posts" })).id;
    const v = (await createVersion(brand, own, { requestId: rid(), fileIds: [await uploadClean(brand, "version")], caption: "c", changeNote: "" })).id;
    await requestInternalReview(brand, v, { requestId: rid() });
    expect(await status(decideInternalReview(brand, v, { requestId: rid(), outcome: "approved", note: "" }))).toBe(403);
    await q(`update portal.accounts set settings = jsonb_set(settings, '{agency}', '{"selfReview": true}') where id=$1`, [w.A]);
    expect(await status(decideInternalReview(await w.ctx("brand", w.A), v, { requestId: rid(), outcome: "approved", note: "" }))).toBe(403);
    await q(`update portal.accounts set settings = settings - 'agency' where id=$1`, [w.A]);
    expect(await status(archiveCreative(await w.ctx("pm", w.A), own, { requestId: rid() }))).toBe(200);
  });
  it("revisions are due the same day, late ones are the agency's delay, and releasing stops the clock", async () => {
    at("2027-02-03T11:00:00");
    const pm = await w.ctx("pm", w.A), staff = await w.ctx("staff", w.A), brand = await w.ctx("brand", w.A), client = await w.ctx("aApprover", w.A);
    await decide(client, d, { requestId: rid(), expectedRevision: await cur(), versionId: v1, outcome: "changes_requested", note: "Logo bigger", pinIds: [] });
    expect(await lane()).toBe("making");
    expect((await board(await agency("pm"), w.A)).items.find((x) => x.id === d)).toMatchObject({ revising: true, due: ist("2027-02-03T18:00:00") });
    at("2027-02-04T10:30:00");
    await sweep();
    const late = () => listDelays([w.A]).then((r) => r.find((x) => x.deliverable_id === d && x.kind === "revision"));
    expect(await late()).toMatchObject({ side: "agency", resolved_at: null, opened_at: ist("2027-02-03T18:00:00") });
    const v2 = (await createVersion(staff, d, { requestId: rid(), fileIds: [await uploadClean(staff, "version", png(4, 4, [9, 9, 9]))], caption: "c", changeNote: "Logo bigger" })).id;
    await requestInternalReview(staff, v2, { requestId: rid() });
    await decideInternalReview(brand, v2, { requestId: rid(), outcome: "approved", note: "" });
    await signOffQa(pm, v2, { requestId: rid(), checks: { ...PASS } });
    await publishVersion(pm, v2, { requestId: rid(), reviewerUserId: client.user.id, reviewDueAt: ist("2027-02-05T18:00:00").toISOString() });
    expect((await late())?.resolved_at).toEqual(ist("2027-02-04T10:30:00"));
    // The agency's internal steps never reach the client.
    const seen = JSON.stringify(await getDeliverable(client, d));
    expect(seen).not.toMatch(/internal_review|"brand"/);
    await decide(client, d, { requestId: rid(), expectedRevision: await cur(), versionId: v2, outcome: "approved", note: "", pinIds: [] });
    expect(await lane()).toBe("approved");
    expect(await status(archiveCreative(pm, d, { requestId: rid() }))).toBe(409);
  });
  it("comments the agency makes before release stay internal", async () => {
    const pm = await w.ctx("pm", w.A), brand = await w.ctx("brand", w.A), client = await w.ctx("aApprover", w.A);
    const x = (await createDeliverable(pm, { requestId: rid(), projectId: w.pA, title: "Story", category: "stories" })).id;
    const v = (await createVersion(pm, x, { requestId: rid(), fileIds: [await uploadClean(pm, "version", png(5, 5))], caption: "c", changeNote: "" })).id;
    await requestInternalReview(pm, v, { requestId: rid() });
    await addPin(brand, v, { requestId: rid(), slideNo: 1, x: 0.5, y: 0.5, category: "layout", body: "Cheap-looking crop", mentions: [] });
    await decideInternalReview(brand, v, { requestId: rid(), outcome: "approved", note: "" });
    await signOffQa(pm, v, { requestId: rid(), checks: { ...PASS } });
    await publishVersion(pm, v, { requestId: rid(), reviewerUserId: client.user.id, reviewDueAt: ist("2027-02-08T18:00:00").toISOString() });
    expect(JSON.stringify(await getDeliverable(pm, x))).toMatch(/Cheap-looking crop/);
    expect(JSON.stringify(await getDeliverable(client, x))).not.toMatch(/Cheap-looking crop/);
  });
  it("anyone can pick up unowned work, but only the PM changes the rest", async () => {
    const staff = await w.ctx("staff", w.A), brand = await w.ctx("brand", w.A);
    const x = (await createDeliverable(await w.ctx("pm", w.A), { requestId: rid(), projectId: w.pA, title: "Unowned", category: "posts" })).id;
    expect(await status(updateCreative(staff, x, { requestId: rid(), title: "Mine now" }))).toBe(403);
    await updateCreative(staff, x, { requestId: rid(), ownerUserId: staff.user.id });
    expect(await status(updateCreative(brand, x, { requestId: rid(), ownerUserId: brand.user.id }))).toBe(403);
    expect(await status(updateCreative(await w.ctx("pm", w.A), x, { requestId: rid(), ownerUserId: w.users.aApprover.id }))).toBe(422);
  });
});

describe("Schedule and delays", () => {
  let task = "", mine = "";
  it("a committed date moves only when the client agrees; the private date is never shown to them", async () => {
    at("2027-02-08T11:00:00");
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    task = (await createTask(pm, w.pA, { requestId: rid(), title: "Shoot", side: "agency", shared: true, due: ist("2027-02-09T18:00:00").toISOString(), internalDue: ist("2027-02-09T12:00:00").toISOString(), durationMinutes: 480 })).id;
    const t = (await scheduleView(pm)).tasks.find((x) => x.id === task)!;
    expect([t.client, t.internal]).toEqual([ist("2027-02-09T18:00:00"), ist("2027-02-09T12:00:00")]);
    expect(await status(updateTask(pm, task, { requestId: rid(), expectedRevision: t.revision, due: ist("2027-02-12T18:00:00").toISOString() }))).toBe(409);
    expect(JSON.stringify(await timeline(client, w.pA))).not.toMatch(/internal_due|2027-02-09T06:30/);
    const p = await proposeDate(pm, task, { requestId: rid(), proposedDue: ist("2027-02-11T18:00:00").toISOString(), reason: "Studio is booked" });
    await withdrawProposal(pm, p.id, { requestId: rid() });
    expect(await status(decideDate(client, p.id, { requestId: rid(), expectedRevision: 0, outcome: "accepted", note: "" }))).toBe(409);
    expect((await scheduleView(pm)).tasks.find((x) => x.id === task)!.client).toEqual(ist("2027-02-09T18:00:00"));
  });
  it("opens a delay on the right side, and agreeing a new date closes the agency's", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    mine = (await createTask(pm, w.pA, { requestId: rid(), title: "Send product samples", side: "client", shared: true, due: ist("2027-02-09T18:00:00").toISOString() })).id;
    at("2027-02-10T10:00:00");
    await sweep();
    const of = async (id: string) => (await listDelays([w.A])).find((x) => x.task_id === id)!;
    expect([(await of(task)).side, (await of(mine)).side]).toEqual(["agency", "client"]);
    const p = await proposeDate(pm, task, { requestId: rid(), proposedDue: ist("2027-02-12T18:00:00").toISOString(), reason: "Studio is booked" });
    const rev = (await q<{ revision: number }>(`select revision from portal.date_proposals where id=$1`, [p.id]))[0].revision;
    await decideDate(client, p.id, { requestId: rid(), expectedRevision: rev, outcome: "accepted", note: "" });
    expect((await of(task)).resolution).toBe("New date agreed");
    // The client's project page offers "Finish" on their own open task only.
    const project = (await q<{ project_id: string }>(`select project_id from portal.tasks where id=$1`, [mine]))[0].project_id;
    const shown = (await projectDetail(client, project)).tasks as unknown as { id: string; can_finish: boolean }[];
    expect([shown.find((t) => t.id === mine)?.can_finish, shown.find((t) => t.id === task)?.can_finish]).toEqual([true, false]);
    await completeClientTask(client, mine, { requestId: rid(), done: true });
    expect((await of(mine)).resolved_at).toEqual(ist("2027-02-10T10:00:00"));
    expect(await status(completeClientTask(client, task, { requestId: rid(), done: true }))).toBe(404);
  });
  it("the client questions a delay; only a PM or admin corrects it, with a reason, and the original is kept", async () => {
    const pm = await w.ctx("pm", w.A), staff = await w.ctx("staff", w.A), client = await w.ctx("aApprover", w.A);
    const b = (await listDelays([w.A])).find((x) => x.task_id === mine)!;
    expect(await status(disputeDelay(pm, b.id, { requestId: rid(), note: "x" }))).toBe(403);
    expect(await status(disputeDelay(await w.ctx("bClient", w.B), b.id, { requestId: rid(), note: "x" }))).toBe(404);
    await disputeDelay(client, b.id, { requestId: rid(), note: "We sent them on the 9th" });
    expect(await status(disputeDelay(client, b.id, { requestId: rid(), note: "again" }))).toBe(409);
    expect((await today(await agency("pm"))).items.some((i) => i.key === `dispute:${b.id}`)).toBe(true);
    expect(await status(correctDelay(client, b.id, { requestId: rid(), notADelay: true, reason: "x" }))).toBe(403);
    expect(await status(correctDelay(staff, b.id, { requestId: rid(), notADelay: true, reason: "x" }))).toBe(403);
    expect(await status(correctDelay(pm, b.id, { requestId: rid(), notADelay: true, reason: "" }))).toBe(422);
    await correctDelay(pm, b.id, { requestId: rid(), side: "external", reason: "The courier was late" });
    let now = (await listDelays([w.A])).find((x) => x.id === b.id)!;
    expect(now).toMatchObject({ side: "external", dispute_answer: "The courier was late" });
    expect(now.corrections[0].before.side).toBe("client");
    await disputeDelay(client, b.id, { requestId: rid(), note: "Still wrong" });
    await answerDispute(pm, b.id, { requestId: rid(), answer: "Courier confirmed it" });
    await correctDelay(pm, b.id, { requestId: rid(), notADelay: true, reason: "Agreed on a call" });
    now = (await listDelays([w.A])).find((x) => x.id === b.id)!;
    expect([!!now.voided_at, now.corrections.length]).toEqual([true, 2]);
    expect((await timeline(client, w.pA)).blockers.some((x) => x.id === b.id)).toBe(false);
  });
  it("shows what a late brief moves without saving anything", async () => {
    const pm = await w.ctx("pm", w.A);
    const c = await createMonthlyCampaign(pm, { requestId: rid(), period: "2027-06", published: true });
    expect((await q<{ due_at: Date }>(`select due_at from portal.briefs where id=$1`, [c.briefId!]))[0].due_at).toEqual(ist("2027-04-22T18:00:00"));
    const brief = (await q<{ id: string }>(`select id from portal.tasks where project_id=$1 and template_step='brief'`, [c.id]))[0].id;
    const before = await q(`select id, original_due, agreed_due from portal.tasks where project_id=$1 order by id`, [c.id]);
    const r = await lateInput(pm, brief, 5);
    expect(r.changed.length).toBeGreaterThan(1);
    expect(r.changed.some((x) => x.breaks)).toBe(true);
    expect(await q(`select id, original_due, agreed_due from portal.tasks where project_id=$1 order by id`, [c.id])).toEqual(before);
  });
  it("compares lost working time by side, counting overlapping delays once", async () => {
    const r = (await delaysBySide(await agency("pm"), "2027-02", w.A)).clients[0];
    // Client: the story review due on the 8th at closing time, so all of the 9th.
    // Agency: brief review 8 h (1 Feb 14:30 to 2 Feb 14:30), revision 30 min (4 Feb from 10:00), shoot nothing before the office opened on the 10th.
    expect(r.minutes).toEqual({ client: 480, agency: 510, external: 0 });
    expect(r.delays).toEqual({ client: 1, agency: 3, external: 0 });
    expect(r.kept.intake).toEqual([1, 2]);
  });
});

describe("Commercial", () => {
  it("prices an extra with a history, and turns an approved one into work once", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    const line = await saveScopeLine(pm, { requestId: rid(), period: "2027-02", category: "posts", originalUnits: 4 });
    const c = await requestChange(client, { requestId: rid(), scopeLineId: line.id, units: 2, reason: "Store opening" });
    const rev = async () => (await commercial(await agency("pm"), "2027-02")).changes.find((x) => x.id === c.id)!;
    expect(await status(createWork(pm, c.id, { requestId: rid(), projectId: w.pA, cards: true }))).toBe(409);
    await quoteChange(pm, c.id, { requestId: rid(), expectedRevision: (await rev()).revision, costMinor: 900000, currency: "INR", scheduleImpact: "None", estimatedMinutes: 300 });
    await quoteChange(pm, c.id, { requestId: rid(), expectedRevision: (await rev()).revision, costMinor: 800000, currency: "INR", scheduleImpact: "None", estimatedMinutes: 300 });
    expect((await rev()).quotes.map((x) => x.cost_minor)).toEqual([800000, 900000]);
    expect(await status(decideQuote(pm, c.id, { requestId: rid(), expectedRevision: (await rev()).revision, outcome: "approved" }))).toBe(403);
    await decideQuote(client, c.id, { requestId: rid(), expectedRevision: (await rev()).revision, outcome: "approved", note: "Go ahead" });
    expect((await today(await agency("pm"))).items.some((i) => i.key === `new_work:${c.id}`)).toBe(true);
    const made = await createWork(pm, c.id, { requestId: rid(), projectId: w.pA, cards: true });
    expect(made.cards).toBe(2);
    expect(await status(createWork(pm, c.id, { requestId: rid(), projectId: w.pA, cards: true }))).toBe(409);
    expect((await today(await agency("pm"))).items.some((i) => i.key === `new_work:${c.id}`)).toBe(false);
  });
});

describe("Team", () => {
  it("adds up estimates, keeps unknown ones apart, and takes absences off capacity", async () => {
    at("2027-03-01T11:00:00");
    const pm = await w.ctx("pm", w.A), staff = w.users.staff.id;
    const mk = (title: string, estimatedMinutes: number | null, due = "2027-03-03T18:00:00") => createTask(pm, w.pA, { requestId: rid(), title, side: "agency", shared: false, ownerUserId: staff, due: ist(due).toISOString(), estimatedMinutes });
    const base = (await team(await agency("pm"), "2027-03-01")).people.find((p) => p.id === staff)!;
    await mk("Edit reel", 600); await mk("Mystery", null);
    let me = (await team(await agency("pm"), "2027-03-01")).people.find((p) => p.id === staff)!;
    expect([me.load - base.load, me.unestimated - base.unestimated, me.capacity]).toEqual([600, 1, 5 * 480]);
    const a = await agency("staff");
    expect(await status(addAbsence(a, { requestId: rid(), userId: w.users.pm.id, from: "2027-03-03", to: "2027-03-03", kind: "leave", note: "" }))).toBe(403);
    const off = await addAbsence(a, { requestId: rid(), userId: staff, from: "2027-03-03", to: "2027-03-04", kind: "leave", note: "", coverUserId: w.users.brand.id });
    expect(await status(addAbsence(a, { requestId: rid(), userId: staff, from: "2027-03-04", to: "2027-03-05", kind: "leave", note: "" }))).toBe(409);
    me = (await team(await agency("pm"), "2027-03-01")).people.find((p) => p.id === staff)!;
    expect(me.capacity).toBe(3 * 480);
    expect(await status(coverAbsence(a, off.id, { requestId: rid() }))).toBe(403);
    expect(await coverAbsence(await agency("pm"), off.id, { requestId: rid() })).toMatchObject({ moved: 2, left: 0 });
    expect((await team(await agency("pm"), "2027-03-01")).work.filter((x) => ["Edit reel", "Mystery"].includes(x.title)).every((x) => x.ownerId === w.users.brand.id)).toBe(true);
  });
  it("counts work on a client the viewer can't see without naming it", async () => {
    await createTask(await w.ctx("pm", w.B), w.pB, { requestId: rid(), title: "Hidden B work", side: "agency", shared: false, ownerUserId: w.users.pm.id, due: ist("2027-03-02T18:00:00").toISOString(), estimatedMinutes: 120 });
    const seen = await team(await agency("staff"), "2027-03-01");
    expect(seen.people.find((p) => p.id === w.users.pm.id)).toMatchObject({ elsewhere: 120 });
    expect(JSON.stringify(seen)).not.toMatch(/Hidden B work/);
  });
});

describe("Reporting", () => {
  it("keeps a draft private until it is published, exactly once", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    const facts = await reportFacts(pm, "2027-02");
    expect(facts.find((f) => f.label === "Delivered against scope")?.value).toBe("0 of 6");
    expect((await reportFacts(pm, "2026-01"))).toEqual([]); // no data, so nothing rather than zeros
    const base = { period: "2027-02", title: "February", summary: "Good month", highlights: facts.slice(0, 2), dataAsOf: "2027-02-28" };
    const s = await saveReportDraft(pm, { requestId: rid(), ...base });
    expect(await status(saveReportDraft(pm, { requestId: rid(), ...base }))).toBe(409);
    expect(await status(saveReportDraft(await w.ctx("staff", w.A), { requestId: rid(), ...base }))).toBe(403);
    const { listPublishedReports } = await import("@/lib/server/services/collab");
    expect(await listPublishedReports(client)).toEqual([]);
    const s2 = await saveReportDraft(pm, { requestId: rid(), id: s.id, expectedRevision: s.revision, ...base, summary: "Great month" });
    expect(await status(publishReportDraft(pm, s.id, { requestId: rid(), expectedRevision: s.revision }))).toBe(409);
    const p = await publishReportDraft(pm, s.id, { requestId: rid(), expectedRevision: s2.revision });
    expect((await publishReportDraft(pm, s.id, { requestId: rid(), expectedRevision: s2.revision })).id).toBe(p.id);
    expect((await listPublishedReports(client)).map((r) => r.summary)).toEqual(["Great month"]);
    expect(await status(discardReportDraft(pm, s.id, { requestId: rid() }))).toBe(409);
    expect((await reporting(await agency("pm"), "2027-02")).drafts).toEqual([]);
  });
});

describe("Clients and Admin", () => {
  it("health is made of the reasons listed beside it", async () => {
    at("2027-03-01T11:00:00");
    const c = (await clientsView(await agency("pm"))).clients.find((x) => x.id === w.A)!;
    expect(c.health.level).toBe("risk");
    expect(c.health.reasons).toContain("Contract has ended");
  });
  it("notes and contacts are agency-only", async () => {
    const staff = await w.ctx("staff", w.A), client = await w.ctx("aApprover", w.A);
    await addNote(staff, { requestId: rid(), body: "Prefers calls before noon" });
    await saveContact(staff, { requestId: rid(), name: "Store lead", roleTitle: "Retail", email: "store@example.com", phone: "", note: "", primary: true });
    expect(await status(addNote(client, { requestId: rid(), body: "x" }))).toBe(403);
    const d = await clientDetail(staff);
    expect([d.notes.length, d.contacts[0].is_primary]).toEqual([1, true]);
  });
  const setup: ClientSetup = { workDays: [1, 2, 3, 4, 5], open: "10:00", close: "18:00", holidays: [], anyApproverCanDecide: false, portalEnabled: true, briefReviewMinutes: 240, internalReview: true };
  it("a PM can become the first admin only while there is none, and the last admin can't be removed", async () => {
    expect(await status(adminView(await agency("staff")))).toBe(403);
    expect(await status(claimAdmin(await agency("staff"), { requestId: rid() }))).toBe(403);
    expect((await adminView(await agency("pm"))).canClaim).toBe(true);
    expect(await status(createClientAccount(await agency("pm"), { requestId: rid(), name: "New", timezone: "Asia/Kolkata", setup, pmUserId: w.users.pm.id }))).toBe(403);
    await claimAdmin(await agency("pm"), { requestId: rid() });
    expect(await status(claimAdmin(await agency("pm"), { requestId: rid() }))).toBe(409);
    expect(await status(setAdmin(await agency("pm"), w.users.pm.id, { requestId: rid(), admin: false }))).toBe(409);
    expect(await status(setAdmin(await agency("pm"), w.users.aApprover.id, { requestId: rid(), admin: true }))).toBe(404);
  });
  it("creates a client, changes its rules with a revision check and always keeps a PM on it", async () => {
    const pm = await agency("pm");
    const c = await createClientAccount(pm, { requestId: rid(), name: `${w.tag} New client`, timezone: "Asia/Kolkata", setup, pmUserId: w.users.pm.id });
    expect((await agency("pm")).ids).toContain(c.id);
    const a = await agency("pm");
    const save = (expectedRevision: number, s: Partial<ClientSetup> = {}) => saveClientSetup(a, c.id, { requestId: rid(), expectedRevision, name: `${w.tag} New client`, timezone: "Asia/Kolkata", setup: { ...setup, ...s } });
    const r = (await adminView(a)).clients.find((x) => x.id === c.id)!.revision;
    await save(r, { briefReviewMinutes: 120 });
    expect(await status(save(r))).toBe(409);
    expect(await status(save(r + 1, { close: "09:00" }))).toBe(422);
    expect((await adminView(a)).clients.find((x) => x.id === c.id)!.setup.briefReviewMinutes).toBe(120);
    expect(await status(saveMembership(a, c.id, { requestId: rid(), userId: w.users.pm.id, role: "agency_member", capabilities: [], active: true }))).toBe(409);
    await saveMembership(a, c.id, { requestId: rid(), userId: w.users.staff.id, role: "agency_member", capabilities: ["brand_manager", "client_admin"], active: true });
    expect((await w.ctx("staff", c.id)).capabilities).toEqual(["brand_manager"]);
    await saveMembership(a, c.id, { requestId: rid(), userId: w.users.staff.id, role: "agency_member", capabilities: [], active: false });
    expect(await status(w.ctx("staff", c.id))).toBe(404);
  });
  it("a template change applies to new campaigns only", async () => {
    const a = await agency("pm"), pm = await w.ctx("pm", w.A);
    expect(await status(saveTemplate(a, { requestId: rid(), expectedRevision: 0, rules: { ...DEFAULT_RULES, briefDay: 40 } }))).toBe(422);
    await saveTemplate(a, { requestId: rid(), expectedRevision: 0, rules: { ...DEFAULT_RULES, briefDay: 20 } });
    const c = await createMonthlyCampaign(pm, { requestId: rid(), period: "2027-07", published: true });
    const due = async (id: string) => (await q<{ due_at: Date }>(`select due_at from portal.briefs where project_id=$1`, [id]))[0].due_at;
    expect(await due(c.id)).toEqual(ist("2027-05-20T18:00:00"));
    const june = (await q<{ id: string }>(`select id from portal.projects where account_id=$1 and period='2027-06'`, [w.A]))[0].id;
    expect(await due(june)).toEqual(ist("2027-04-22T18:00:00"));
  });
  it("the menu badge counts only the person's own list", async () => {
    const a = await agency("brand"), b = await badge(a);
    expect(b.waiting).toBe((await today(a)).items.filter((i) => i.mine).length);
  });
});
