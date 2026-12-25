import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";

export type GuidePart = { key: string; title: string; audience: "client" | "agency" | "both"; pages: string[]; body: string };
/** One part per "## key · Title". The line under it says who may read it and which pages it explains. */
export function readGuide(text: string): GuidePart[] {
  return text.replace(/\r\n/g, "\n").split(/^## /m).slice(1).map((s) => {
    const [head, , ...rest] = s.split("\n"), facts = s.split("\n")[1] ?? "", [key, title] = head.split(" · "), m = facts.match(/^for: (client|agency|both) · pages:(.*)$/);
    if (!key || !title || !m) throw new Error(`guide part without facts: ${head}`);
    return { key: key.trim(), title: title.trim(), audience: m[1] as GuidePart["audience"], pages: m[2].split(",").map((p) => p.trim()).filter(Boolean), body: rest.join("\n").trim() };
  });
}
let parts: GuidePart[] | undefined;
const all = () => (parts ??= readGuide(readFileSync(path.join(process.cwd(), "lib/guide/PORTAL_GUIDE.md"), "utf8")));
export const guideFor = (agency: boolean) => all().filter((p) => agency || p.audience !== "agency");
/** The part asked for, with a link that opens its page. A client asking for an agency part gets nothing. */
export function guidePart(key: string, agency: boolean, accountId: string | null) {
  const p = guideFor(agency).find((x) => x.key === key), page = p?.pages.find((x) => x.startsWith("/agency") === (agency && !accountId)) ?? p?.pages[0];
  if (!p) return null;
  return { title: p.title, text: p.body, link: !page ? undefined : page.startsWith("/agency") || page === "/" ? page : accountId ? `/w/${accountId}${page}` : undefined };
}
