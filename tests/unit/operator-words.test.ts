import { describe, expect, it } from "vitest";
import { alike, pick, rank, score } from "@/lib/shared/match";
import { readWhen, wasSaid } from "@/lib/shared/when";
import { isoToZoned } from "@/lib/shared/zoned";

const id = (s: string) => s;
describe("names that are close, not exact", () => {
  const people = ["Priya Sharma", "Priyank Shah", "Rahul Verma", "Meera Iyer", "Zoya Khan"];
  it("finds a person from a first name or a mishearing", () => {
    expect(pick("Rahul", people, id).one).toBe("Rahul Verma");
    expect(pick("rahool", people, id).one).toBe("Rahul Verma");
    expect(pick("Mira", people, id).near).toContain("Meera Iyer");
    expect(pick("Priya", people, id).one).toBe("Priya Sharma");
    expect(pick("Priya Sharma's", people, id).one).toBe("Priya Sharma");
  });
  it("asks when two fit equally, and finds nobody rather than a stranger", () => {
    expect(pick("Priya", ["Priya Sharma", "Priya Nair"], id)).toEqual({ one: null, near: ["Priya Sharma", "Priya Nair"] });
    expect(pick("Kunal", people, id)).toEqual({ one: null, near: [] });
  });
  it("keeps clients apart that differ in one letter", () => {
    expect(pick("Client A", ["Test Client A", "Test Client B"], id).one).toBe("Test Client A");
    expect(pick("test client b", ["Test Client A", "Test Client B"], id).one).toBe("Test Client B");
  });
  it("finds work from the words that matter, and keeps numbers apart", () => {
    const work = ["Diwali reel 1", "Diwali reel 2", "Meta launch", "Landing page headline", "Keyword refresh"];
    expect(rank("the Diwali Reels", work, id).slice(0, 2).map((r) => r.item)).toEqual(["Diwali reel 1", "Diwali reel 2"]);
    expect(pick("diwali reel 2", work, id).one).toBe("Diwali reel 2");
    expect(pick("the meta lunch", work, id).one).toBe("Meta launch");
    expect(pick("landingpage headline", work, id).one).toBe("Landing page headline");
    expect(alike("2", "3")).toBe(0);
    expect(score("invoice", "Keyword refresh")).toBeLessThan(0.4);
  });
});

// Friday 25 December 2026, 11:00 in Kolkata.
const now = new Date("2026-12-25T05:30:00Z"), zone = "Asia/Kolkata", had = new Date("2026-12-29T10:30:00Z"); // Tue 16:00
const at = (s: string, from: Date | null = null) => { const r = readWhen(s, { now, zone, from }); return r && isoToZoned(r.at, zone).replace("T", " "); };
describe("date words", () => {
  it.each([
    ["tomorrow", "2026-12-26 18:00"], ["by tomorrow 4pm", "2026-12-26 16:00"], ["day after tomorrow", "2026-12-27 18:00"], ["today EOD", "2026-12-25 18:00"], ["EOD", "2026-12-25 18:00"],
    ["Monday", "2026-12-28 18:00"], ["by Friday", "2027-01-01 18:00"], ["next Friday", "2027-01-01 18:00"], ["next monday at 10:30", "2026-12-28 10:30"], ["Tuesday next week", "2026-12-29 18:00"], ["thurs", "2026-12-31 18:00"],
    ["in 3 days", "2026-12-28 18:00"], ["in two working days", "2026-12-29 18:00"], ["in a week", "2027-01-01 18:00"], ["in 2 hours", "2026-12-25 13:00"], ["end of the week", "2026-12-25 18:00"], ["end of next week", "2027-01-01 18:00"], ["end of month", "2026-12-31 18:00"],
    ["12 Jan", "2027-01-12 18:00"], ["Jan 12th", "2027-01-12 18:00"], ["the 28th", "2026-12-28 18:00"], ["the 5th", "2027-01-05 18:00"], ["5/1", "2027-01-05 18:00"], ["2027-02-01", "2027-02-01 18:00"], ["Friday 8 January at 5.30 pm", "2027-01-08 17:30"], ["noon tomorrow", "2026-12-26 12:00"],
  ])("%s", (said, want) => expect(at(said)).toBe(want));
  it("moves from the date the work has, and keeps its time", () => {
    expect(at("2 days later", had)).toBe("2026-12-31 16:00");
    expect(at("by 2 days", had)).toBe("2026-12-31 16:00");
    expect(at("a day earlier", had)).toBe("2026-12-28 16:00");
    expect(at("by 3 working days", had)).toBe("2027-01-01 16:00");
    expect(at("Friday", had)).toBe("2027-01-01 16:00");
    expect(at("2 days later")).toBeNull();
  });
  it.each(["soon", "next week", "ASAP", "after the shoot", "31 February", "Monday 8 January", "25:70", "later", "when Rahul is back"])("doesn't guess at “%s”", (said) => expect(at(said, had)).toBeNull());
  it("only accepts words the person used", () => {
    const text = "Assign that to Priya for tomorrow, and push the Meta launch to Friday.";
    expect(wasSaid("tomorrow", text)).toBe(true);
    expect(wasSaid("Friday", text)).toBe(true);
    expect(wasSaid("2027-01-01", text)).toBe(false);
    expect(wasSaid("day", text)).toBe(false);
  });
});
