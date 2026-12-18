import { describe, expect, it } from "vitest";
import { addWorkingMinutes, workingMinutesBetween, type WorkCalendar } from "@/lib/server/calendar";
import { forecast, simulate, CycleError, type SchedTask } from "@/lib/server/schedule";

// TRD §5 pilot fixture (test input only).
const cal: WorkCalendar = { zone: "Asia/Kolkata", workDays: [1, 2, 3, 4, 5], open: "10:00", close: "18:00", holidays: ["2026-12-25", "2027-01-01"] };
const ist = (s: string) => new Date(`${s}+05:30`);
const DAY = 480;

describe("working calendar (T05)", () => {
  it("preserves seconds and milliseconds when live forecasts cross a weekend", () => {
    expect(addWorkingMinutes(ist("2026-12-18T10:53:54.230"),DAY,cal)).toEqual(ist("2026-12-21T10:53:54.230"));
  });
  it("release Thu 3 Dec close + 2 working days = Mon 7 Dec close", () => {
    expect(addWorkingMinutes(ist("2026-12-03T18:00:00"), 2 * DAY, cal)).toEqual(ist("2026-12-07T18:00:00"));
  });
  it("ten production days after Mon 7 Dec close end Mon 21 Dec close", () => {
    expect(addWorkingMinutes(ist("2026-12-07T18:00:00"), 10 * DAY, cal)).toEqual(ist("2026-12-21T18:00:00"));
  });
  it("three working days after 24 Dec close end 30 Dec close (25 Dec holiday)", () => {
    expect(addWorkingMinutes(ist("2026-12-24T18:00:00"), 3 * DAY, cal)).toEqual(ist("2026-12-30T18:00:00"));
  });
  it("late brief: client lateness 16 working hours, agency intake wait 8", () => {
    expect(workingMinutesBetween(ist("2026-11-30T18:00:00"), ist("2026-12-02T18:00:00"), cal)).toBe(16 * 60);
    expect(workingMinutesBetween(ist("2026-12-02T18:00:00"), ist("2026-12-03T18:00:00"), cal)).toBe(8 * 60);
  });
  it("weekends and holidays contribute no working time", () => {
    expect(workingMinutesBetween(ist("2026-12-18T18:00:00"), ist("2026-12-21T10:00:00"), cal)).toBe(0);
  });
});

describe("forecast engine (T05)", () => {
  const now = ist("2026-12-03T18:00:00");
  it("paid plan forecast after a late budget is Tue 8 Dec 18:00", () => {
    const tasks: SchedTask[] = [
      { id: "budget", title: "Budget", dependsOn: [], durationMinutes: null, isInput: true, actualFinish: ist("2026-12-02T18:00:00") },
      { id: "paid", title: "Paid plan", dependsOn: ["budget"], durationMinutes: 3 * DAY, readyAt: ist("2026-12-03T18:00:00") },
    ];
    expect(forecast(tasks, cal, now).get("paid")!.finish).toEqual(ist("2026-12-08T18:00:00"));
  });
  it("parallel delays of 2 and 3 days shift a zero-slack join by 3, not 5", () => {
    const start = ist("2026-12-07T10:00:00");
    const mk = (extra: [number, number]): SchedTask[] => [
      { id: "a", title: "A", dependsOn: [], durationMinutes: (1 + extra[0]) * DAY, plannedStart: start },
      { id: "b", title: "B", dependsOn: [], durationMinutes: (1 + extra[1]) * DAY, plannedStart: start },
      { id: "j", title: "Join", dependsOn: ["a", "b"], durationMinutes: DAY },
    ];
    const base = forecast(mk([0, 0]), cal, now).get("j")!.finish;
    const late = forecast(mk([2, 3]), cal, now).get("j")!.finish;
    expect(workingMinutesBetween(base, late, cal)).toBe(3 * DAY);
  });
  it("rejects cycles", () => {
    expect(() => forecast([
      { id: "a", title: "A", dependsOn: ["b"], durationMinutes: 60 },
      { id: "b", title: "B", dependsOn: ["a"], durationMinutes: 60 },
    ], cal, now)).toThrow(CycleError);
  });
  it("is deterministic and the what-if changes only dependants", () => {
    const tasks: SchedTask[] = [
      { id: "budget", title: "Budget", dependsOn: [], durationMinutes: null, isInput: true, inputDue: ist("2026-12-07T18:00:00") },
      { id: "paid", title: "Paid plan", dependsOn: ["budget"], durationMinutes: 3 * DAY },
      { id: "organic", title: "Organic posts", dependsOn: [], durationMinutes: 5 * DAY, plannedStart: ist("2026-12-04T10:00:00") },
    ];
    expect(forecast(tasks, cal, now)).toEqual(forecast(tasks, cal, now));
    const r = simulate(tasks, cal, now, "budget", DAY);
    expect(r.changed.map((c) => c.id).sort()).toEqual(["budget", "paid"]);
    expect(r.unchanged.map((c) => c.id)).toEqual(["organic"]);
  });
});
