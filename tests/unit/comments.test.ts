import { describe, expect, it } from "vitest";
import { plainText, richText, safeHref } from "@/lib/shared/rich-text";
import { attachedText, commentType, fileSize } from "@/lib/shared/attachments";
import { sniffComment, zipEntries } from "@/lib/server/storage";
import { scanUpload } from "@/lib/server/scan";
import { zip } from "../files";

const word = "application/vnd.openxmlformats-officedocument.wordprocessingml.document", excel = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const bytes = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));

describe("links in comments", () => {
  it("shows a named link and a bare address, and leaves the sentence's punctuation out", () => {
    expect(richText("See [the plan](https://a.example/p?x=1) or https://b.example/q.", [])).toEqual([
      { kind: "text", text: "See " }, { kind: "link", text: "the plan", href: "https://a.example/p?x=1" }, { kind: "text", text: " or " }, { kind: "link", text: "https://b.example/q", href: "https://b.example/q" }, { kind: "text", text: "." }]);
  });
  it("keeps mentions beside links", () => {
    expect(richText("@Asha open https://a.example/", ["Asha"]).map((p) => p.kind)).toEqual(["mention", "text", "link"]);
  });
  it.each(["javascript:alert(1)", "data:text/html,x", "JAVASCRIPT:alert(1)", "//evil.example", "/w//evil.example", "https://user:pass@evil.example/", "/api/portal/me", "vbscript:x", "\\\\host\\x"])("never makes a link of %s", (href) => {
    expect(safeHref(href)).toBeNull();
    expect(richText(`[x](${href})`, []).some((p) => p.kind === "link" && p.href === href)).toBe(false);
  });
  it("allows this portal's own pages", () => { expect(safeHref("/w/abc/inbox?x=1")).toBe("/w/abc/inbox?x=1"); });
  it("copies as words with the address kept", () => { expect(plainText("See [the plan](https://a.example/p) now")).toBe("See the plan (https://a.example/p) now"); });
});

describe("comment files", () => {
  it("reads a browser's own names for the same format", () => {
    expect([commentType("v.webm", "audio/webm;codecs=opus"), commentType("a.m4a", "audio/x-m4a"), commentType("b.docx", ""), commentType("x.exe", "")]).toEqual(["audio/webm", "audio/mp4", word, ""]);
    expect([fileSize(10), fileSize(1572864)]).toEqual(["1 KB", "1.5 MB"]);
    expect(attachedText(["a.pdf", "b.png"])).toBe("Attached: a.pdf, b.png");
  });
  it("accepts office files by what is inside them, not by their name", () => {
    const docx = zip({ "[Content_Types].xml": "<x/>", "word/document.xml": "<w/>" });
    expect(zipEntries(docx)).toEqual(["[Content_Types].xml", "word/document.xml"]);
    expect(sniffComment(docx, word)).toBe(word);
    expect(sniffComment(docx, excel)).toBeNull();
    expect(sniffComment(zip({ "readme.txt": "hi", "word/document.xml": "" }), word)).toBeNull();
    expect(sniffComment(docx.slice(0, docx.length - 30), word)).toBeNull();
  });
  it("tells sound and video apart from programs and web pages", () => {
    expect(sniffComment(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...Array(20).fill(0)]), "audio/webm")).toBe("audio/webm");
    expect(sniffComment(bytes("\0\0\0\x20ftypisom0000000000"), "video/mp4")).toBe("video/mp4");
    expect(sniffComment(bytes("RIFF0000WAVEfmt 0000"), "audio/wav")).toBe("audio/wav");
    expect(sniffComment(bytes("ID3\x03000000000000"), "audio/mpeg")).toBe("audio/mpeg");
    for (const s of ["MZ\x90\0\x03\0\0\0\x04\0\0\0\xff\xff", "<!doctype html><script>x</script>", "#!/bin/sh\nrm -rf something"]) for (const t of ["audio/webm", "video/mp4", word, "image/png"]) expect(sniffComment(bytes(s), t)).toBeNull();
  });
  it("refuses macros and embedded programs in office files", async () => {
    const base = { "[Content_Types].xml": "<x/>", "word/document.xml": "<w/>" };
    expect(await scanUpload(zip(base), word)).toMatchObject({ ok: true });
    for (const bad of ["word/vbaProject.bin", "word/embeddings/oleObject1.bin", "word/activeX/activeX1.xml", "word/run.exe"]) expect(await scanUpload(zip({ ...base, [bad]: "x" }), word), bad).toMatchObject({ ok: false, reason: "active_content", detail: "office_macro" });
  });
});
