import { splitMentions } from "./mentions";

export type Piece = { kind: "text" | "mention"; text: string } | { kind: "link"; text: string; href: string };

/** Web addresses, and pages of this portal. Anything else (javascript:, data:, other schemes) stays plain text. */
export function safeHref(raw: string): string | null {
  if (/^\/(w|agency)\/[^\s\\]*$/.test(raw) || raw === "/agency") return raw.includes("//") ? null : raw;
  if (!/^https?:\/\//i.test(raw)) return null;
  try { const u = new URL(raw); return u.username || u.password ? null : u.href; } catch { return null; }
}

const LINK = /\[([^\][\n]{1,200})\]\(([^()\s]{1,2000})\)|(https?:\/\/[^\s<>"'\]]+)/gi;

/** A comment as plain text, @mentions and links: `[label](address)` or a bare web address. */
export function richText(text: string, names: string[]): Piece[] {
  const out: Piece[] = [];
  const plain = (s: string) => { if (s) splitMentions(s, names).forEach((p, i) => { if (p) out.push({ kind: i % 2 ? "mention" : "text", text: p }); }); };
  let at = 0;
  for (const m of text.matchAll(LINK)) {
    let raw = m[2] ?? m[3], label = m[1] ?? "";
    // The full stop or bracket after an address belongs to the sentence.
    if (!m[2]) { raw = raw.replace(/[.,;:!?)]+$/, ""); label = raw; }
    const href = safeHref(raw);
    if (!href) continue;
    plain(text.slice(at, m.index));
    out.push({ kind: "link", text: label, href });
    at = m.index + (m[2] ? m[0].length : raw.length);
  }
  plain(text.slice(at));
  return out;
}

/** The words a person reads, for previews and "Copy text". */
export const plainText = (text: string) => richText(text, []).map((p) => (p.kind === "link" && p.text !== p.href && !p.text.startsWith("http") ? `${p.text} (${p.href})` : p.text)).join("");
