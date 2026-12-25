import { afterEach, describe, expect, test, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import sharp from "sharp";
import { imageCheck, pdfStructure, scanUpload } from "@/lib/server/scan";
import { pdfActiveContent } from "@/lib/server/storage";

afterEach(() => vi.unstubAllEnvs());

const plainPdf = async () => {
  const d = await PDFDocument.create();
  d.addPage().drawText("Brief attachment", { x: 40, y: 700 });
  return d;
};
const png = (w = 40, h = 30) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 40, b: 40 } } }).png().toBuffer();
// The standard antivirus test string, assembled at runtime so this file itself isn't flagged.
const eicar = () => Buffer.from(["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join(""), "latin1");

describe("PDF structure", () => {
  test("a plain PDF passes", async () => {
    expect(await pdfStructure(await (await plainPdf()).save())).toBeNull();
  });

  test("a script hidden in a compressed object stream is caught (the raw-byte check misses it)", async () => {
    const d = await plainPdf();
    const js = d.context.obj({ Type: "Action", S: "JavaScript", JS: PDFString.of("app.alert('x')") });
    d.catalog.set(PDFName.of("OpenAction"), d.context.register(js));
    const bytes = await d.save({ useObjectStreams: true });
    expect(pdfActiveContent(bytes)).toBeNull();
    expect(await pdfStructure(bytes)).toMatchObject({ reason: "active_content", detail: "script" });
  });

  test("embedded files, launch actions and automatic actions are refused", async () => {
    const att = await plainPdf();
    await att.attach(Buffer.from("payload"), "notes.txt", { mimeType: "text/plain" });
    expect(await pdfStructure(await att.save())).toMatchObject({ reason: "active_content", detail: "embedded file" });

    const launch = await plainPdf();
    launch.catalog.set(PDFName.of("OpenAction"), launch.context.register(launch.context.obj({ S: "Launch", F: PDFString.of("cmd.exe") })));
    expect(await pdfStructure(await launch.save())).toMatchObject({ reason: "active_content", detail: "launch action" });

    const aa = await plainPdf();
    aa.getPage(0).node.set(PDFName.of("AA"), aa.context.obj({}));
    expect(await pdfStructure(await aa.save())).toMatchObject({ reason: "active_content", detail: "automatic action" });

    const uri = await plainPdf();
    uri.catalog.set(PDFName.of("OpenAction"), uri.context.register(uri.context.obj({ S: "URI", URI: PDFString.of("javascript:alert(1)") })));
    expect(await pdfStructure(await uri.save())).toMatchObject({ reason: "active_content", detail: "script" });
  });

  test("an ordinary https link is fine", async () => {
    const d = await plainPdf();
    d.catalog.set(PDFName.of("OpenAction"), d.context.register(d.context.obj({ S: "URI", URI: PDFString.of("https://example.com/brief") })));
    expect(await pdfStructure(await d.save())).toBeNull();
  });

  test("an encrypted or unreadable PDF is refused", async () => {
    const plain = Buffer.from(await (await plainPdf()).save({ useObjectStreams: false })).toString("latin1");
    const encrypted = plain.replace(/trailer\s*<</, (m) => `${m}\n/Encrypt << /Filter /Standard /V 2 /R 3 >>`);
    expect(encrypted).not.toBe(plain);
    expect(await pdfStructure(Buffer.from(encrypted, "latin1"))).toMatchObject({ reason: "encrypted" });
    expect(await pdfStructure(Buffer.from("%PDF-1.7\ngarbage"))).toMatchObject({ reason: "malformed" });
  });
});

describe("images", () => {
  test("a real image passes; truncated, mislabelled or payload-carrying ones don't", async () => {
    const ok = await png();
    expect(await imageCheck(ok, "image/png")).toBeNull();
    expect(await imageCheck(ok.subarray(0, ok.length - 30), "image/png")).toMatchObject({ reason: "malformed" });
    const jpeg = await sharp(ok).jpeg().toBuffer();
    expect(await imageCheck(jpeg, "image/png")).toMatchObject({ reason: "malformed", detail: "format_mismatch:jpeg" });
    expect(await imageCheck(jpeg, "image/jpeg")).toBeNull();
    expect(await imageCheck(Buffer.concat([ok, Buffer.from("<script>alert(1)</script>".repeat(4))]), "image/png")).toMatchObject({ reason: "hidden_payload", detail: "data_after_image" });
    expect(await imageCheck(Buffer.concat([jpeg, Buffer.from("%PDF-1.7 trailing document ...........")]), "image/jpeg")).toMatchObject({ reason: "hidden_payload" });
  });
});

describe("antivirus layer", () => {
  test("an unreachable scanner fails closed; a required but unconfigured one too", async () => {
    vi.stubEnv("PORTAL_CLAMAV_HOST", "127.0.0.1");
    vi.stubEnv("PORTAL_CLAMAV_PORT", "1"); // nothing listens here
    expect(await scanUpload(await png(), "image/png")).toMatchObject({ ok: false, reason: "scanner_unavailable" });
    vi.unstubAllEnvs();
    vi.stubEnv("PORTAL_SCAN_REQUIRE_AV", "true");
    vi.stubEnv("PORTAL_CLAMAV_HOST", "");
    expect(await scanUpload(await png(), "image/png")).toMatchObject({ ok: false, reason: "scanner_unavailable", detail: "clamd_not_configured" });
  });

  test("an infected verdict rejects; a clean one passes through to the structure checks", async () => {
    const infected = { scanStream: async () => ({ isInfected: true, viruses: ["Test.Sig"] }), getVersion: async () => "ClamAV 1.5.5/28220" };
    const clean = { scanStream: async () => ({ isInfected: false, viruses: [] }), getVersion: async () => "ClamAV 1.5.5/28220" };
    expect(await scanUpload(await png(), "image/png", { clam: infected })).toMatchObject({ ok: false, reason: "malware", detail: "Test.Sig" });
    expect(await scanUpload(await png(), "image/png", { clam: clean })).toEqual({ ok: true, engines: ["ClamAV 1.5.5/28220", "image-decode"] });
  });

  // Real ClamAV daemon: PORTAL_CLAMAV_HOST=127.0.0.1 npx vitest run tests/unit/scan.test.ts
  const real = process.env.PORTAL_CLAMAV_HOST ? test : test.skip;
  real("real ClamAV: the EICAR test file is detected, also inside a PDF; clean files pass", async () => {
    vi.stubEnv("PORTAL_CLAMAV_HOST", process.env.PORTAL_CLAMAV_HOST!);
    const raw = await scanUpload(eicar(), "application/octet-stream");
    expect(raw).toMatchObject({ ok: false, reason: "malware" });
    expect((raw as { detail: string }).detail).toMatch(/eicar/i);
    // Inside a compressed PDF stream: ClamAV's own PDF parser finds it.
    const d = await plainPdf();
    d.catalog.set(PDFName.of("X"), d.context.register(d.context.flateStream(eicar(), { Type: "EmbeddedFile" })));
    const inPdf = await scanUpload(await d.save({ useObjectStreams: false }), "application/pdf");
    expect(inPdf).toMatchObject({ ok: false, reason: "malware" });
    // ClamAV misses EICAR in a pdf-lib style attachment, but the structure layer still refuses the file.
    const att = await plainPdf();
    await att.attach(eicar(), "readme.com", { mimeType: "application/octet-stream" });
    expect(await scanUpload(await att.save(), "application/pdf")).toMatchObject({ ok: false, reason: "active_content", detail: "embedded file" });
    const ok = await scanUpload(await (await plainPdf()).save(), "application/pdf");
    expect(ok.ok).toBe(true);
    expect(ok.engines[0]).toMatch(/^ClamAV 1\./);
  }, 60_000);
});
