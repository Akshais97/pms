import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import { q } from "@/lib/server/db";
import { setFakeNow } from "@/lib/server/clock";
import { ApiError } from "@/lib/server/errors";
import { createBrief, getBrief, submitBrief } from "@/lib/server/services/briefs";
import { createDeliverable, createVersion, getDeliverable } from "@/lib/server/services/reviews";
import { qaHistory, qaRequirements, runQa } from "@/lib/server/services/creative-qa";
import { dailyBriefing } from "@/lib/server/services/assistant";
import { closePool, dropWorld, ist, makeWorld, rid, uploadClean } from "./fixture";

type World = Awaited<ReturnType<typeof makeWorld>>;
let w: World;
const status = async (p: Promise<unknown>) => {
  try { await p; return 200; } catch (e) { if (e instanceof ApiError) return e.status; throw e; }
};
/** A real, plain PNG of this size. */
const sized = (wd: number, ht: number) => sharp({ create: { width: wd, height: ht, channels: 3, background: { r: wd % 255, g: ht % 255, b: 7 } } }).png().toBuffer();

beforeAll(async () => { w = await makeWorld(); setFakeNow(ist("2027-01-05T10:00:00")); });
afterAll(async () => { await dropWorld(w); await closePool(); });

describe("Stage F: Creative QA", () => {
  it("loads the brief's offer, checks files deterministically, stores findings with the revision and approves nothing", async () => {
    const pm = await w.ctx("pm", w.A), staff = await w.ctx("staff", w.A), client = await w.ctx("aContrib", w.A);
    const briefId = (await createBrief(pm, { requestId: rid(), projectId: w.pA, kind: "monthly", title: "Jan brief", ownerUserId: w.users.aContrib.id })).id;
    const b = await getBrief(client, briefId);
    await submitBrief(client, briefId, { requestId: rid(), expectedRevision: b.revision, mode: "complete", fileIds: [], fields: {
      collections: "Winter linen", offers: { mode: "offer", text: "Flat 20% off, code LINEN20" }, budget: { mode: "none" }, festiveDates: { mode: "none" }, objective: "Sales" } });
    const d = (await createDeliverable(pm, { requestId: rid(), projectId: w.pA, title: "Offer post", category: "posts" })).id;
    // Real pictures of these sizes: the scan refuses one whose header lies.
    const v = await createVersion(staff, d, { requestId: rid(), fileIds: [await uploadClean(staff, "version", await sized(1080, 1080)), await uploadClean(staff, "version", await sized(1080, 1350))], caption: "Winter linen, flat 20% off", changeNote: "v1" });
    const req = await qaRequirements(pm, v.id);
    expect(req.offerText).toEqual(expect.arrayContaining(["20% off", "LINEN20"]));
    expect(req.source.briefId).toBe(briefId);
    expect(await status(qaRequirements(client, v.id))).toBe(403);
    const reqId = rid();
    const run = await runQa(pm, v.id, { requestId: reqId, add: { sizes: [{ width: 1080, height: 1080 }] } });
    expect((await runQa(pm, v.id, { requestId: reqId, add: { sizes: [{ width: 1080, height: 1080 }] } })).id).toBe(run.id);
    const f = (check: string, slide?: number) => run.findings.find((x) => x.check === check && x.slide === slide)?.result;
    expect([f("dimensions", 1), f("dimensions", 2), f("aspect", 2)]).toEqual(["pass", "fail", "fail"]);
    expect(run.findings.filter((x) => x.check === "offer").map((x) => [x.detail.includes("LINEN20"), x.result])).toEqual(expect.arrayContaining([[true, "fail"], [false, "pass"]]));
    expect(run.extractor).toBe("deterministic-v1");
    const stored = await q<{ manifest_hash: string; brief_id: string }>(`select manifest_hash, brief_id from portal.qa_runs where id=$1`, [run.id]);
    expect(stored[0]).toEqual({ manifest_hash: run.manifestHash, brief_id: briefId });
    // Nothing was signed off or approved.
    const after = await getDeliverable(pm, d);
    expect((after.versions as unknown as { status: string; qa_signed: boolean }[])[0]).toMatchObject({ status: "draft", qa_signed: false });
    expect((await qaHistory(pm, v.id))[0]).toMatchObject({ id: run.id, current: true });
  });

  it("the on-demand briefing reads today's records in the workspace time zone", async () => {
    const client = await w.ctx("aContrib", w.A);
    setFakeNow(ist("2027-01-08T08:00:00"));
    const b = await dailyBriefing(client);
    expect(b.date).toBe("2027-01-08");
    expect(b.lines.length).toBeGreaterThanOrEqual(2);
    expect(b.lines.join(" ")).not.toMatch(/undefined|NaN/);
  });
});

describe("Stage G: scheduler leases", () => {
  it("two workers running at once never run the same job twice; the lease frees after the run", async () => {
    const { withLease } = await import("@/lib/server/services/jobs");
    let runs = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const first = withLease("test-lease", 60_000, async () => { runs++; await gate; return "first"; });
    await new Promise((r) => setTimeout(r, 50));
    expect(await withLease("test-lease", 60_000, async () => { runs++; return "second"; })).toBeNull();
    release();
    expect(await first).toBe("first");
    expect(await withLease("test-lease", 60_000, async () => { runs++; return "third"; })).toBe("third");
    expect(runs).toBe(2);
  });
});
