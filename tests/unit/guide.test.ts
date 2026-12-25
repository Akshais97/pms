import { readdirSync, readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readGuide, guideFor, guidePart } from "@/lib/server/guide";

const parts = readGuide(readFileSync("lib/guide/PORTAL_GUIDE.md", "utf8")), covered = new Set(parts.flatMap((p) => p.pages));
const pages = (dir: string) => readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(`${dir}/${d.name}/page.tsx`)).map((d) => d.name);
describe("the assistant's guide", () => {
  it("explains every page", () => {
    // Doors to other pages, not pages of their own.
    const doors = ["/agency", "/agency/open"];
    const missing = [...pages("app/w/[clientId]").map((p) => `/${p}`), ...pages("app/agency").map((p) => `/agency/${p}`)].filter((p) => !doors.includes(p) && !covered.has(p));
    expect(missing).toEqual([]);
  });
  it("names no page that is gone", () => {
    for (const p of covered) expect(existsSync(p === "/" ? "app/page.tsx" : p.startsWith("/agency") ? `app${p}/page.tsx` : `app/w/[clientId]${p}/page.tsx`), p).toBe(true);
  });
  it("has one part per name, short enough to send", () => {
    expect(new Set(parts.map((p) => p.key)).size).toBe(parts.length);
    for (const p of parts) expect(p.body.length, p.key).toBeLessThan(1800);
  });
  it("keeps agency parts from clients and says nothing of private figures in shared ones", () => {
    expect(guideFor(false).some((p) => p.audience === "agency")).toBe(false);
    expect(guidePart("commercial", false, "x")).toBeNull();
    expect(guidePart("commercial", true, null)).toMatchObject({ link: "/agency/commercial" });
    expect(guidePart("calendar", false, "abc")).toMatchObject({ link: "/w/abc/calendar" });
    expect(guidePart("calendar", true, null)).toMatchObject({ link: "/agency/calendar" });
    expect(guideFor(false).map((p) => p.body).join("\n")).not.toMatch(/margin|Realistic finish|workload|retainer/i);
  });
});
