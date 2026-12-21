// The assistant's reply read as a small, safe part of Markdown: paragraphs, "-", "•" or "1." lists, **bold** and
// [label](link). A link is kept only when `allowed` accepts it (the panel passes "inside this workspace", the server
// passes "returned by a tool"); any other link becomes its plain label. Nothing here produces HTML: the panel renders
// the parts as React elements, so model text can never become markup.

export type Part = { text: string; strong?: boolean; href?: string };
/** A paragraph is a block with one item and no `list`. */
export type Block = { list?: "ul" | "ol"; items: Part[][] };

const LINK = /\[([^\]\n]+)\]\(\s*<?([^\s()<>]+)>?\s*\)/g;
const INLINE = /\*\*(.+?)\*\*|\[([^\]\n]+)\]\(\s*<?([^\s()<>]+)>?\s*\)|`([^`\n]+)`/g;
const ITEM = /^\s*(?:([-*•])|(\d{1,3})[.)])\s+(.*)$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)[\s#]*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;

function add(out: Part[], raw: string, strong: boolean, href?: string) {
  const text = raw.replaceAll("**", "").replaceAll("`", "");
  if (!text) return;
  const last = out.at(-1);
  if (last && !last.href && !href && !!last.strong === strong) {
    last.text += text;
    return;
  }
  const part: Part = { text };
  if (strong) part.strong = true;
  if (href) part.href = href;
  out.push(part);
}

function inline(text: string, allowed: (href: string) => boolean, strong = false, out: Part[] = []): Part[] {
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    add(out, text.slice(at, m.index), strong);
    if (m[1] !== undefined) inline(m[1], allowed, true, out);
    else if (m[2] !== undefined) add(out, m[2], strong || m[2].includes("**"), allowed(m[3]) ? m[3] : undefined);
    else add(out, m[4], strong);
    at = m.index + m[0].length;
  }
  add(out, text.slice(at), strong);
  return out;
}

export function parseAnswer(text: string, allowed: (href: string) => boolean): Block[] {
  const blocks: Block[] = [];
  let joined = false; // the next plain line continues the paragraph above: no blank line or heading in between
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (!line.trim() || RULE.test(line)) {
      joined = false;
      continue;
    }
    const last = blocks.at(-1);
    const item = ITEM.exec(line);
    const heading = item ? null : HEADING.exec(line);
    if (item) {
      const content = inline(item[3], allowed);
      if (!content.length) continue;
      const list = item[1] ? "ul" : "ol";
      if (last?.list === list) last.items.push(content); // blank lines between items keep one list
      else blocks.push({ list, items: [content] });
      joined = true;
    } else if (heading) {
      const content = inline(heading[1], allowed, true);
      if (content.length) blocks.push({ items: [content] });
      joined = false;
    } else if (last && (last.list ? /^\s/.test(line) : joined)) {
      // An indented line belongs to the list item above; an unindented one after a list starts a paragraph.
      inline(" " + line.trim(), allowed, false, last.items[last.items.length - 1]);
      joined = true;
    } else {
      blocks.push({ items: [inline(line.trim(), allowed)] });
      joined = true;
    }
  }
  return blocks;
}

/** The reply as clean text for the clipboard: list markers kept, link labels without their addresses. */
export function plainAnswer(blocks: Block[]): string {
  return blocks
    .map((b) => b.items.map((parts, i) => (b.list === "ul" ? "- " : b.list === "ol" ? `${i + 1}. ` : "") + parts.map((p) => p.text).join("")).join("\n"))
    .join("\n\n");
}

/** Reduces every [label](link) whose link `allowed` rejects to its plain label. */
export function keepLinks(text: string, allowed: (href: string) => boolean): string {
  return text.replace(LINK, (whole: string, label: string, href: string) => (allowed(href) ? whole : label));
}
