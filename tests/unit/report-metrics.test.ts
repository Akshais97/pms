import { expect, test } from "vitest";
import { mergeMetrics, periodFromText, validateExtraction } from "@/lib/server/services/report-extract";
import { reportAsOf } from "@/lib/server/services/collab";
import { compareMetrics, monthsBetween, needsReview, previousWindow, type PublishedMetric } from "@/lib/shared/report-metrics";

test("today's 'data as of' date is valid at any hour and never stored in the future", () => {
  // 00:30 IST on 23 Dec is still 22 Dec in UTC: the old UTC default would have picked the wrong day.
  const at = new Date("2026-12-22T19:00:00Z");
  const r = reportAsOf("2026-12-23", "Asia/Kolkata", at);
  expect(r.day).toBe("2026-12-23");
  expect(r.at.getTime()).toBeLessThanOrEqual(at.getTime());
  // A past date is stored as the end of that day in the workspace zone.
  expect(reportAsOf("2026-12-01", "Asia/Kolkata", at).at.toISOString()).toBe("2026-12-01T18:29:59.000Z");
  expect(() => reportAsOf("2026-12-24", "Asia/Kolkata", at)).toThrow();
  expect(() => reportAsOf("2026-02-30", "Asia/Kolkata", at)).toThrow();
  // Timestamps still work for API callers, with the same future check.
  expect(() => reportAsOf("2026-12-23T05:00:00Z", "Asia/Kolkata", at)).toThrow();
});

test("model output is validated: unknown keys, bad pages and duplicates dropped, unreadable values kept as uncertain", () => {
  const out = validateExtraction({
    period: "2026-09",
    metrics: [
      { platform: "Instagram", key: "views", label: "Views", value: 120400, unit: "count", page: 2, readable: true },
      { platform: "Instagram", key: "views", label: "Views again", value: 1, unit: "count", page: 2, readable: true },
      { platform: "Instagram", key: "made_up", label: "Vibes", value: 9, unit: "count", page: 2, readable: true },
      { platform: "Facebook", key: "reach", label: "Reach", value: 50, unit: "count", page: 99, readable: true },
      { platform: "Facebook", key: "interactions", label: "Interactions", value: null, unit: "count", page: 3, readable: false },
    ],
  }, 4);
  expect(out.period).toBe("2026-09");
  expect(out.metrics.map(m => `${m.platform}:${m.key}`)).toEqual(["Instagram:views", "Facebook:interactions"]);
  expect(out.metrics.every(m => m.status === "uncertain" && m.source === "ai")).toBe(true);
  expect(out.metrics[1].value).toBeNull();
  expect(() => validateExtraction({ period: "x", metrics: "nope" }, 4)).toThrow("extraction_invalid");
  expect(validateExtraction({ period: "September", metrics: [] }, 4).period).toBeNull();
});

test("text-layer values win over model values for the same metric", () => {
  const text = [{ platform: "Instagram", key: "views", label: "Views", value: 100, unit: "count" as const, page: 1, status: "extracted" as const, source: "text" as const }];
  const ai = [
    { platform: "Instagram", key: "views", label: "Views", value: 999, unit: "count" as const, page: 1, status: "uncertain" as const, source: "ai" as const },
    { platform: "Instagram", key: "reach", label: "Reach", value: 80, unit: "count" as const, page: 1, status: "uncertain" as const, source: "ai" as const },
  ];
  const merged = mergeMetrics(text, ai);
  expect(merged.find(m => m.key === "views")?.value).toBe(100);
  expect(merged.find(m => m.key === "reach")?.source).toBe("ai");
  expect(needsReview(merged[1])).toBe(true);
  expect(needsReview({ status: "confirmed", value: 3 })).toBe(false);
});

test("reporting period comes only from a single stated month", () => {
  expect(periodFromText("September 1 - September 30, 2026")).toBe("2026-09");
  expect(periodFromText("August 15 - September 14, 2026")).toBeNull();
  expect(periodFromText(undefined)).toBeNull();
});

test("comparisons use the same platform, metric and unit; zero or missing previous values give no percentage", () => {
  const m = (period: string, platform: string, key: string, value: number, unit: "count" | "percent" = "count"): PublishedMetric => ({ reportId: period, period, platform, key, label: key, value, unit, page: 1 });
  const cmp = compareMetrics(
    [m("2026-10", "Instagram", "views", 150), m("2026-10", "Facebook", "views", 10), m("2026-10", "Instagram", "engagementRate", 4.5, "percent"), m("2026-10", "Instagram", "reach", 70)],
    [m("2026-09", "Instagram", "views", 100), m("2026-09", "Facebook", "views", 0), m("2026-09", "Instagram", "engagementRate", 4, "percent")],
  );
  expect(cmp[0].change).toBeCloseTo(0.5);
  expect(cmp[1].change).toBeNull();
  expect(cmp[2].change).toBeCloseTo(0.5); // percentage points
  expect(cmp[3]).toMatchObject({ previous: null, change: null });
  expect(monthsBetween("2026-11", "2027-02")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  expect(previousWindow("2026-11", "2027-02")).toEqual({ from: "2026-07", to: "2026-10" });
});
