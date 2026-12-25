import { expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Signal } from "@/components/risk/risk";
import { forAgency } from "@/components/agency/radar";
import { onRadar } from "@/components/agency/ClientRadar";
import { beyond } from "@/components/agency/ScopeTubes";
import { DayLine, DelayBars, Inputs, ReportGrid, ReviewRing } from "@/components/agency/pictures";
import { toDay } from "@/components/gantt/schedule";
import { unit } from "@/lib/shared/agency";

vi.mock("next/navigation", () => ({ usePathname: () => "/agency/today", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));

const signal = (over: Partial<Signal>): Signal => ({ id: "deadline:t1", kind: "deadline", level: "watch", days: 1, late: false, timing: "1 working day left", title: "Plan", evidence: ["Due Mon 28 Dec"], action: "Finish it, or say what is in the way.", owner: "agency", href: "/w/a/projects", ...over });
const TODAY = "Fri 25 Dec";

test("a client's risk signal opens the agency screen that can settle it", () => {
  const link = (over: Partial<Signal>, manager = true) => forAgency(signal(over), "a", manager, TODAY).href;
  expect(link({})).toBe("/agency/schedule?client=a&task=t1");
  expect(link({ kind: "input", id: "input:d9" })).toBe("/agency/schedule?client=a&view=delays&delay=d9");
  expect(link({ kind: "approval", id: "approval:v1", href: "/w/a/approvals/c7?v=1" })).toBe("/agency/production?client=a&creative=c7");
  const scope = { kind: "scope" as const, id: "scope:s1", href: "/w/a/scope?period=2026-12" };
  expect(link(scope)).toBe("/agency/commercial?client=a&period=2026-12");
  // Prices stay with project managers, so everyone else keeps the shared scope page.
  expect(link(scope, false)).toBe("/w/a/scope?period=2026-12");
});

test("a weekend date is not called due today, and the shared signal is left alone", () => {
  const weekend = signal({ days: 0, timing: "Due today", evidence: ["Due Sat 26 Dec"] });
  expect(forAgency(weekend, "a", true, TODAY).timing).toBe("No working days left");
  expect(weekend.timing).toBe("Due today");
  expect(forAgency(signal({ days: 0, timing: "Due today", evidence: ["Due Fri 25 Dec"] }), "a", true, TODAY).timing).toBe("Due today");
});

test("the radar draws at most eight clients and keeps the ones that need action", () => {
  const many = Array.from({ length: 11 }, (_, i) => ({ id: `c${i}`, name: `Client ${i}`, signals: i === 10 ? [signal({ level: "act", late: true, days: -3 })] : [] }));
  const drawn = onRadar(many);
  expect(drawn).toHaveLength(8);
  expect(drawn.map((c) => c.id)).toContain("c10");
});

test("one extra unit is not written as a plural", () => {
  expect(["reels", "stories", "web_banners"].map((c) => unit(1, c))).toEqual(["reel", "story", "web banner"]);
  expect(unit(2, "web_banners")).toBe("web banners");
});

test("units being made count towards the contract before they are delivered", () => {
  expect(beyond({ delivered: 3, making: 3, authorised: 5 })).toBe(1);
  expect(beyond({ delivered: 3, making: 1, authorised: 5 })).toBe(0);
});

test("a brief says what is missing, and nothing sent is not the same as everything in", () => {
  expect(renderToStaticMarkup(<Inputs kind="monthly" missing={null} />)).toContain("Nothing sent yet");
  expect(renderToStaticMarkup(<Inputs kind="monthly" missing={[]} />)).toContain("All 5 inputs are in");
  const part = renderToStaticMarkup(<Inputs kind="monthly" missing={["budget"]} />);
  expect(part).toContain("Missing: Paid media budget");
  expect(part.match(/data-got/g)).toHaveLength(4);
});

test("the review ring gives the time in words", () => {
  expect(renderToStaticMarkup(<ReviewRing left={90} limit={120} />)).toContain("<b>1 h 30 min</b> of 2 h left");
  expect(renderToStaticMarkup(<ReviewRing left={-45} limit={120} />)).toContain("45 min over");
  expect(renderToStaticMarkup(<ReviewRing left={0} limit={120} />)).toContain("No working time left");
});

test("the deadline line counts each day, keeps overdue apart and leaves empty days out of the tab order", () => {
  const today = toDay("2026-12-25");
  const html = renderToStaticMarkup(<DayLine due={[today - 4, today, today, today + 3, today + 40]} today={today} picked={null} pick={() => {}} />);
  expect(html).toContain('aria-label="Overdue: 1 due"');
  expect(html).toContain('aria-label="Friday 25 December: 2 due"');
  expect(html).toContain('aria-label="Monday 28 December: 1 due"');
  expect(html.match(/disabled=""/g)).toHaveLength(12);
});

test("the report grid offers to start a month only to that client's project manager", () => {
  const html = renderToStaticMarkup(<ReportGrid today="2026-12-25" open={() => {}} start={() => {}}
    clients={[{ id: "a", name: "Ayla", isPM: true }, { id: "b", name: "Bram", isPM: false }]}
    drafts={[{ id: "d", account_id: "b", period: "2026-12", title: "" }]} published={[{ id: "p", account_id: "a", period: "2026-11", title: "Nov" }]} />);
  expect(html).toContain("Ayla, November 2026: published. Open");
  expect(html).toContain("Ayla, July 2026: nothing yet. Start the report");
  expect(html).not.toContain("Bram, December 2026");
});

test("a client without a working calendar is not shown as having lost no time", () => {
  const none = { client: 0, agency: 0, external: 0 };
  const html = renderToStaticMarkup(<DelayBars rows={[{ id: "a", name: "Ayla", minutes: { client: 960, agency: 10, external: 0 }, delays: { client: 1, agency: 1, external: 0 } }, { id: "b", name: "Bram", minutes: null, delays: none }]} />);
  expect(html).toContain("16 h");
  expect(html).toContain("under 1 h");
  expect(html).toContain("lost time can’t be measured");
});
