import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "@/lib/server/db";
import { setFakeNow } from "@/lib/server/clock";
import { ApiError } from "@/lib/server/errors";
import type { AccessCtx } from "@/lib/server/access";
import { createDeliverable, createVersion, decide, getDeliverable, publishVersion, signOffQa } from "@/lib/server/services/reviews";
import { deliveryBook, getScope, recordDelivery, removeDelivery, saveScopeLine } from "@/lib/server/services/scope";
import { buildDisplay } from "@/lib/server/services/assistant";
import { closePool, dropWorld, ist, makeWorld, png, rid, uploadClean } from "./fixture";

type World = Awaited<ReturnType<typeof makeWorld>>;
let w: World;
const status = async (p: Promise<unknown>) => {
  try { await p; return 200; } catch (e) { if (e instanceof ApiError) return e.status; throw e; }
};
const PASS = { spelling: "pass", logo: "pass", palette: "pass", offer: "pass", dimensions: "pass", product: "pass" } as const;

async function release(pm: AccessCtx, staff: AccessCtx, deliverableId: string, note: string) {
  const f = await uploadClean(staff, "version", png(4, 4, [Math.floor(Math.random() * 255), 80, 80]));
  const v = await createVersion(staff, deliverableId, { requestId: rid(), fileIds: [f], caption: "Caption", changeNote: note });
  await signOffQa(pm, v.id, { requestId: rid(), checks: { ...PASS } });
  await publishVersion(pm, v.id, { requestId: rid(), reviewerUserId: w.users.aApprover.id, reviewDueAt: ist("2027-02-10T18:00:00").toISOString() });
  return v.id;
}

beforeAll(async () => { w = await makeWorld(); setFakeNow(ist("2027-02-02T10:00:00")); });
afterAll(async () => { await dropWorld(w); await closePool(); });

describe("Stage C: approvals are real records only", () => {
  let deliverableId = "";
  it("V1 gets feedback, V2 is approved, V3 starts unapproved and inherits nothing", async () => {
    const pm = await w.ctx("pm", w.A), staff = await w.ctx("staff", w.A), client = await w.ctx("aApprover", w.A);
    deliverableId = (await createDeliverable(pm, { requestId: rid(), projectId: w.pA, title: "February hero post", category: "posts" })).id;
    const v1 = await release(pm, staff, deliverableId, "First version");
    let d = await getDeliverable(client, deliverableId);
    await decide(client, deliverableId, { requestId: rid(), expectedRevision: d.revision, versionId: v1, outcome: "changes_requested", note: "Brighter background", pinIds: [] });
    const v2 = await release(pm, staff, deliverableId, "Brighter background");
    d = await getDeliverable(client, deliverableId);
    // The agency can't approve on the client's behalf.
    expect(await status(decide(pm, deliverableId, { requestId: rid(), expectedRevision: d.revision, versionId: v2, outcome: "approved", note: "", pinIds: [] }))).toBe(403);
    await decide(client, deliverableId, { requestId: rid(), expectedRevision: d.revision, versionId: v2, outcome: "approved", note: "", pinIds: [] });
    const f = await uploadClean(staff, "version", png(4, 4, [10, 10, 10]));
    const v3 = await createVersion(staff, deliverableId, { requestId: rid(), fileIds: [f], caption: "Resize", changeNote: "Story size" });
    type V = { id: string; seq: number; status: string; decision: { outcome: string; decided_by: string } | null };
    const agency = await getDeliverable(pm, deliverableId);
    const av = agency.versions as unknown as V[];
    expect(av.map(v => [v.seq, v.status, v.decision?.outcome ?? null])).toEqual([[1, "changes_requested", "changes_requested"], [2, "approved", "approved"], [3, "draft", null]]);
    expect(av[1].decision?.decided_by).toBe("aApprover");
    expect(agency.released_version_id).toBe(v2);
    // The client sees only what was published to them: V1 and V2, with real decisions; no sample entries.
    const seen = await getDeliverable(client, deliverableId);
    const sv = seen.versions as unknown as V[];
    expect(sv.map(v => v.seq)).toEqual([1, 2]);
    expect(sv.every(v => v.id !== v3.id)).toBe(true);
    expect(seen.rounds).toBe(1);
  });
});

describe("Stage C: monthly scope ledger", () => {
  it("28 committed and 24 delivered leaves 4 remaining at 86%; retries and revisions never double count", async () => {
    const pm = await w.ctx("pm", w.A), staff = await w.ctx("staff", w.A), client = await w.ctx("aApprover", w.A);
    const line = await saveScopeLine(pm, { requestId: rid(), period: "2027-02", category: "Posts", originalUnits: 28 });
    expect(await status(saveScopeLine(pm, { requestId: rid(), period: "2027-02", category: "posts", originalUnits: 30 }))).toBe(409);
    expect(await status(saveScopeLine(client, { requestId: rid(), period: "2027-02", category: "reels", originalUnits: 3 }))).toBe(403);
    expect(await status(saveScopeLine(pm, { requestId: rid(), period: "2027-02", category: "reels", originalUnits: -1 }))).toBe(422);
    // 24 approved deliverables, recorded once each.
    const approved: string[] = [];
    for (let i = 0; i < 24; i++) {
      const id = (await createDeliverable(pm, { requestId: rid(), projectId: w.pA, title: `Post ${i + 1}`, category: "posts" })).id;
      approved.push(id);
    }
    // Synthetic approved releases (the full review loop is covered above and in portal.test.ts).
    for (const id of approved) {
      const f = await uploadClean(staff, "version", png(4, 4, [1, 2, 3]));
      const v = await createVersion(staff, id, { requestId: rid(), fileIds: [f], caption: "c", changeNote: "n" });
      await q(`update portal.versions set status='approved', published_at=now() where id=$1`, [v.id]);
      await q(`update portal.deliverables set released_version_id=$2 where id=$1`, [id, v.id]);
    }
    const reqId = rid();
    await recordDelivery(pm, approved[0], { requestId: reqId, scopeLineId: line.id });
    expect((await recordDelivery(pm, approved[0], { requestId: reqId, scopeLineId: line.id })).replayed).toBe(true); // network retry
    expect((await recordDelivery(pm, approved[0], { requestId: rid(), scopeLineId: line.id })).recorded).toBe(false); // second click
    for (const id of approved.slice(1)) await recordDelivery(pm, id, { requestId: rid(), scopeLineId: line.id });
    const s = await getScope(client, "2027-02");
    expect(s.lines[0]).toMatchObject({ original: 28, delivered: 24, remaining: 4 });
    expect(Math.round(s.lines[0].fulfilment! * 100)).toBe(86);
    // A later revision of a counted deliverable doesn't add a unit.
    const f = await uploadClean(staff, "version", png(4, 4, [9, 9, 9]));
    await createVersion(staff, approved[0], { requestId: rid(), fileIds: [f], caption: "c", changeNote: "revision" });
    expect((await getScope(client, "2027-02")).lines[0].delivered).toBe(24);
    // One deliverable can't count in two lines.
    const reels = await saveScopeLine(pm, { requestId: rid(), period: "2027-02", category: "reels", originalUnits: 0 });
    expect(await status(recordDelivery(pm, approved[1], { requestId: rid(), scopeLineId: reels.id }))).toBe(409);
    // Unapproved work can't be counted.
    const draft = (await createDeliverable(pm, { requestId: rid(), projectId: w.pA, title: "Draft", category: "posts" })).id;
    expect(await status(recordDelivery(pm, draft, { requestId: rid(), scopeLineId: line.id }))).toBe(409);
    expect(await status(recordDelivery(client, approved[1], { requestId: rid(), scopeLineId: line.id }))).toBe(403);
    // Assistant display reads the same ledger.
    const kpis = await buildDisplay(client, { component: "kpis", dataset: "scope", from: "2027-02", to: null });
    expect(kpis).toMatchObject({ kind: "kpis" });
    expect(kpis && kpis.kind === "kpis" && kpis.items.find(i => i.label === "Fulfilment")?.value).toBe("86%");
    // Removing a mistaken delivery restores the remaining count; the book lists candidates.
    await removeDelivery(pm, approved[23], { requestId: rid(), scopeLineId: line.id });
    expect((await getScope(client, "2027-02")).lines.find(l => l.category === "posts")).toMatchObject({ delivered: 23, remaining: 5 });
    expect((await deliveryBook(pm, "2027-02")).candidates.map(c => c.id)).toContain(approved[23]);
  });

  it("zero commitment shows no rate, and over-delivery is reported without a negative remaining", async () => {
    const pm = await w.ctx("pm", w.A), client = await w.ctx("aApprover", w.A);
    const s = await getScope(client, "2027-02");
    const reels = s.lines.find(l => l.category === "reels")!;
    expect(reels).toMatchObject({ original: 0, delivered: 0, remaining: 0, fulfilment: null });
    const small = await saveScopeLine(pm, { requestId: rid(), period: "2027-03", category: "stories", originalUnits: 1 });
    const ids = (await q<{ id: string }>(`select d.id from portal.deliverables d where d.account_id=$1 and d.released_version_id is not null and not exists (select 1 from portal.deliveries x where x.deliverable_id=d.id) limit 2`, [w.A])).map(r => r.id);
    expect(ids.length).toBe(2);
    for (const id of ids) await recordDelivery(pm, id, { requestId: rid(), scopeLineId: small.id });
    const l = (await getScope(client, "2027-03")).lines[0];
    expect(l).toMatchObject({ original: 1, delivered: 2, remaining: 0, unauthorised: 1, originalOverflow: 1 });
    expect(l.fulfilment).toBe(1);
    const updated = await saveScopeLine(pm, { requestId: rid(), period: "2027-03", category: "stories", originalUnits: 2, expectedRevision: 1 });
    expect(updated.revision).toBe(2);
    expect(await status(saveScopeLine(pm, { requestId: rid(), period: "2027-03", category: "stories", originalUnits: 3, expectedRevision: 1 }))).toBe(409);
  });
});
