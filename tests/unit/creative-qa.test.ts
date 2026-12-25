import { expect, test, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { evaluate, offerTokens, sizesIn, type Requirements } from "@/lib/server/services/creative-qa";
import { imageSize } from "@/lib/server/image-size";
import { pdfActiveContent } from "@/lib/server/storage";

const req = (over: Partial<Requirements> = {}): Requirements => ({ sizes: [{ width: 1080, height: 1080 }], types: ["image/png", "image/jpeg"], maxBytes: 5_000_000, mandatoryText: [], offerText: [], source: { briefId: null, submissionId: null, brandFileId: null, brandFile: null }, ...over });

test("reads sizes and offer tokens from brief text", () => {
  expect(sizesIn("3 banners (1080x1080), 1 story 1080 × 1920 and 1080x1080 again")).toEqual([{ width: 1080, height: 1080 }, { width: 1080, height: 1920 }]);
  expect(offerTokens("Flat 20% off till 26th January, use code LINEN20. Prices from ₹1,499")).toEqual(expect.arrayContaining(["20% off", "LINEN20", "₹1,499", "26th January"]));
});

test("dimension, aspect, type and size checks are deterministic", () => {
  const f = evaluate(req(), [{ slide: 1, mime: "image/png", bytes: 1000, width: 1080, height: 1080 }, { slide: 2, mime: "image/gif", bytes: 9_000_000, width: 1080, height: 1350 }], null);
  const by = (slide: number, check: string) => f.find((x) => x.slide === slide && x.check === check)?.result;
  expect([by(1, "type"), by(1, "size"), by(1, "dimensions"), by(1, "aspect")]).toEqual(["pass", "pass", "pass", "pass"]);
  expect([by(2, "type"), by(2, "size"), by(2, "dimensions"), by(2, "aspect")]).toEqual(["fail", "fail", "fail", "fail"]);
  // 2160x2160 is the right shape but the wrong size.
  const big = evaluate(req(), [{ slide: 1, mime: "image/png", bytes: 1, width: 2160, height: 2160 }], null);
  expect(big.map((x) => [x.check, x.result])).toEqual(expect.arrayContaining([["dimensions", "fail"], ["aspect", "pass"]]));
});

test("missing evidence is review-required, never pass", () => {
  const f = evaluate(req({ sizes: [], offerText: ["20% off"], mandatoryText: ["T&C apply"] }), [{ slide: 1, mime: "image/png", bytes: 1, width: null, height: null }], null);
  expect(f.filter((x) => x.check !== "type" && x.check !== "size").every((x) => x.result === "review_required")).toBe(true);
  const unreadable = evaluate(req(), [{ slide: 1, mime: "image/png", bytes: 1, width: null, height: null }], null);
  expect(unreadable.find((x) => x.check === "dimensions")?.result).toBe("review_required");
  const withText = evaluate(req({ offerText: ["20% off"], mandatoryText: ["T&C apply"] }), [], "Winter linen — 20%  OFF.  t&c apply");
  expect(withText.map((x) => x.result)).toEqual(["pass", "pass"]);
  expect(evaluate(req({ offerText: ["30% off"] }), [], "20% off")[0].result).toBe("fail");
});

test("image headers give dimensions without decoding", () => {
  const png = new Uint8Array(24); png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); new DataView(png.buffer).setUint32(16, 1080); new DataView(png.buffer).setUint32(20, 1350);
  expect(imageSize(png)).toEqual({ width: 1080, height: 1350 });
  const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x38, 0x04, 0x38, 0x04]);
  expect(imageSize(gif)).toEqual({ width: 1080, height: 1080 });
  expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull();
});

test("PDF policy finds active content, including #-escaped names", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  expect(pdfActiveContent(enc("%PDF-1.7 1 0 obj << /Type /Catalog >> endobj"))).toBeNull();
  expect(pdfActiveContent(enc("<< /S /JavaScript /JS (app.alert(1)) >>"))).toBe("script");
  expect(pdfActiveContent(enc("<< /S /J#61vaScript >>"))).toBe("script");
  expect(pdfActiveContent(enc("<< /Names << /EmbeddedFiles 3 0 R >> >>"))).toBe("embedded file");
  expect(pdfActiveContent(enc("<< /S /Launch /F (cmd.exe) >>"))).toBe("launch action");
});
