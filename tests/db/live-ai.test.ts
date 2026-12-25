// Opt-in live check of report extraction through the real pipeline and the real model:
//   PORTAL_LIVE_AI=1 npx vitest run --config vitest.db.config.mts tests/db/live-ai.test.ts
// Synthetic PDF only. Never runs in the normal suite.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { completeUpload, createUpload, putUploadContent } from "@/lib/server/services/files";
import { getSocialReport, performance, publishSocialReport, submitReport, updateDraft } from "@/lib/server/services/social-reports";
import { closePool, dropWorld, makeWorld, rid } from "./fixture";

const live = process.env.PORTAL_LIVE_AI === "1";
let w: Awaited<ReturnType<typeof makeWorld>>;
beforeAll(async () => { if (live) w = await makeWorld(); });
afterAll(async () => { if (live) await dropWorld(w); await closePool(); });

// Page 1 has no text layer for the figures (drawn as vector glyph-free bars + an image-like layout
// the text parser can't read); page 2 is ordinary text.
async function syntheticDeck() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const p1 = pdf.addPage([595, 842]);
  p1.drawText("Synthetic Brand Ltd - monthly highlights, November 2026", { x: 40, y: 790, size: 14, font });
  p1.drawText("INSTAGRAM", { x: 40, y: 750, size: 12, font });
  ([["Total plays", 73120], ["Accounts reached", 40655], ["Content interactions", 3302]] as const).forEach(([label, v], i) => {
    const y = 690 - i * 60;
    p1.drawText(label, { x: 40, y: y + 8, size: 11, font });
    p1.drawRectangle({ x: 190, y, width: v / 250, height: 26, color: rgb(0.85, 0.3, 0.4) });
    p1.drawText(v.toLocaleString("en-US"), { x: 200 + v / 250, y: y + 8, size: 11, font });
  });
  const p2 = pdf.addPage([595, 842]);
  p2.drawText("Facebook\nViews: 21,040\nReach: 12,300\nFollowers: not available this month", { x: 40, y: 780, size: 12, font, lineHeight: 20 });
  return new Uint8Array(await pdf.save());
}

describe.skipIf(!live)("live AI report extraction (real model, synthetic PDF)", () => {
  it("upload → real model draft → review → publish → client performance", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    const bytes = await syntheticDeck();
    const u = await createUpload(pm, { filename: "synthetic-deck.pdf", mime: "application/pdf", bytes: bytes.byteLength, purpose: "reference" });
    await putUploadContent(pm, u.id, bytes);
    await completeUpload(pm, u.id);
    const t0 = Date.now();
    const r = await submitReport(pm, { fileId: u.id, requestId: rid() });
    const row = (p: string, k: string) => r.metrics.find((m) => m.platform === p && m.key === k);
    console.log(`live: ${Date.now() - t0} ms, extractor ${r.extractor}, status ${r.status}, problem ${r.problem ?? "none"}`);
    for (const m of r.metrics) console.log(`  ${m.platform}:${m.key} = ${m.value ?? "null"} (p.${m.page}, ${m.source}, ${m.status})`);
    expect(r.status).toBe("draft");
    expect(r.problem ?? null).toBeNull();
    expect(r.extractor).toMatch(/openai:/);
    expect(r.period).toBe("2026-11");
    expect(row("Instagram", "views")?.value).toBe(73120);
    expect(row("Instagram", "reach")?.value).toBe(40655);
    expect(row("Instagram", "interactions")?.value).toBe(3302);
    expect(row("Facebook", "views")?.value).toBe(21040);
    expect(row("Facebook", "reach")?.value).toBe(12300);
    expect(row("Facebook", "followers")?.value ?? null).toBeNull(); // not printed → never a number
    // Nothing the model read is publishable until a person confirms it.
    const ai = r.metrics.filter((m) => m.source === "ai");
    expect(ai.length).toBeGreaterThan(0);
    expect(ai.every((m) => m.status === "uncertain")).toBe(true);
    await expect(publishSocialReport(pm, r.id, { requestId: rid(), expectedRevision: r.revision })).rejects.toMatchObject({ status: 422 });
    const uncertain = r.metrics.filter((m) => m.status === "uncertain");
    const reviewed = await updateDraft(pm, r.id, {
      requestId: rid(), expectedRevision: r.revision,
      confirm: uncertain.filter((m) => m.value != null).map(({ platform, key }) => ({ platform, key })),
      remove: uncertain.filter((m) => m.value == null).map(({ platform, key }) => ({ platform, key })),
    });
    const pub = await publishSocialReport(pm, r.id, { requestId: rid(), expectedRevision: reviewed.revision });
    expect(pub.status).toBe("published");
    expect((await getSocialReport(client, r.id)).status).toBe("published");
    const perf = await performance(client, "2026-11", "2026-11");
    expect(JSON.stringify(perf)).toContain("73120");
  }, 120_000);
});
