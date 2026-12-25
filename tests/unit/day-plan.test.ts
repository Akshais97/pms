import { describe, expect, it } from "vitest";
import { clashes, clock, DEFAULT_DAY as D, endOf, free, length, mins, nextFree, pieces, readBlocks, suggest, trade, spell } from "@/lib/shared/day-plan";
const t = mins;
describe("a working day of 9 to 1 and 2 to 6", () => {
  it("is eight hours and work flows over lunch without counting it", () => {
    expect(length(D)).toBe(480);
    expect(pieces(t("12:00"), 120, D)).toEqual([[t("12:00"), t("13:00")], [t("14:00"), t("15:00")]]);
    expect(clock(endOf(t("12:00"), 120, D)!)).toBe("15:00");
    expect(endOf(t("12:00"), 60, D)).toBe(t("13:00"));
  });
  it("has no room in the break, before opening or past closing", () => { for (const [s, m] of [["13:15", 30], ["08:00", 60], ["17:30", 45], ["18:00", 15]] as const) expect(pieces(t(s), m, D)).toBeNull(); });
  it("finds clashes and the next free start", () => {
    const busy = [{ start: t("09:00"), minutes: 90 }, { start: t("12:30"), minutes: 60 }];
    expect(clashes(t("10:30"), 120, busy, D)).toBeUndefined();
    expect(clashes(t("10:00"), 60, busy, D)).toBe(busy[0]);
    expect(clashes(t("14:15"), 30, busy, D)).toBe(busy[1]);
    expect(free(busy, D)).toEqual([[t("10:30"), t("12:30")], [t("14:30"), t("18:00")]]);
    expect(nextFree(150, busy, D)).toBe(t("14:30"));
    expect(nextFree(300, busy, D)).toBeNull();
  });
  it("suggests work in order, shortens what doesn't fit and stops when the day is full", () => {
    const r = suggest([{ id: 1, minutes: 60 }, { id: 2, minutes: 240 }, { id: 3, minutes: 480 }, { id: 4, minutes: 60 }], [], D, t("10:07"));
    expect(r.map((x) => [x.work.id, clock(x.start), x.minutes])).toEqual([[1, "10:15", 60], [2, "11:15", 240], [3, "16:15", 105]]);
  });
  it("falls back to the usual hours when stored ones make no sense", () => {
    expect(readBlocks([["10:00", "14:00"], ["15:00", "19:00"]])).toEqual([[600, 840], [900, 1140]]);
    for (const bad of [null, [], [["9", "10"]], [["12:00", "10:00"]], [["09:00", "13:00"], ["12:00", "18:00"]]]) expect(readBlocks(bad)).toEqual(D);
  });
});
describe("swapping", () => {
  const s = (start: string, minutes: number) => ({ start: t(start), minutes });
  it("changes the order of neighbours with different lengths", () => { const r = trade(s("09:00", 60), s("10:00", 180), true, D); expect([clock(r.b), clock(r.a)]).toEqual(["09:00", "12:00"]); });
  it("keeps the later start when there is a gap", () => { const r = trade(s("09:00", 60), s("15:00", 60), true, D); expect([clock(r.b), clock(r.a)]).toEqual(["09:00", "15:00"]); });
  it("steps over lunch", () => { const r = trade(s("12:00", 60), s("14:00", 60), true, D); expect([clock(r.b), clock(r.a)]).toEqual(["12:00", "14:00"]); });
  it("gives each person the other's time", () => { expect(trade(s("09:00", 60), s("15:00", 60), false, D)).toEqual({ a: t("15:00"), b: t("09:00") }); });
  it("writes time the way people say it", () => {
    expect([15, 45, 60, 90, 345, 0].map(spell)).toEqual(["15 min", "45 min", "1 h", "1 h 30 min", "5 h 45 min", "0 min"]);
  });
});
