import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { q } from "@/lib/server/db";
import { setFakeNow } from "@/lib/server/clock";
import { ApiError } from "@/lib/server/errors";
import type { AccessCtx } from "@/lib/server/access";
import { completeUpload, createUpload, putUploadContent, readableFile } from "@/lib/server/services/files";
import { addMeetingItem, campaignCalendar, completeMeetingItem, confirmLive, convertFollowUp, createMeeting, listMeetings, schedulePublish } from "@/lib/server/services/collab";
import { createDeliverable, createVersion, decide, getDeliverable, publishVersion, signOffQa } from "@/lib/server/services/reviews";
import { updateTask } from "@/lib/server/services/planning";
import { calendarEvents } from "@/lib/server/services/workspace";
import { addBrandAsset, listBrandHub, shareBrandAsset } from "@/lib/server/services/brand-hub";
import { closePool, dropWorld, ist, makeWorld, png, rid, uploadClean } from "./fixture";

type World = Awaited<ReturnType<typeof makeWorld>>;
let w: World;
const status = async (p: Promise<unknown>) => {
  try { await p; return 200; } catch (e) { if (e instanceof ApiError) return e.status; throw e; }
};
const PASS = { spelling: "pass", logo: "pass", palette: "pass", offer: "pass", dimensions: "pass", product: "pass" } as const;
async function upload(ctx: AccessCtx, bytes: Uint8Array, mime: string, purpose: "brand" | "reference" = "brand", name = "asset") {
  const u = await createUpload(ctx, { filename: name, mime, bytes: bytes.byteLength, purpose });
  await putUploadContent(ctx, u.id, bytes);
  await completeUpload(ctx, u.id);
  return u.id;
}

beforeAll(async () => { w = await makeWorld(); setFakeNow(ist("2027-01-04T10:00:00")); });
afterAll(async () => { await dropWorld(w); await closePool(); });

describe("Stage E: campaign calendar", () => {
  let d = "", v1 = "", v2 = "";
  it("schedules a specific creative revision with campaign, channel, format and caption; state follows that revision's real approval", async () => {
    const pm = await w.ctx("pm", w.A), staff = await w.ctx("staff", w.A), client = await w.ctx("aApprover", w.A);
    d = (await createDeliverable(pm, { requestId: rid(), projectId: w.pA, title: "Republic Day reel", category: "reels" })).id;
    v1 = (await createVersion(staff, d, { requestId: rid(), fileIds: [await uploadClean(staff, "version", png(4, 4, [5, 5, 5]))], caption: "c", changeNote: "v1" })).id;
    await signOffQa(pm, v1, { requestId: rid(), checks: { ...PASS } });
    await publishVersion(pm, v1, { requestId: rid(), reviewerUserId: w.users.aApprover.id, reviewDueAt: ist("2027-01-08T18:00:00").toISOString() });
    await schedulePublish(pm, d, { requestId: rid(), publishAt: ist("2027-01-26T09:00:00").toISOString(), channel: "Instagram Reel", format: "Reel", campaign: "Republic Day", note: "Caption: Freedom in every thread", versionId: v1 });
    expect(await status(schedulePublish(pm, d, { requestId: rid(), publishAt: ist("2027-01-26T09:00:00").toISOString(), channel: "", versionId: v1 }))).toBe(422);
    expect(await status(schedulePublish(client, d, { requestId: rid(), publishAt: null, channel: "" }))).toBe(403);
    const range = [ist("2027-01-01T00:00:00"), ist("2027-01-31T23:59:00")] as const;
    let cal = await campaignCalendar(client, ...range);
    expect(cal.scheduled[0]).toMatchObject({ campaign: "Republic Day", channel: "Instagram Reel", format: "Reel", note: "Caption: Freedom in every thread", state: "in_review", version: 1, localDate: "2027-01-26" });
    // Approving V1 makes the scheduled post approved; a newer unapproved V2 doesn't change the pinned revision.
    const dd = await getDeliverable(client, d);
    await decide(client, d, { requestId: rid(), expectedRevision: dd.revision, versionId: v1, outcome: "approved", note: "", pinIds: [] });
    v2 = (await createVersion(staff, d, { requestId: rid(), fileIds: [await uploadClean(staff, "version", png(4, 4, [6, 6, 6]))], caption: "c", changeNote: "v2" })).id;
    cal = await campaignCalendar(client, ...range);
    expect(cal.scheduled[0]).toMatchObject({ state: "approved", version: 1 });
    // Pinning the unapproved V2 shows it as not approved, with no inherited approval.
    await schedulePublish(pm, d, { requestId: rid(), publishAt: ist("2027-01-26T09:00:00").toISOString(), channel: "Instagram Reel", versionId: v2 });
    expect((await campaignCalendar(pm, ...range)).scheduled[0]).toMatchObject({ state: "in_production", version: 2 });
    await schedulePublish(pm, d, { requestId: rid(), publishAt: ist("2027-01-26T09:00:00").toISOString(), channel: "Instagram Reel", versionId: v1 });
    // Filters.
    expect((await campaignCalendar(client, ...range, { channel: "Facebook" })).scheduled).toHaveLength(0);
    expect((await campaignCalendar(client, ...range, { campaign: "Republic Day", state: "approved" })).scheduled).toHaveLength(1);
  });

  it("time passing never marks a post live; a person confirms it with the actual time and optional URL", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    const range = [ist("2027-01-01T00:00:00"), ist("2027-01-31T23:59:00")] as const;
    setFakeNow(ist("2027-01-26T12:00:00"));
    let p = (await campaignCalendar(client, ...range)).scheduled[0];
    expect(p.state).toBe("awaiting_confirmation");
    expect(p.wentLiveAt).toBeNull();
    expect(await status(confirmLive(pm, d, { requestId: rid(), expectedRevision: p.revision, wentLiveAt: ist("2027-01-26T13:00:00").toISOString() }))).toBe(422); // future
    expect(await status(confirmLive(pm, d, { requestId: rid(), expectedRevision: p.revision, wentLiveAt: ist("2027-01-26T09:05:00").toISOString(), postUrl: "javascript:alert(1)" }))).toBe(422);
    expect(await status(confirmLive(client, d, { requestId: rid(), expectedRevision: p.revision, wentLiveAt: ist("2027-01-26T09:05:00").toISOString() }))).toBe(403);
    await confirmLive(pm, d, { requestId: rid(), expectedRevision: p.revision, wentLiveAt: ist("2027-01-26T09:05:00").toISOString(), postUrl: "https://instagram.com/p/abc123" });
    expect(await status(confirmLive(pm, d, { requestId: rid(), expectedRevision: p.revision, wentLiveAt: null }))).toBe(409); // stale
    p = (await campaignCalendar(client, ...range)).scheduled[0];
    expect(p).toMatchObject({ state: "live", wentLiveAt: ist("2027-01-26T09:05:00").toISOString(), wentLiveBy: "pm", postUrl: "https://instagram.com/p/abc123" });
    // An unapproved creative can't be confirmed live.
    const other = (await createDeliverable(pm, { requestId: rid(), projectId: w.pA, title: "Draft post", category: "posts" })).id;
    await schedulePublish(pm, other, { requestId: rid(), publishAt: ist("2027-01-25T09:00:00").toISOString(), channel: "Instagram" });
    const o = (await campaignCalendar(pm, ...range)).scheduled.find(x => x.id === other)!;
    expect(o.state).toBe("planned");
    expect(await status(confirmLive(pm, other, { requestId: rid(), expectedRevision: o.revision, wentLiveAt: ist("2027-01-25T09:00:00").toISOString() }))).toBe(409);
  });
});

describe("Stage E: meetings and the overall calendar", () => {
  it("calendar shows meetings, follow-ups and go-lives; a follow-up becomes one task and then follows it", async () => {
    setFakeNow(ist("2027-01-10T10:00:00"));
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A), other = await w.ctx("bClient", w.B);
    const m = await createMeeting(client, { requestId: rid(), title: "February planning", startsAt: ist("2027-01-12T15:00:00").toISOString(), durationMinutes: 45, location: "Meet", agenda: "", projectId: w.pA, attendeeIds: [w.users.pm.id] });
    const item = await addMeetingItem(client, m.id, { requestId: rid(), kind: "action", body: "Share February product list", ownerUserId: w.users.aContrib.id, dueAt: ist("2027-01-15T18:00:00").toISOString() });
    const events = await calendarEvents(client, ist("2027-01-01T00:00:00"), ist("2027-01-31T23:59:00"));
    expect(events.find(e => e.kind === "meeting")).toMatchObject({ id: m.id, localDate: "2027-01-12" });
    expect(events.find(e => e.kind === "follow_up")).toMatchObject({ id: item.id, localDate: "2027-01-15", status: "open" });
    expect(events.find(e => e.kind === "go_live" && e.title.includes("Republic Day reel"))).toMatchObject({ localDate: "2027-01-26", status: "live", title: "Go live on Instagram Reel: Republic Day reel" });
    expect(events.find(e => e.kind === "go_live" && e.title.includes("Draft post"))).toMatchObject({ localDate: "2027-01-25", status: "scheduled" });
    expect((await calendarEvents(other, ist("2027-01-01T00:00:00"), ist("2027-01-31T23:59:00"))).length).toBe(0);
    // Conversion: PM only, idempotent, no duplicate task.
    expect(await status(convertFollowUp(client, item.id, { requestId: rid(), projectId: w.pA }))).toBe(403);
    const t1 = await convertFollowUp(pm, item.id, { requestId: rid(), projectId: w.pA });
    const t2 = await convertFollowUp(pm, item.id, { requestId: rid(), projectId: w.pA });
    expect(t2).toMatchObject({ taskId: t1.taskId, created: false });
    expect((await q(`select 1 from portal.tasks where title='Share February product list'`)).length).toBe(1);
    const task = (await q<{ side: string; owner_user_id: string; original_due: Date; revision: number }>(`select side, owner_user_id, original_due, revision from portal.tasks where id=$1`, [t1.taskId]))[0];
    expect(task).toMatchObject({ side: "client", owner_user_id: w.users.aContrib.id });
    expect(task.original_due.toISOString()).toBe(ist("2027-01-15T18:00:00").toISOString());
    // Calendar shows it once, as the task deadline; the meeting item can't be ticked separately.
    const after = await calendarEvents(client, ist("2027-01-01T00:00:00"), ist("2027-01-31T23:59:00"));
    expect(after.filter(e => e.title.includes("Share February product list")).map(e => e.kind)).toEqual(["deadline"]);
    expect(await status(completeMeetingItem(await w.ctx("aContrib", w.A), item.id, { requestId: rid(), done: true }))).toBe(409);
    await updateTask(pm, t1.taskId, { requestId: rid(), expectedRevision: task.revision, stage: "complete" });
    const listed = (await listMeetings(client)).meetings.find(x => x.id === m.id)!.actions[0];
    expect(listed).toMatchObject({ task_id: t1.taskId, task_stage: "complete" });
    expect(listed.done_at).not.toBeNull();
  });
});

describe("Stage E: Brand Hub", () => {
  it("agency assets are private until a revision is shared; revisions keep history; downloads are checked", async () => {
    const pm = await w.ctx("pm", w.A), staff = await w.ctx("staff", w.A), client = await w.ctx("aApprover", w.A), contrib = await w.ctx("aContrib", w.A), other = await w.ctx("bClient", w.B);
    const f1 = await upload(staff, png(8, 8, [200, 0, 0]), "image/png", "brand", "logo.png");
    const a = await addBrandAsset(staff, { requestId: rid(), fileId: f1, folder: "Logos", title: "Primary logo" });
    expect(await status(addBrandAsset(staff, { requestId: rid(), fileId: f1, folder: "Logos" }))).toBe(409);
    let hub = await listBrandHub(client);
    expect(hub.assets).toHaveLength(0);
    expect(await status(readableFile(client, f1))).toBe(404);
    expect(await status(shareBrandAsset(client, f1, { requestId: rid(), shared: true }))).toBe(403);
    await shareBrandAsset(pm, f1, { requestId: rid(), shared: true });
    hub = await listBrandHub(client);
    expect(hub.assets[0]).toMatchObject({ folder: "Logos", title: "Primary logo", current: { revision: 1, visibility: "shared", mime: "image/png", owner: "staff", sharedBy: "pm" } });
    expect(hub.assets[0].current.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await readableFile(client, f1)).id).toBe(f1);
    expect(await status(readableFile(other, f1))).toBe(404);
    // Revision 2 isn't shared until someone shares it; the client keeps seeing revision 1.
    const f2 = await upload(staff, png(8, 8, [0, 200, 0]), "image/png", "brand", "logo-v2.png");
    await addBrandAsset(staff, { requestId: rid(), fileId: f2, assetId: a.assetId });
    expect((await listBrandHub(pm)).assets[0]).toMatchObject({ current: { revision: 2, visibility: "agency_only" } });
    expect((await listBrandHub(pm)).assets[0].revisions.map(r => [r.revision, r.superseded])).toEqual([[2, false], [1, true]]);
    expect((await listBrandHub(client)).assets[0].current.revision).toBe(1);
    expect(await status(readableFile(client, f2))).toBe(404);
    await shareBrandAsset(pm, f2, { requestId: rid(), shared: true });
    expect((await listBrandHub(client)).assets[0].revisions.map(r => r.revision)).toEqual([2, 1]);
    // A client's own brand upload is visible to their team and the agency.
    const cf = await upload(contrib, png(6, 6, [1, 2, 3]), "image/png", "brand", "store-photo.png");
    await addBrandAsset(contrib, { requestId: rid(), fileId: cf, folder: "Store photos" });
    expect((await listBrandHub(client)).assets.find(x => x.folder === "Store photos")?.current.visibility).toBe("client_upload");
    expect((await readableFile(client, cf)).id).toBe(cf);
    expect(await status(addBrandAsset(contrib, { requestId: rid(), fileId: await upload(contrib, png(6, 6, [9, 9, 9]), "image/png"), assetId: a.assetId }))).toBe(404); // can't revise agency assets
  });

  it("refuses PDFs with active content and records why; plain PDFs pass", async () => {
    const staff = await w.ctx("staff", w.A);
    const plain = await PDFDocument.create();
    plain.addPage().drawText("Brand guidelines", { x: 40, y: 700 });
    const ok = await upload(staff, new Uint8Array(await plain.save()), "application/pdf", "brand", "guidelines.pdf");
    expect((await q<{ scan_result: string }>(`select scan_result from portal.files where id=$1`, [ok]))[0].scan_result).toMatch(/^clean:.*pdf-structure/);
    const js = await PDFDocument.create();
    js.addPage();
    js.catalog.set(PDFName.of("OpenAction"), js.context.obj({ Type: "Action", S: "JavaScript", JS: PDFString.of("app.alert(1)") }));
    const bytes = new Uint8Array(await js.save({ useObjectStreams: false }));
    const u = await createUpload(staff, { filename: "bad.pdf", mime: "application/pdf", bytes: bytes.byteLength, purpose: "brand" });
    await putUploadContent(staff, u.id, bytes);
    const err = await completeUpload(staff, u.id).catch(e => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.fieldErrors.file).toMatch(/active content \(script\)/);
    expect((await q<{ state: string; scan_result: string }>(`select state, scan_result from portal.files where id=$1`, [u.id]))[0]).toEqual({ state: "rejected", scan_result: "active_content:script" });
  });
});
