import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { one, q } from "@/lib/server/db";
import { setFakeNow } from "@/lib/server/clock";
import { ApiError } from "@/lib/server/errors";
import type { AccessCtx } from "@/lib/server/access";
import { completeUpload, createUpload, putUploadContent, readableFile } from "@/lib/server/services/files";
import { listPublishedReports, publishReport } from "@/lib/server/services/collab";
import { exportCsv, reportFilters } from "@/lib/server/services/reports";
import { ask } from "@/lib/server/services/assistant";
import {
  extractReport, getSocialReport, listSocialReports, performance, publishSocialReport, resumeExtractions, retryExtraction,
  reviseSocialReport, socialSource, submitReport, unpublishSocialReport, updateDraft,
} from "@/lib/server/services/social-reports";
import type { Extractor } from "@/lib/server/services/report-extract";
import { closePool, dropWorld, ist, makeWorld, rid } from "./fixture";

type World = Awaited<ReturnType<typeof makeWorld>>;
let w: World;
const status = async (p: Promise<unknown>) => {
  try { await p; return 200; } catch (e) { if (e instanceof ApiError) return e.status; throw e; }
};

async function pdf(pages: string[]) {
  const doc = await PDFDocument.create();
  for (const text of pages) doc.addPage().drawText(text, { x: 30, y: 740, size: 11, lineHeight: 18 });
  return new Uint8Array(await doc.save());
}
async function upload(ctx: AccessCtx, bytes: Uint8Array, name = "report.pdf", mime = "application/pdf") {
  const u = await createUpload(ctx, { filename: name, mime, bytes: bytes.byteLength, purpose: "reference" });
  await putUploadContent(ctx, u.id, bytes);
  await completeUpload(ctx, u.id);
  return u.id;
}
const SEPT = ["Instagram, September 1 - September 30, 2026\nViews: 120,400\nReach: 5,000\nInteractions: 3,210", "Facebook\nViews: 80,000\nReach: 40,000"];
const OCT = ["Instagram, October 1 - October 31, 2026\nViews: 150,500\nReach: 61,000", "Facebook\nViews: 60,000"];
const value = (r: { metrics: { platform: string; key: string; value: number | null }[] }, platform: string, key: string) => r.metrics.find(m => m.platform === platform && m.key === key)?.value;

beforeAll(async () => { w = await makeWorld(); });
afterAll(async () => { await dropWorld(w); await closePool(); });

describe("Stage A: published report dates and attachments", () => {
  it("accepts today's date in the workspace time zone at 00:30 local and rejects a future date", async () => {
    const pm = await w.ctx("pm", w.A);
    setFakeNow(ist("2026-12-19T00:30:00")); // still 18 Dec in UTC
    const r = await publishReport(pm, { requestId: rid(), period: "2026-11", title: "November", summary: "", highlights: [], dataAsOf: "2026-12-19" });
    const row = await one<{ data_as_of: Date; d: string }>(`select data_as_of, to_char(data_as_of_date,'YYYY-MM-DD') d from portal.published_reports where id=$1`, [r.id]);
    expect(row!.d).toBe("2026-12-19");
    expect(row!.data_as_of.getTime()).toBeLessThanOrEqual(ist("2026-12-19T00:30:00").getTime());
    expect(await status(publishReport(pm, { requestId: rid(), period: "2026-11", title: "x", summary: "", highlights: [], dataAsOf: "2026-12-20" }))).toBe(422);
    setFakeNow(ist("2026-12-18T12:00:00"));
  });

  it("clients download PDFs attached to reports they can see; drafts, unattached and cross-workspace files stay private", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aContrib", w.A), other = await w.ctx("bClient", w.B), pmB = await w.ctx("pm", w.B);
    const attached = await upload(pm, await pdf(["Monthly summary"]));
    const loose = await upload(pm, await pdf(["Internal working file"]));
    const hidden = await upload(pm, await pdf(["Hidden project report"]));
    await publishReport(pm, { requestId: rid(), period: "2026-11", title: "With PDF", summary: "", highlights: [], dataAsOf: "2026-12-01", fileId: attached });
    await publishReport(pm, { requestId: rid(), period: "2026-11", title: "Unpublished project", summary: "", highlights: [], dataAsOf: "2026-12-01", fileId: hidden, projectId: w.pAHidden });
    expect((await readableFile(client, attached)).id).toBe(attached);
    expect(await status(readableFile(client, loose))).toBe(404);
    expect(await status(readableFile(client, hidden))).toBe(404);
    expect(await status(readableFile(other, attached))).toBe(404);
    expect(await status(readableFile(pmB, attached))).toBe(404);
    expect((await listPublishedReports(client)).some(r => r.file_id === attached)).toBe(true);
  });

  it("client members can't publish agency reports", async () => {
    const approver = await w.ctx("aApprover", w.A);
    expect(await status(publishReport(approver, { requestId: rid(), period: "2026-11", title: "Mine", summary: "", highlights: [], dataAsOf: "2026-12-01" }))).toBe(403);
  });
});

describe("Stage D: extraction, review, publication and one performance dataset", () => {
  let septId = "";

  it("a known text PDF becomes a draft the client can't see, with figures and source pages", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    const r = await submitReport(pm, { fileId: await upload(pm, await pdf(SEPT)), requestId: rid() });
    septId = r.id;
    expect(r).toMatchObject({ status: "draft", period: "2026-09", problem: null });
    expect(value(r, "Instagram", "views")).toBe(120400);
    expect(r.metrics.find(m => m.key === "views" && m.platform === "Facebook")?.page).toBe(2);
    expect(r.extractor).toBe("pdf-text-v1");
    expect((await listSocialReports(client)).items.map(i => i.id)).not.toContain(r.id);
    expect(await status(getSocialReport(client, r.id))).toBe(404);
    expect(await status(socialSource(client, r.id))).toBe(404);
    expect(await status(publishSocialReport(client, r.id, { requestId: rid(), expectedRevision: r.revision }))).toBe(403);
    expect(await status(updateDraft(client, r.id, { requestId: rid(), expectedRevision: r.revision, set: [] }))).toBe(403);
    expect((await performance(client, "2026-09", "2026-09")).latest).toBeNull();
  });

  it("a reviewer corrects a deliberately wrong value, a stale edit conflicts, and only the PM publishes", async () => {
    const pm = await w.ctx("pm", w.A), staff = await w.ctx("staff", w.A);
    const before = await getSocialReport(pm, septId);
    const edited = await updateDraft(staff, septId, { requestId: rid(), expectedRevision: before.revision, set: [{ platform: "Instagram", key: "reach", value: 50000, unit: "count", page: 1 }] });
    expect(await status(updateDraft(staff, septId, { requestId: rid(), expectedRevision: before.revision, set: [] }))).toBe(409);
    const after = await getSocialReport(pm, septId);
    expect(after.metrics.find(m => m.key === "reach" && m.platform === "Instagram")).toMatchObject({ value: 50000, extractedValue: 5000, status: "corrected" });
    expect(await status(publishSocialReport(staff, septId, { requestId: rid(), expectedRevision: edited.revision }))).toBe(403);
    const pub = await publishSocialReport(pm, septId, { requestId: rid(), expectedRevision: edited.revision });
    expect(pub.status).toBe("published");
    expect(await status(updateDraft(staff, septId, { requestId: rid(), expectedRevision: pub.revision, set: [] }))).toBe(409);
  });

  it("the corrected value is the one in the viewer, Channel performance, the CSV and the assistant", async () => {
    const client = await w.ctx("aApprover", w.A);
    const viewer = await getSocialReport(client, septId);
    expect(value(viewer, "Instagram", "reach")).toBe(50000);
    expect(viewer.report.channels.find(c => c.name === "Instagram")?.metrics.find(m => m.key === "reach")?.value).toBe(50000);
    expect((await socialSource(client, septId)).status).toBe(200);
    const perf = await performance(client, "2026-09", "2026-09");
    expect(perf.comparison.find(m => m.platform === "Instagram" && m.key === "reach")?.value).toBe(50000);
    const csv = await (await exportCsv(client, reportFilters(new URLSearchParams({ from: "2026-09-01", to: "2026-09-30" }), client.timezone))).text();
    expect(csv).toContain("2026-09,Instagram,Reach,50000,count");
    expect(csv).not.toContain("Reach,5000,");
    // The assistant reads the same query through a tool; a scripted model asks for September.
    const calls: unknown[] = [];
    const fake = { responses: { create: async (req: { input: unknown[] }) => {
      calls.push(req);
      if (calls.length === 1) return { output: [{ type: "function_call", call_id: "c1", name: "get_performance", arguments: JSON.stringify({ from: "2026-09", to: "2026-09", platform: "Instagram" }) }], output_text: "" };
      const out = JSON.parse((req.input.at(-1) as { output: string }).output);
      const reach = out.figures.find((f: { metric: string }) => f.metric === "Reach").value;
      return { output: [{ type: "message" }], output_text: `Instagram reach in September was ${reach}.` };
    } } } as unknown as Parameters<typeof ask>[2];
    const answer = await ask(client, "What was Instagram reach in September?", fake);
    expect(answer.text).toContain("50000");
    expect(answer.checked).toEqual(["get_performance"]);
  });

  it("missing metrics stay missing: October has no Facebook reach and no Instagram interactions, never zero", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    const r = await submitReport(pm, { fileId: await upload(pm, await pdf(OCT)), requestId: rid() });
    await publishSocialReport(pm, r.id, { requestId: rid(), expectedRevision: r.revision });
    const perf = await performance(client, "2026-09", "2026-10");
    expect(perf.latest).toBe("2026-10");
    expect(perf.comparedWith).toBe("2026-09");
    const ig = (k: string) => perf.comparison.find(m => m.platform === "Instagram" && m.key === k);
    expect(ig("views")?.change).toBeCloseTo((150500 - 120400) / 120400);
    expect(ig("interactions")).toBeUndefined();
    expect(perf.comparison.find(m => m.platform === "Facebook" && m.key === "reach")).toBeUndefined();
    expect((await performance(client, "2026-08", "2026-08")).missing).toEqual(["2026-08"]);
  });

  it("an unknown or scanned layout goes to the configured vision model; its values need review before publishing", async () => {
    const pm = await w.ctx("pm", w.A);
    const fake: Extractor = { responses: { create: async () => ({ output_text: JSON.stringify({ period: "2026-11", metrics: [
      { platform: "Instagram", key: "views", label: "Total plays", value: 99000, unit: "count", page: 1, readable: true },
      { platform: "Instagram", key: "reach", label: "Unique reach", value: null, unit: "count", page: 1, readable: false },
    ] }) }) } } as unknown as Extractor;
    const r = await submitReport(pm, { fileId: await upload(pm, await pdf(["Monthly highlights deck\n(figures shown as charts)"])), requestId: rid() }, { extractor: fake });
    expect(r).toMatchObject({ status: "draft", period: "2026-11", pendingReview: 2 });
    expect(r.extractor).toMatch(/^pdf-text-v1\+openai:/);
    expect(r.metrics.every(m => m.source === "ai" && m.status === "uncertain")).toBe(true);
    expect(await status(publishSocialReport(pm, r.id, { requestId: rid(), expectedRevision: r.revision }))).toBe(422);
    const e1 = await updateDraft(pm, r.id, { requestId: rid(), expectedRevision: r.revision, confirm: [{ platform: "Instagram", key: "views" }], remove: [{ platform: "Instagram", key: "reach" }] });
    expect((await publishSocialReport(pm, r.id, { requestId: rid(), expectedRevision: e1.revision })).status).toBe("published");
  });

  it("without a model a textless PDF becomes an empty draft for manual entry; a model failure is visible, not a crash", async () => {
    const pm = await w.ctx("pm", w.A);
    const manual = await submitReport(pm, { fileId: await upload(pm, await pdf([""])), requestId: rid() });
    expect(manual).toMatchObject({ status: "draft", problem: "no_metrics_found", metrics: [] });
    const broken = { responses: { create: async () => { throw new Error("provider down"); } } } as unknown as Extractor;
    const r = await submitReport(pm, { fileId: await upload(pm, await pdf(["Unfamiliar layout"])), requestId: rid() }, { extractor: broken });
    expect(r).toMatchObject({ status: "draft", problem: "ai_unavailable" });
    expect(await status(publishSocialReport(pm, r.id, { requestId: rid(), expectedRevision: r.revision }))).toBe(422);
  });

  it("extraction failure can be retried safely; repeated submission creates one report", async () => {
    const pm = await w.ctx("pm", w.A);
    const fileId = await upload(pm, await pdf(SEPT));
    const f = await one<{ storage_key: string }>(`select storage_key from portal.files where id=$1`, [fileId]);
    const disk = path.join(process.env.PORTAL_STORAGE_DIR!, f!.storage_key);
    await fs.rename(disk, disk + ".away");
    const reqId = rid();
    const failed = await submitReport(pm, { fileId, requestId: reqId });
    expect(failed).toMatchObject({ status: "failed", problem: "file_unavailable" });
    expect((await submitReport(pm, { fileId, requestId: reqId })).id).toBe(failed.id);
    expect((await submitReport(pm, { fileId, requestId: rid() })).id).toBe(failed.id);
    await fs.rename(disk + ".away", disk);
    const retried = await retryExtraction(pm, failed.id, { requestId: rid() });
    expect(retried).toMatchObject({ status: "draft", period: "2026-09" });
    expect(await status(retryExtraction(pm, failed.id, { requestId: rid() }))).toBe(409);
    expect((await q(`select 1 from portal.social_reports where file_id=$1`, [fileId])).length).toBe(1);
    // A request that died mid-extraction is resumed by the job, with bounded attempts.
    await q(`update portal.social_reports set status='processing', updated_at=now() - interval '10 minutes' where id=$1`, [failed.id]);
    expect((await resumeExtractions()).resumed).toBeGreaterThanOrEqual(1);
    expect((await getSocialReport(pm, failed.id)).status).toBe("draft");
    expect((await extractReport(failed.id)).status).toBe("skipped");
  });

  it("a replacement draft never changes what clients see until it is published, then replaces the month once", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    const draft = await reviseSocialReport(pm, septId, { requestId: rid() });
    expect(draft.id).not.toBe(septId);
    const d = await getSocialReport(pm, draft.id);
    expect(d).toMatchObject({ status: "draft", replacesId: septId });
    const e = await updateDraft(pm, draft.id, { requestId: rid(), expectedRevision: d.revision, set: [{ platform: "Instagram", key: "views", value: 121000, unit: "count", page: 1 }] });
    expect((await performance(client, "2026-09", "2026-09")).comparison.find(m => m.platform === "Instagram" && m.key === "views")?.value).toBe(120400);
    expect(await status(getSocialReport(client, draft.id))).toBe(404);
    await publishSocialReport(pm, draft.id, { requestId: rid(), expectedRevision: e.revision });
    const perf = await performance(client, "2026-09", "2026-09");
    expect(perf.comparison.filter(m => m.platform === "Instagram" && m.key === "views").map(m => m.value)).toEqual([121000]);
    expect((await getSocialReport(pm, septId)).status).toBe("replaced");
    expect(await status(getSocialReport(client, septId))).toBe(404);
    // The replaced revision's source stays intact for the agency.
    expect((await socialSource(pm, septId)).status).toBe(200);
  });

  it("unpublishing removes the figures and the source from the client side", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    const oct = (await listSocialReports(pm)).items.find(i => i.period === "2026-10" && i.status === "published")!;
    await unpublishSocialReport(pm, oct.id, { requestId: rid(), expectedRevision: oct.revision });
    expect(await status(socialSource(client, oct.id))).toBe(404);
    expect((await performance(client, "2026-10", "2026-10")).latest).toBeNull();
    const f = await one<{ file_id: string }>(`select file_id from portal.social_reports where id=$1`, [oct.id]);
    expect(await status(readableFile(client, f!.file_id))).toBe(404);
  });

  it("a client upload is a submission for review: visible to that client, not publishable by them, and the PM is notified", async () => {
    const client = await w.ctx("aContrib", w.A), approver = await w.ctx("aApprover", w.A), other = await w.ctx("bClient", w.B), pm = await w.ctx("pm", w.A);
    const r = await submitReport(client, { fileId: await upload(client, await pdf(SEPT)), requestId: rid() });
    expect(r.status).toBe("draft");
    expect((await listSocialReports(client)).items.map(i => i.id)).toContain(r.id);
    expect((await listSocialReports(approver)).items.map(i => i.id)).not.toContain(r.id);
    expect(await status(getSocialReport(other, r.id))).toBe(404);
    expect(await status(publishSocialReport(client, r.id, { requestId: rid(), expectedRevision: r.revision }))).toBe(403);
    expect((await q(`select 1 from portal.notifications where user_id=$1 and kind='report.submitted'`, [pm.user.id])).length).toBeGreaterThan(0);
  });
});
