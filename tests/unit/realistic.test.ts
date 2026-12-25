import { describe, expect, it } from "vitest";
import { erosion, learn, realistic, type RealTask, type Sample } from "@/lib/server/realistic";
import type { WorkCalendar } from "@/lib/server/calendar";

const cal: WorkCalendar = { zone: "Asia/Kolkata", workDays: [1, 2, 3, 4, 5], open: "10:00", close: "18:00", holidays: [] }, DAY = 480;
const at = (s: string) => new Date(`${s}+05:30`), now = at("2027-01-04T10:00:00"); // a Monday
const s = (id: string, value: number, accountId = "A", days = 0): Sample => ({ id, title: id, accountId, client: accountId, planned: DAY, took: value * DAY, value, at: new Date(+now - days * 864e5) });
const task = (id: string, x: Partial<RealTask> = {}): RealTask => ({ id, title: id, dependsOn: [], durationMinutes: DAY, plannedStart: now, rate: "work:copy", ...x });

describe("learning from finished work", () => {
  it("needs three past items, then takes their average", () => {
    expect(learn("work:copy", "ratio", [s("a", 1.2), s("b", 1.4)], "A", DAY)).toMatchObject({ average: null, basis: null });
    expect(learn("work:copy", "ratio", [s("a", 1.2), s("b", 1.4), s("c", 1.3)], "A", DAY)).toMatchObject({ basis: "client", average: expect.closeTo(1.3) });
  });
  it("uses other clients' work when this one has too little, but never another client's answering speed", () => {
    const all = [s("a", 1), s("b", 2, "B"), s("c", 3, "B")];
    expect(learn("work:copy", "ratio", all, "A", DAY)).toMatchObject({ basis: "all", average: 2 });
    expect(learn("client:answer", "response", all, "A", DAY)).toMatchObject({ basis: null, average: null });
  });
  it("starts a far-off item left out, and replays the sum with any choice", () => {
    const all = [s("a", 1), s("b", 2), s("c", 3), s("odd", 40)];
    expect(learn("w", "ratio", all, "A", DAY)).toMatchObject({ average: 2 });
    expect(learn("w", "ratio", all, "A", DAY, new Set(["a", "odd"])).average).toBe(2.5);
    expect(learn("w", "ratio", all, "A", DAY, new Set(["a", "b", "c", "odd"])).average).toBeNull();
  });
});

describe("realistic finish", () => {
  const rates = new Map([["work:copy", learn("work:copy", "ratio", [s("a", 1.5), s("b", 1.5), s("c", 1.5)], "A", DAY)], ["client:answer", learn("client:answer", "response", [s("d", 2 * DAY), s("e", 2 * DAY), s("f", 2 * DAY)], "A", DAY)], ["client:input", learn("client:input", "late", [s("g", DAY), s("h", DAY), s("i", DAY)], "A", DAY)]]);
  it("stretches the work, waits as long as the client usually takes, and carries both down the chain", () => {
    const r = realistic([task("copy"), task("review", { dependsOn: ["copy"], rate: "client:answer", plannedStart: null }), task("post", { dependsOn: ["review"], rate: "work:design", plannedStart: null })], rates, cal, now);
    expect(r.get("copy")).toMatchObject({ minutes: 720, learned: true, finish: at("2027-01-05T14:00:00") });
    expect(r.get("review")).toMatchObject({ minutes: 960, finish: at("2027-01-07T14:00:00"), drivenBy: "copy" });
    expect(r.get("post")).toMatchObject({ minutes: DAY, rate: null, learned: true, finish: at("2027-01-08T14:00:00") });
  });
  it("adds a client's usual lateness to an input", () => {
    expect(realistic([task("brief", { isInput: true, durationMinutes: null, inputDue: at("2027-01-05T18:00:00"), rate: "client:input" })], rates, cal, now).get("brief")!.finish).toEqual(at("2027-01-06T18:00:00"));
  });
  it("says nothing without history and never finishes open work in the past", () => {
    const r = realistic([task("x", { rate: "work:design" }), task("old", { plannedStart: at("2026-12-01T10:00:00") }), task("done", { actualFinish: at("2026-12-30T12:00:00") })], rates, cal, now);
    expect(r.get("x")!.learned).toBe(false);
    expect(r.get("old")!.finish).toEqual(now);
    expect(r.get("done")!.finish).toEqual(at("2026-12-30T12:00:00"));
  });
});

describe("revision outlook", () => {
  const due = (d: number) => ({ due: new Date(+now + d * 864e5), used: 0 });
  it("counts only rounds past the ones the price covers, week by week", () => {
    const r = erosion([due(1), due(9), { ...due(10), used: 4 }, due(20)], 2.5, 1, 120, now);
    expect(r.weeks.map((w) => [w.items, w.minutes])).toEqual([[1, 180], [2, 540], [1, 180]]);
    expect(r.minutes).toBe(900);
    expect(erosion([due(1)], 1, 2, 120, now).minutes).toBe(0);
  });
  it("stays unknown until every part is known", () => { for (const [a, i, p] of [[null, 1, 60], [2, null, 60], [2, 1, null]] as const) expect(erosion([due(1)], a, i, p, now).minutes).toBeNull(); });
});
