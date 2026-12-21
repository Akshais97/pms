import { describe, expect, it } from "vitest";
import { keepLinks, parseAnswer, plainAnswer } from "@/lib/shared/answer-format";

const base = "/w/acct-1";
const inside = (href: string) => href.startsWith(base + "/");

// Same shape as a real reply that showed as raw Markdown: a loose list, labels with "·" and brackets,
// links with query strings and a fragment. Synthetic titles and ids.
const reply = `- [Review V1: Spring launch · Hero (Post 2)](${base}/approvals/d1?version=v1) — Approve or request changes by 6:00 p.m. IST today (Dec 21).

- [Brief: February 2027 monthly brief](${base}/briefs/b1) — Complete and submit by 6:00 p.m. IST on Dec 30.

- [Quote: 2 extra reels](${base}/scope?period=2027-01&change=c1) — Approve or decline. No deadline listed.

- [New date for launch reels (4)](${base}/timeline?project=p1#dates) — Accept or decline. No deadline listed.`;

describe("assistant reply formatting", () => {
  it("renders a loose Markdown list of record links as one list, with no raw syntax left", () => {
    const blocks = parseAnswer(reply, inside);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].list).toBe("ul");
    expect(blocks[0].items).toHaveLength(4);
    expect(blocks[0].items[0]).toEqual([
      { text: "Review V1: Spring launch · Hero (Post 2)", href: `${base}/approvals/d1?version=v1` },
      { text: " — Approve or request changes by 6:00 p.m. IST today (Dec 21)." },
    ]);
    expect(blocks[0].items.map((i) => i[0].href)).toEqual([`${base}/approvals/d1?version=v1`, `${base}/briefs/b1`, `${base}/scope?period=2027-01&change=c1`, `${base}/timeline?project=p1#dates`]);
    const text = plainAnswer(blocks);
    expect(text).not.toMatch(/\]\(|\[|\/w\//);
    expect(text.split("\n")).toEqual([
      "- Review V1: Spring launch · Hero (Post 2) — Approve or request changes by 6:00 p.m. IST today (Dec 21).",
      "- Brief: February 2027 monthly brief — Complete and submit by 6:00 p.m. IST on Dec 30.",
      "- Quote: 2 extra reels — Approve or decline. No deadline listed.",
      "- New date for launch reels (4) — Accept or decline. No deadline listed.",
    ]);
  });

  it("keeps a link only inside this workspace; anything else becomes its plain label", () => {
    const parts = parseAnswer(
      `See [other client](/w/acct-2/approvals/x), [site](https://evil.example/x), [proto](//evil.example/x), [script](javascript:alert) and [ours](${base}/approvals).`,
      inside,
    )[0].items[0];
    expect(parts.filter((p) => p.href)).toEqual([{ text: "ours", href: `${base}/approvals` }]);
    expect(parts.map((p) => p.text).join("")).toBe("See other client, site, proto, script and ours.");
  });

  it("handles bold, bold links, stray markers and inline code without showing the syntax", () => {
    const [p] = parseAnswer(`**Due today:** **[Hero post](${base}/approvals/d1)** and [**Brief**](${base}/briefs/b1). Use \`Approve\`. Odd ** marker.`, inside);
    expect(p.items[0]).toEqual([
      { text: "Due today:", strong: true },
      { text: " " },
      { text: "Hero post", strong: true, href: `${base}/approvals/d1` },
      { text: " and " },
      { text: "Brief", strong: true, href: `${base}/briefs/b1` },
      { text: ". Use Approve. Odd  marker." },
    ]);
  });

  it("separates paragraphs, numbered lists and headings, and joins wrapped lines", () => {
    const blocks = parseAnswer("## Summary\nTwo items need you,\nboth today.\n\n1. First\n   still first\n2) Second\nThat's all.\n\n---\n\nPlain closing line.", inside);
    expect(blocks.map((b) => b.list ?? "p")).toEqual(["p", "p", "ol", "p", "p"]);
    expect(blocks[0].items[0]).toEqual([{ text: "Summary", strong: true }]);
    expect(blocks[1].items[0]).toEqual([{ text: "Two items need you, both today." }]);
    expect(blocks[2].items).toEqual([[{ text: "First still first" }], [{ text: "Second" }]]);
    expect(plainAnswer(blocks)).toBe("Summary\n\nTwo items need you, both today.\n\n1. First still first\n2. Second\n\nThat's all.\n\nPlain closing line.");
  });

  it("leaves plain text as it was", () => {
    expect(parseAnswer("You have two projects.", inside)).toEqual([{ items: [[{ text: "You have two projects." }]] }]);
    expect(parseAnswer("  \n\n", inside)).toEqual([]);
  });

  it("server keeps only the links a tool returned", () => {
    const fromTools = new Set([`${base}/approvals/d1`]);
    expect(keepLinks(`[Hero](${base}/approvals/d1) and [Made up](${base}/approvals/zzz) or [Web](https://x.example)`, (h) => fromTools.has(h))).toBe(
      `[Hero](${base}/approvals/d1) and Made up or Web`,
    );
  });
});
