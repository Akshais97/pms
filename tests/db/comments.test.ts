// F1: files, links, tasks and forwards from comments, with the rules on who may see and do what.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "@/lib/server/db";
import { ApiError } from "@/lib/server/errors";
import { agencyCtx } from "@/lib/server/agency";
import type { AccessCtx } from "@/lib/server/access";
import { assignFromMessage, forwardMessage } from "@/lib/server/services/comments";
import { completeUpload, createUpload, listFiles, putUploadContent, readableFile, streamFile } from "@/lib/server/services/files";
import { getMessages, listThreads, postMessage } from "@/lib/server/services/threads";
import { addPin, createDeliverable, createVersion } from "@/lib/server/services/reviews";
import { projectDetail } from "@/lib/server/services/workspace";
import { today } from "@/lib/server/services/agency/today";
import { removeObject } from "@/lib/server/storage";
import { zip } from "../files";
import { closePool, dropWorld, ist, makeWorld, png, rid, uploadClean } from "./fixture";

type World = Awaited<ReturnType<typeof makeWorld>>;
let w: World, pm: AccessCtx, staff: AccessCtx, client: AccessCtx, approver: AccessCtx, thread: string, hidden: string;
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof ApiError ? e.status : Promise.reject(e)));
const say = async (ctx: AccessCtx, to: string, body: string, attachments: string[] = []) => (await postMessage(ctx, to, { requestId: rid(), body, mentions: [], parentId: null, attachments })).id;
const send = async (ctx: AccessCtx, name: string, mime: string, bytes: Uint8Array) => { const u = await createUpload(ctx, { filename: name, mime, bytes: bytes.byteLength, purpose: "comment" }); await putUploadContent(ctx, u.id, bytes); await completeUpload(ctx, u.id); return u.id; };
const notices = async (user: string, kind: string) => (await q(`select title, body, link from portal.notifications where user_id=$1 and kind=$2 order by created_at`, [w.users[user].id, kind])) as { title: string; body: string; link: string }[];

beforeAll(async () => {
  w = await makeWorld();
  [pm, staff, client, approver] = await Promise.all([w.ctx("pm", w.A), w.ctx("staff", w.A), w.ctx("aContrib", w.A), w.ctx("aApprover", w.A)]);
  const mk = async (p: string) => (await q(`insert into portal.threads(tenant_id, account_id, project_id, title, anchor_kind, anchor_id) values ($1,$2,$3,'Overall','project',$3) returning id`, [w.t1, w.A, p]))[0].id as string;
  thread = await mk(w.pA); hidden = await mk(w.pAHidden);
});
afterAll(async () => { await dropWorld(w); await closePool(); });

describe("files in comments", () => {
  it("sends a file, lists it in Files and lets the other side open it", async () => {
    const f = await send(staff, "Plan.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", zip({ "[Content_Types].xml": "<x/>", "word/document.xml": "<w/>" }));
    // Until it is sent, it belongs to the person who picked it.
    expect(await status(readableFile(client, f))).toBe(404);
    expect((await listFiles(client)).some((x) => x.id === f)).toBe(false);
    await say(staff, thread, "", [f]);
    expect(await status(readableFile(client, f))).toBe(200);
    expect((await listFiles(client)).find((x) => x.id === f)).toMatchObject({ purpose: "comment", filename: "Plan.docx" });
    const m = (await getMessages(client, thread)).items.at(-1)!;
    expect(m).toMatchObject({ body: "Attached: Plan.docx", attachments: [{ id: f, name: "Plan.docx" }] });
    // Never another client, whatever ID they try.
    expect(await status(readableFile(await w.ctx("bClient", w.B), f))).toBe(404);
  });
  it("streams sound in parts, as players ask for it", async () => {
    const f = await send(client, "note.webm", "audio/webm", new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...Array(60).fill(7)]));
    await say(client, thread, "Listen", [f]);
    const r = await streamFile(staff, f, false, "bytes=0-3");
    expect([r.status, r.headers.get("content-range"), (await r.arrayBuffer()).byteLength]).toEqual([206, "bytes 0-3/64", 4]);
    // A file that is gone from storage says so. It isn't a server fault, and the record stays.
    await removeObject((await readableFile(staff, f)).storage_key);
    await expect(streamFile(staff, f, false)).rejects.toMatchObject({ status: 404, code: "file_missing" });
  });
  it("keeps to 30 MB, known kinds and real contents", async () => {
    expect(await status(createUpload(staff, { filename: "big.mp4", mime: "video/mp4", bytes: 30 * 1024 * 1024 + 1, purpose: "comment" }))).toBe(422);
    expect(await status(createUpload(staff, { filename: "ok.mp4", mime: "video/mp4", bytes: 30 * 1024 * 1024, purpose: "comment" }))).toBe(200);
    expect(await status(createUpload(staff, { filename: "run.exe", mime: "application/x-msdownload", bytes: 10, purpose: "comment" }))).toBe(422);
    expect(await status(send(staff, "fake.webm", "audio/webm", new TextEncoder().encode("<script>alert(1)</script>")))).toBe(422);
  });
  it("only sends the sender's own files, and only ones that finished", async () => {
    const other = await send(client, "mine.png", "image/png", png());
    expect(await status(say(staff, thread, "theirs", [other]))).toBe(422);
    const half = await createUpload(staff, { filename: "half.png", mime: "image/png", bytes: 80, purpose: "comment" });
    expect(await status(say(staff, thread, "not ready", [half.id]))).toBe(422);
    expect(await status(say(staff, thread, "   "))).toBe(422);
  });
  it("keeps files on an internal pin away from the client", async () => {
    const d = (await createDeliverable(pm, { requestId: rid(), projectId: w.pA, title: "Pin files", category: "posts" })).id;
    const v = (await createVersion(staff, d, { requestId: rid(), fileIds: [await uploadClean(staff, "version")], caption: "c", changeNote: "" })).id;
    const f = await send(staff, "ref.png", "image/png", png(6, 6));
    await addPin(staff, v, { requestId: rid(), slideNo: 1, x: 0.5, y: 0.5, category: "design", body: "", mentions: [], attachments: [f] });
    expect(await status(readableFile(client, f))).toBe(404);
    expect((await listFiles(client)).some((x) => x.id === f)).toBe(false);
    expect(await status(readableFile(pm, f))).toBe(200);
  });
});

describe("tasks from comments", () => {
  it("lets a project manager give the client or the team a task, linked to the comment", async () => {
    const m = await say(client, thread, "Please send the [price list](https://a.example/p) by Friday");
    const key = rid(), give = { requestId: key, title: "Send the price list", side: "agency" as const, ownerUserId: staff.user.id, due: ist("2026-12-22T17:00:00").toISOString(), shared: true };
    const t = await assignFromMessage(pm, m, give);
    expect((await assignFromMessage(pm, m, give)).id).toBe(t.id);
    const row = (await q(`select owner_user_id, source_message_id, shared from portal.tasks where id=$1`, [t.id]))[0];
    expect(row).toMatchObject({ owner_user_id: staff.user.id, source_message_id: m, shared: true });
    expect((await getMessages(client, thread)).tasks.find((x) => x.id === t.id)).toBeTruthy();
    const c = await assignFromMessage(pm, m, { requestId: rid(), title: "Confirm prices", side: "client", ownerUserId: client.user.id });
    expect((await projectDetail(client, w.pA)).tasks.some((x) => x.id === c.id)).toBe(true);
  });
  it("keeps staff tasks inside the agency and refuses to give the client work", async () => {
    const m = await say(client, thread, "Can the logo be bigger?");
    const t = await assignFromMessage(staff, m, { requestId: rid(), title: "Bigger logo", side: "agency", ownerUserId: pm.user.id, shared: true });
    expect((await projectDetail(client, w.pA)).tasks.some((x) => x.id === t.id)).toBe(false);
    expect((await getMessages(client, thread)).tasks.some((x) => x.id === t.id)).toBe(false);
    expect((await getMessages(staff, thread)).tasks.some((x) => x.id === t.id)).toBe(true);
    expect(await status(assignFromMessage(staff, m, { requestId: rid(), title: "x", side: "client", ownerUserId: client.user.id }))).toBe(403);
  });
  it("turns a client's ask into a request the project manager picks up", async () => {
    const m = await say(client, thread, "We need a story too");
    expect(await status(assignFromMessage(client, m, { requestId: rid(), title: "A story", side: "agency", ownerUserId: staff.user.id }))).toBe(422);
    const t = await assignFromMessage(client, m, { requestId: rid(), title: "A story", side: "agency", due: ist("2026-12-23T17:00:00").toISOString() });
    // The wish is written down, never a date the agency has agreed to.
    expect((await q(`select owner_user_id, original_due, agreed_due from portal.tasks where id=$1`, [t.id]))[0]).toEqual({ owner_user_id: null, original_due: null, agreed_due: null });
    expect((await notices("pm", "work.requested")).some((n) => n.title.includes("A story"))).toBe(true);
    const items = (await today(await agencyCtx(w.users.pm), w.A)).items;
    expect(items.find((x) => x.id === t.id)).toBeTruthy();
    expect(await status(assignFromMessage(client, m, { requestId: rid(), title: "To B", side: "client", ownerUserId: w.users.bClient.id }))).toBe(422);
  });
  it("hides a comment and its actions from anyone outside the conversation", async () => {
    const m = await say(staff, hidden, "Not published yet");
    expect(await status(assignFromMessage(client, m, { requestId: rid(), title: "x", side: "client", ownerUserId: client.user.id }))).toBe(404);
    expect(await status(forwardMessage(client, m, { requestId: rid(), userIds: [approver.user.id] }))).toBe(404);
    expect(await status(forwardMessage(await w.ctx("bClient", w.B), m, { requestId: rid(), userIds: [w.users.pm.id] }))).toBe(404);
  });
});

describe("forwarding", () => {
  it("sends a notice with the words and a link that opens the message", async () => {
    const m = await say(client, thread, "Prices changed"), key = rid();
    await forwardMessage(staff, m, { requestId: key, userIds: [pm.user.id, approver.user.id], note: "For you" });
    await forwardMessage(staff, m, { requestId: key, userIds: [pm.user.id, approver.user.id], note: "For you" });
    const got = (await notices("aApprover", "forward")).filter((n) => n.body.includes("Prices changed"));
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ title: "staff sent you a message", link: expect.stringContaining(`m=${m}`) });
  });
  it("never carries an agency-only comment to the client", async () => {
    const m = await say(staff, hidden, "Internal: cost is high");
    expect(await status(forwardMessage(staff, m, { requestId: rid(), userIds: [client.user.id] }))).toBe(422);
    expect(await status(forwardMessage(staff, m, { requestId: rid(), userIds: [], threadId: thread }))).toBe(422);
    expect(await status(forwardMessage(staff, m, { requestId: rid(), userIds: [pm.user.id] }))).toBe(200);
    expect((await notices("aContrib", "forward")).some((n) => n.body.includes("cost is high"))).toBe(false);
  });
  it("copies files with the message, once, into another conversation", async () => {
    const f = await send(client, "photo.png", "image/png", png(7, 7)), m = await say(client, thread, "The photo", [f]);
    const other = (await q(`insert into portal.threads(tenant_id, account_id, project_id, title, anchor_kind, anchor_id) values ($1,$2,$3,'Website','project',$3) returning id`, [w.t1, w.A, w.pA2]))[0].id as string;
    const r = await forwardMessage(staff, m, { requestId: rid(), userIds: [], threadId: other });
    expect((await getMessages(approver, other)).items.find((x) => x.id === r.messageId)).toMatchObject({ body: "The photo", forwarded_author: "aContrib", attachments: [{ id: f }] });
    expect(await status(forwardMessage(staff, m, { requestId: rid(), userIds: [], threadId: thread }))).toBe(422);
    expect(await status(forwardMessage(staff, m, { requestId: rid(), userIds: [w.users.bClient.id] }))).toBe(422);
  });
  it("leaves a message that was taken back out of the thread and the unread count", async () => {
    const before = (await listThreads(approver)).find((t) => t.id === thread)!.unread as number;
    const m = await say(staff, thread, "Oops");
    expect((await listThreads(approver)).find((t) => t.id === thread)!.unread).toBe(before + 1);
    await q(`update portal.messages set removed_at=now() where id=$1`, [m]);
    expect((await listThreads(approver)).find((t) => t.id === thread)!.unread).toBe(before);
    expect((await getMessages(approver, thread)).items.some((x) => x.id === m)).toBe(false);
    expect(await status(forwardMessage(staff, m, { requestId: rid(), userIds: [pm.user.id] }))).toBe(404);
  });
});
