/**
 * Prepares private Supabase Storage for hosted deployments (PORTAL_STORAGE_DRIVER=supabase):
 * 1. creates the private bucket if it is missing (never public);
 * 2. copies every verified file from local disk (.data/storage/clean/...) under the same key, skipping ones already there;
 * 3. checks that a browser-style upload to a signed URL works, then removes the check object.
 * Run with: npm run storage:setup
 */
import "./env";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { q, closePool } from "../lib/server/db";

const BUCKET = process.env.PORTAL_STORAGE_BUCKET ?? "portal-files";

async function main() {
  const sb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const existing = await sb.storage.getBucket(BUCKET);
  if (existing.data) {
    if (existing.data.public) throw new Error(`Bucket ${BUCKET} is public. Make it private in Supabase before continuing.`);
    // Comments take files up to 30 MB.
    const limit = await sb.storage.updateBucket(BUCKET, { public: false, fileSizeLimit: 31 * 1024 * 1024 });
    if (limit.error) throw new Error(`could not set the size limit: ${limit.error.message}`);
    console.log(`Bucket ${BUCKET} exists and is private.`);
  } else {
    const made = await sb.storage.createBucket(BUCKET, { public: false, fileSizeLimit: 31 * 1024 * 1024 });
    if (made.error) throw new Error(`could not create bucket: ${made.error.message}`);
    console.log(`Created private bucket ${BUCKET}.`);
  }
  const store = sb.storage.from(BUCKET);

  // Copy the verified files the database points at.
  const root = path.resolve(process.env.PORTAL_STORAGE_DIR ?? path.join(process.cwd(), ".data", "storage"));
  const rows = await q<{ storage_key: string }>(`select storage_key from portal.files where state='clean'`);
  let copied = 0, present = 0, missing = 0;
  for (const { storage_key } of rows) {
    const local = path.join(root, storage_key);
    if (!fs.existsSync(local)) { missing++; continue; }
    const { error } = await store.upload(storage_key, fs.readFileSync(local), { upsert: false, contentType: "application/octet-stream" });
    if (!error) copied++;
    else if (/exists|Duplicate/i.test(error.message)) present++;
    else throw new Error(`upload failed for a file: ${error.message}`);
  }
  console.log(`Files: ${copied} copied, ${present} already there, ${missing} not on this machine (of ${rows.length} verified).`);

  // Browser-style signed upload, without any API key: the same request the portal page makes.
  const key = `quarantine/${randomUUID()}/${randomUUID()}`;
  const signed = await store.createSignedUploadUrl(key);
  if (signed.error || !signed.data) throw new Error("could not sign an upload URL");
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8]);
  const put = await fetch(signed.data.signedUrl, { method: "PUT", body: bytes, headers: { "Content-Type": "application/octet-stream", "x-upsert": "false" } });
  const back = await store.download(key);
  const ok = put.ok && !!back.data && (await back.data.arrayBuffer()).byteLength === bytes.length;
  await store.remove([key]);
  console.log(ok ? "Signed upload check passed." : `Signed upload check FAILED (status ${put.status}).`);
  if (!ok) process.exitCode = 1;
}

main()
  .catch((e) => { console.error("storage setup failed:", e instanceof Error ? e.message : "error"); process.exitCode = 1; })
  .finally(() => closePool());
