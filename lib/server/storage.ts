import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Private object storage with two drivers:
 * - "disk" (local default): bytes under .data/storage, outside any public folder.
 * - "supabase" (hosted, e.g. Vercel): a private Supabase Storage bucket. Browsers upload straight to it
 *   with a short-lived signed URL, so large files never pass through a serverless function.
 * Keys are generated server-side; client-supplied names never become paths. Nothing here is public.
 */
export const storageDriver = (): "disk" | "supabase" => (process.env.PORTAL_STORAGE_DRIVER === "supabase" ? "supabase" : "disk");
export const BUCKET = process.env.PORTAL_STORAGE_BUCKET ?? "portal-files";

const root = () => path.resolve(/*turbopackIgnore: true*/ process.env.PORTAL_STORAGE_DIR ?? path.join(process.cwd(), ".data", "storage"));

function checkKey(key: string) {
  if (!/^(quarantine|clean)\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(key)) throw new Error("invalid storage key");
  return key;
}
function safePath(key: string) {
  checkKey(key);
  const p = path.resolve(root(), key);
  if (!p.startsWith(root() + path.sep)) throw new Error("invalid storage key");
  return p;
}

let sb: SupabaseClient | null = null;
const bucket = () => {
  sb ??= createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  return sb.storage.from(BUCKET);
};

export const quarantineKey = (accountId: string) => `quarantine/${accountId}/${randomUUID()}`;
export const cleanKeyFor = (key: string) => key.replace(/^quarantine\//, "clean/");

export async function putQuarantine(key: string, bytes: Uint8Array) {
  if (!key.startsWith("quarantine/")) throw new Error("uploads go to quarantine");
  if (storageDriver() === "supabase") {
    const { error } = await bucket().upload(checkKey(key), bytes, { upsert: false, contentType: "application/octet-stream" });
    if (error) throw new Error("storage_put_failed");
    return;
  }
  const p = safePath(key);
  await fs.mkdir(path.dirname(p), { recursive: true });
  // wx: never overwrite an existing object.
  await fs.writeFile(p, bytes, { flag: "wx" });
}

/** A one-time URL the browser PUTs the bytes to (Supabase driver only). Never logged or stored. */
export async function signedUploadUrl(key: string): Promise<string | null> {
  if (storageDriver() !== "supabase") return null;
  if (!key.startsWith("quarantine/")) throw new Error("uploads go to quarantine");
  const { data, error } = await bucket().createSignedUploadUrl(checkKey(key));
  if (error || !data) throw new Error("storage_sign_failed");
  return data.signedUrl;
}

export async function readObject(key: string): Promise<Buffer> {
  if (storageDriver() === "supabase") {
    const { data, error } = await bucket().download(checkKey(key));
    if (error || !data) throw new Error("storage_read_failed");
    return Buffer.from(await data.arrayBuffer());
  }
  return fs.readFile(safePath(key));
}

export async function promote(fromKey: string, toKey: string) {
  if (storageDriver() === "supabase") {
    const { error } = await bucket().move(checkKey(fromKey), checkKey(toKey));
    if (error) throw new Error("storage_move_failed");
    return;
  }
  const to = safePath(toKey);
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.rename(safePath(fromKey), to);
}

export async function removeObject(key: string) {
  if (storageDriver() === "supabase") {
    await bucket().remove([checkKey(key)]);
    return;
  }
  await fs.rm(safePath(key), { force: true });
}

export const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

export const ALLOWED_MIME = ["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"] as const;
export const MAX_BYTES = Number(process.env.PORTAL_MAX_UPLOAD_BYTES ?? 20 * 1024 * 1024);

/** Sniff the real type from magic bytes. Anything else (scripts, HTML, SVG, archives) is rejected. */
export function sniffMime(b: Uint8Array): (typeof ALLOWED_MIME)[number] | null {
  const h = (n: number) => Array.from(b.slice(0, n));
  const eq = (sig: number[], off = 0) => sig.every((v, i) => b[off + i] === v);
  if (b.length < 12) return null;
  if (eq([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (eq([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (eq([0x52, 0x49, 0x46, 0x46]) && eq([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  if (eq([0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (eq([0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  void h;
  return null;
}
