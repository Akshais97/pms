// Opt-in live check of the production storage driver against the real private Supabase bucket:
//   PORTAL_LIVE_STORAGE=1 PORTAL_STORAGE_DRIVER=supabase npx vitest run --config vitest.db.config.mts tests/db/live-storage.test.ts
// Isolated database, synthetic files only; every object it creates is removed at the end.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import sharp from "sharp";
import { ApiError } from "@/lib/server/errors";
import { one } from "@/lib/server/db";
import { completeUpload, createUpload, streamFile } from "@/lib/server/services/files";
import { closePool, dropWorld, makeWorld } from "./fixture";

const live = process.env.PORTAL_LIVE_STORAGE === "1" && process.env.PORTAL_STORAGE_DRIVER === "supabase";
let w: Awaited<ReturnType<typeof makeWorld>>;
const keys: string[] = [];
const bucket = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } }).storage.from(process.env.PORTAL_STORAGE_BUCKET ?? "portal-files");
beforeAll(async () => { if (live) w = await makeWorld(); });
afterAll(async () => {
  if (live) {
    if (keys.length) await bucket().remove(keys);
    await dropWorld(w);
  }
  await closePool();
});
const status = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { if (e instanceof ApiError) return e.status; throw e; } };

/** The browser path: PUT straight to the signed URL, with no API key. */
async function browserUpload(ctx: Parameters<typeof createUpload>[0], bytes: Uint8Array, mime: string, name: string) {
  const u = await createUpload(ctx, { filename: name, mime, bytes: bytes.byteLength, purpose: "brand" });
  expect(u.uploadMethod).toBe("PUT");
  expect(u.uploadUrl).toMatch(/^https:\/\/.+\/storage\/v1\/object\/upload\/sign\//);
  const put = await fetch(u.uploadUrl, { method: "PUT", body: Buffer.from(bytes), headers: { "Content-Type": "application/octet-stream", "x-upsert": "false" } });
  expect(put.ok).toBe(true);
  const row = await one<{ storage_key: string }>("select storage_key from portal.files where id=$1", [u.id]);
  keys.push(row!.storage_key);
  return u.id;
}

describe.skipIf(!live)("live production storage (private Supabase bucket)", () => {
  it("browser upload → scan → promote → scoped download; rejected files are deleted; no public access", async () => {
    const client = await w.ctx("aApprover", w.A), other = await w.ctx("bClient", w.B), pm = await w.ctx("pm", w.A);
    const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 10, g: 120, b: 200 } } }).png().toBuffer();
    const id = await browserUpload(client, png, "image/png", "store-photo.png");
    expect(await completeUpload(client, id)).toEqual({ id, state: "clean" });
    const row = await one<{ storage_key: string; scan_result: string; sha256: string }>("select storage_key, scan_result, sha256 from portal.files where id=$1", [id]);
    keys.push(row!.storage_key);
    expect(row!.storage_key).toMatch(/^clean\//);
    expect(row!.scan_result).toMatch(/^clean:type\+size\+.*image-decode/);
    console.log(`live storage: scan_result ${row!.scan_result}`);
    // The quarantine copy is gone after promotion; the clean object is there.
    const { data: list } = await bucket().list(row!.storage_key.split("/").slice(0, -1).join("/"));
    expect(list?.length).toBe(1);
    // Owner and agency can read it back byte for byte; another client can't.
    const res = await streamFile(client, id, true);
    expect(Buffer.from(await res.arrayBuffer()).equals(png)).toBe(true);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect((await streamFile(pm, id, false)).status).toBe(200);
    expect(await status(streamFile(other, id, true))).toBe(404);
    // Nothing is reachable without a signature.
    const pub = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/public/${process.env.PORTAL_STORAGE_BUCKET ?? "portal-files"}/${row!.storage_key}`);
    expect(pub.ok).toBe(false);

    // A PDF with a script is rejected and its uploaded bytes removed from the bucket.
    const d = await PDFDocument.create(); d.addPage();
    d.catalog.set(PDFName.of("OpenAction"), d.context.register(d.context.obj({ S: "JavaScript", JS: PDFString.of("app.alert(1)") })));
    const bad = await d.save({ useObjectStreams: true });
    const badId = await browserUpload(client, bad, "application/pdf", "brief.pdf");
    expect(await status(completeUpload(client, badId))).toBe(422);
    const badRow = await one<{ state: string; scan_result: string; storage_key: string }>("select state, scan_result, storage_key from portal.files where id=$1", [badId]);
    expect(badRow).toMatchObject({ state: "rejected", scan_result: "active_content:script" });
    expect((await bucket().download(badRow!.storage_key)).error).toBeTruthy();
  }, 120_000);
});
