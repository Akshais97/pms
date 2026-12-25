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
    if (error && /not.?found/i.test(error.message)) throw new Error("storage_missing");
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

/** Office files are zip archives. Its list of entries names what is inside, without unpacking anything. */
export function zipEntries(b: Uint8Array): string[] | null {
  const v = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  let end = -1;
  for (let i = v.length - 22; i >= Math.max(0, v.length - 65_557); i--) if (v.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) return null;
  const count = v.readUInt16LE(end + 10), names: string[] = [];
  let p = v.readUInt32LE(end + 16);
  if (count > 5000) return null;
  for (let i = 0; i < count; i++) {
    if (p + 46 > v.length || v.readUInt32LE(p) !== 0x02014b50) return null;
    const n = v.readUInt16LE(p + 28);
    names.push(v.toString("utf8", p + 46, p + 46 + n));
    p += 46 + n + v.readUInt16LE(p + 30) + v.readUInt16LE(p + 32);
  }
  return names;
}

/**
 * The real type of a comment attachment. A WebM or MP4 container can hold sound or pictures, so it may be declared
 * as either; everything else must match exactly. Returns the declared type when the contents agree with it.
 */
export function sniffComment(b: Uint8Array, declared: string): string | null {
  const image = sniffMime(b);
  if (image) return image === declared ? image : null;
  if (b.length < 12) return null;
  const ascii = (from: number, to: number) => Buffer.from(b.slice(from, to)).toString("latin1");
  const is = (...types: string[]) => (types.includes(declared) ? declared : null);
  if (ascii(4, 8) === "ftyp") return is("video/mp4", "audio/mp4", "video/quicktime");
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return is("video/webm", "audio/webm");
  if (ascii(0, 4) === "OggS") return is("audio/ogg");
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return is("audio/wav");
  if (ascii(0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return is("audio/mpeg");
  if (ascii(0, 4) === "PK\u0003\u0004") {
    const names = zipEntries(b);
    if (!names?.includes("[Content_Types].xml")) return null;
    const kind = names.includes("word/document.xml") ? "wordprocessingml.document" : names.includes("xl/workbook.xml") ? "spreadsheetml.sheet" : names.includes("ppt/presentation.xml") ? "presentationml.presentation" : null;
    return kind ? is(`application/vnd.openxmlformats-officedocument.${kind}`) : null;
  }
  return null;
}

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

/**
 * Restricted upload policy for PDFs (no malware scanner is configured). Rejects documents that declare
 * active content: scripts, launch actions, embedded files, rich media or XFA forms. This scans the raw
 * bytes for the PDF name tokens, including the #xx-escaped spellings. It does not decompress object
 * streams, so it is a policy gate, not a malware scan.
 */
export function pdfActiveContent(b: Uint8Array): string | null {
  const text = Buffer.from(b).toString("latin1").replace(/#([0-9a-f]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
  const rules: [RegExp, string][] = [
    [/\/JavaScript\b|\/JS\s*[(<\[\d]/, "script"],
    [/\/Launch\b/, "launch action"],
    [/\/EmbeddedFiles?\b/, "embedded file"],
    [/\/RichMedia\b/, "rich media"],
    [/\/XFA\b/, "XFA form"],
  ];
  for (const [re, label] of rules) if (re.test(text)) return label;
  return null;
}
