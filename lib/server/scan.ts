import "server-only";
import { Readable } from "node:stream";
import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream, PDFString, PDFHexString, decodePDFRawStream,
} from "pdf-lib";
import sharp from "sharp";
import { zipEntries } from "./storage";

/**
 * Upload scanning, in layers. A file is clean only if every layer that runs passes.
 *  1. ClamAV (Cisco-Talos) through clamd, using the `clamscan` library. Runs when PORTAL_CLAMAV_HOST is set.
 *     With PORTAL_SCAN_REQUIRE_AV=true an unreachable scanner fails closed: the upload waits and can be retried.
 *  2. PDF structure (pdf-lib): every object is parsed, including compressed object streams, and refused if it
 *     carries scripts, launch actions, embedded files, rich media or XFA. Encrypted PDFs can't be inspected and are refused.
 *  3. Images (sharp/libvips): the whole image must decode, match its declared type and carry no hidden payload.
 *  4. Office files (comments only): refused if they carry macros, ActiveX or embedded programs.
 */

export type ScanResult =
  | { ok: true; engines: string[] }
  | { ok: false; reason: "malware" | "active_content" | "malformed" | "encrypted" | "hidden_payload"; detail: string; engines: string[] }
  | { ok: false; reason: "scanner_unavailable"; detail: string; engines: string[] };

type Clam = { scanStream: (s: Readable) => Promise<{ isInfected: boolean | null; viruses: string[] }>; getVersion: () => Promise<string> };
export type ScanDeps = { clam?: Clam | null };

let clamCache: { at: number; clam: Clam } | null = null;
async function clamd(): Promise<Clam | null> {
  const host = process.env.PORTAL_CLAMAV_HOST;
  if (!host) return null;
  if (clamCache && Date.now() - clamCache.at < 5 * 60_000) return clamCache.clam;
  const { default: NodeClam } = await import("clamscan");
  const clam = (await new NodeClam().init({
    removeInfected: false,
    debugMode: false,
    scanLog: null,
    clamscan: { active: false },
    clamdscan: { host, port: Number(process.env.PORTAL_CLAMAV_PORT ?? 3310), timeout: 30_000, localFallback: false, active: true, socket: false },
    preference: "clamdscan",
  })) as unknown as Clam;
  clamCache = { at: Date.now(), clam };
  return clam;
}

const avRequired = () => process.env.PORTAL_SCAN_REQUIRE_AV === "true";

export async function scanUpload(bytes: Uint8Array, mime: string, deps: ScanDeps = {}): Promise<ScanResult> {
  const engines: string[] = [];
  // Layer 1: antivirus.
  let clam: Clam | null = null;
  try {
    clam = deps.clam !== undefined ? deps.clam : await clamd();
  } catch {
    clam = null;
    clamCache = null;
    if (process.env.PORTAL_CLAMAV_HOST || avRequired()) return { ok: false, reason: "scanner_unavailable", detail: "clamd_unreachable", engines };
  }
  if (clam) {
    try {
      const r = await clam.scanStream(Readable.from(Buffer.from(bytes)));
      const version = (await clam.getVersion().catch(() => "ClamAV")).split("/").slice(0, 2).join("/").trim();
      engines.push(version.startsWith("ClamAV") ? version : `ClamAV ${version}`);
      if (r.isInfected) return { ok: false, reason: "malware", detail: (r.viruses ?? []).join(",").slice(0, 200) || "infected", engines };
      if (r.isInfected === null) return { ok: false, reason: "scanner_unavailable", detail: "clamd_no_verdict", engines };
    } catch {
      clamCache = null;
      return { ok: false, reason: "scanner_unavailable", detail: "clamd_error", engines };
    }
  } else if (avRequired()) {
    return { ok: false, reason: "scanner_unavailable", detail: "clamd_not_configured", engines };
  }
  // Layers 2 and 3: content structure.
  if (mime === "application/pdf") {
    engines.push("pdf-structure");
    const r = await pdfStructure(bytes);
    if (r) return { ...r, ok: false, engines };
  } else if (mime.startsWith("image/")) {
    engines.push("image-decode");
    const r = await imageCheck(bytes, mime);
    if (r) return { ...r, ok: false, engines };
  } else if (mime.includes("officedocument")) {
    engines.push("office-structure");
    const names = zipEntries(bytes);
    if (!names) return { ok: false, reason: "malformed", detail: "unreadable_archive", engines };
    if (names.some((n) => /vbaProject|vbaData|\/activeX\/|oleObject|\.(exe|dll|js|vbs|bat|cmd|scr|ps1)$/i.test(n))) return { ok: false, reason: "active_content", detail: "office_macro", engines };
  }
  return { ok: true, engines };
}

/* ------------------------------------------------------------------ PDF */

const ACTIVE_ACTIONS: Record<string, string> = { JavaScript: "script", Launch: "launch action", ImportData: "import action", SubmitForm: "form submission", RichMediaExecute: "rich media", GoToE: "embedded file", Rendition: "media action", Sound: "media action", Movie: "media action" };
const ACTIVE_TYPES: Record<string, string> = { EmbeddedFile: "embedded file", Filespec: "file reference", RichMediaContent: "rich media" };
const ACTIVE_SUBTYPES: Record<string, string> = { FileAttachment: "embedded file", RichMedia: "rich media", Screen: "media action", Movie: "media action", Sound: "media action", "3D": "3D content" };
const ACTIVE_KEYS: Record<string, string> = { JS: "script", JavaScript: "script", EmbeddedFiles: "embedded file", EmbeddedFile: "embedded file", XFA: "XFA form", RichMedia: "rich media", Launch: "launch action" };

function nameOf(v: unknown): string | null {
  return v instanceof PDFName ? v.decodeText() : null;
}

/** Walks every object pdf-lib parsed (object streams are decompressed into individual objects on load). */
type PdfVerdict = { reason: "active_content" | "malformed" | "encrypted"; detail: string } | null;
export async function pdfStructure(bytes: Uint8Array): Promise<PdfVerdict> {
  // Fail closed: anything that can't be walked completely is refused as malformed.
  try {
    return await walkPdf(bytes);
  } catch {
    return { reason: "malformed", detail: "unreadable_structure" };
  }
}

async function walkPdf(bytes: Uint8Array): Promise<PdfVerdict> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  } catch {
    return { reason: "malformed", detail: "unparseable" };
  }
  if (doc.isEncrypted) return { reason: "encrypted", detail: "encrypted" };
  if (doc.getPageCount() < 1) return { reason: "malformed", detail: "no_pages" };
  const seen = new Set<unknown>();
  const visit = (v: unknown, depth: number): string | null => {
    if (depth > 64 || v == null || seen.has(v)) return null;
    if (v instanceof PDFRef) return null; // indirect objects are each visited from the top-level enumeration
    if (typeof v === "object") seen.add(v);
    if (v instanceof PDFStream) {
      const hit = visit(v.dict, depth + 1);
      if (hit) return hit;
      // A cross-reference or object stream that pdf-lib kept raw: decode and look inside.
      if (v instanceof PDFRawStream && nameOf(v.dict.get(PDFName.of("Type"))) === "ObjStm") {
        try {
          const text = Buffer.from(decodePDFRawStream(v).decode()).toString("latin1");
          if (/\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA)\b/.test(text)) return "active content in object stream";
        } catch { return "undecodable object stream"; }
      }
      return null;
    }
    if (v instanceof PDFDict) {
      const s = nameOf(v.get(PDFName.of("S")));
      if (s && ACTIVE_ACTIONS[s]) return ACTIVE_ACTIONS[s];
      const t = nameOf(v.get(PDFName.of("Type")));
      if (t && ACTIVE_TYPES[t] && (t !== "Filespec" || v.has(PDFName.of("EF")))) return ACTIVE_TYPES[t];
      const st = nameOf(v.get(PDFName.of("Subtype")));
      if (st && ACTIVE_SUBTYPES[st]) return ACTIVE_SUBTYPES[st];
      for (const [k, val] of v.entries()) {
        const key = k.decodeText();
        if (ACTIVE_KEYS[key]) return ACTIVE_KEYS[key];
        // Additional actions run on open/close/focus without a click.
        if (key === "AA") return "automatic action";
        if (key === "URI" && (val instanceof PDFString || val instanceof PDFHexString) && /^\s*(javascript|file|data|vbscript):/i.test(val.decodeText())) return "script";
        const hit = visit(val, depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    if (v instanceof PDFArray) {
      for (const item of v.asArray()) { const hit = visit(item, depth + 1); if (hit) return hit; }
    }
    return null;
  };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const hit = visit(obj, 0);
    if (hit) return { reason: hit.startsWith("undecodable") ? "malformed" : "active_content", detail: hit };
  }
  const trailer = doc.context.trailerInfo;
  for (const v of [trailer.Root, trailer.Info]) {
    const obj = v instanceof PDFRef ? doc.context.lookup(v) : v;
    const hit = visit(obj, 0);
    if (hit) return { reason: "active_content", detail: hit };
  }
  return null;
}

/* ------------------------------------------------------------------ images */

const SHARP_FORMAT: Record<string, string[]> = { "image/png": ["png"], "image/jpeg": ["jpeg"], "image/webp": ["webp"], "image/gif": ["gif"] };
const PAYLOAD = [/<script/i, /<\?php/i, /%PDF-\d/, /<html/i, /<svg[\s>]/i];

export async function imageCheck(bytes: Uint8Array, mime: string): Promise<{ reason: "malformed" | "hidden_payload"; detail: string } | null> {
  const buf = Buffer.from(bytes);
  try {
    const img = sharp(buf, { failOn: "error", limitInputPixels: 80_000_000, animated: mime === "image/gif" || mime === "image/webp" });
    const meta = await img.metadata();
    if (!meta.format || !SHARP_FORMAT[mime]?.includes(meta.format)) return { reason: "malformed", detail: `format_mismatch:${meta.format ?? "unknown"}` };
    // Full decode: a truncated or corrupt image fails here.
    await img.clone().resize(32, 32, { fit: "inside" }).raw().toBuffer();
  } catch {
    return { reason: "malformed", detail: "undecodable" };
  }
  const end = imageEnd(buf, mime);
  if (end !== null && buf.length - end > 16) return { reason: "hidden_payload", detail: "data_after_image" };
  const text = buf.toString("latin1");
  for (const re of PAYLOAD) if (re.test(text)) return { reason: "hidden_payload", detail: "embedded_markup" };
  return null;
}

/** Byte offset where the image format says the file ends, or null when it can't be told cheaply. */
function imageEnd(b: Buffer, mime: string): number | null {
  if (mime === "image/png") {
    let p = 8;
    while (p + 12 <= b.length) {
      const len = b.readUInt32BE(p), type = b.toString("latin1", p + 4, p + 8);
      p += 12 + len;
      if (type === "IEND") return p;
    }
    return null;
  }
  if (mime === "image/gif") {
    const i = b.lastIndexOf(0x3b);
    return i >= 0 ? i + 1 : null;
  }
  if (mime === "image/webp" && b.toString("latin1", 0, 4) === "RIFF") return 8 + b.readUInt32LE(4);
  if (mime === "image/jpeg") {
    const i = b.lastIndexOf(Buffer.from([0xff, 0xd9]));
    return i >= 0 ? i + 2 : null;
  }
  return null;
}

export function scanMessage(r: Exclude<ScanResult, { ok: true }>): string {
  switch (r.reason) {
    case "malware": return "Our virus scanner flagged this file, so it wasn't accepted. Check it with your own antivirus and upload a clean copy.";
    case "active_content": return r.detail === "office_macro" ? "This file contains macros or an embedded program, which isn't accepted. Save a copy without them, or as a PDF." : `This PDF contains active content (${r.detail}), which isn't accepted. Export or print it to a plain PDF and upload that.`;
    case "encrypted": return "This PDF is password-protected or encrypted, so it can't be checked. Remove the protection (or print it to a new PDF) and upload that.";
    case "hidden_payload": return "This image contains extra data after the picture, which isn't accepted. Export it again from your design tool and retry.";
    case "malformed": return "This file is damaged or incomplete and couldn't be read. Export it again and retry.";
    case "scanner_unavailable": return "We couldn't scan this file for viruses just now. Try again in a minute.";
  }
}
