import { expect, test } from "vitest";
import { isoToZoned, zonedDayAt, zonedToIso } from "@/lib/shared/zoned";

// Date inputs are the workspace's wall time, whatever zone the browser is in.
test("a workspace wall time maps to the right instant and back", () => {
  expect(zonedToIso("2027-02-10T18:00", "Asia/Kolkata")).toBe("2027-02-10T12:30:00.000Z");
  expect(zonedToIso("2027-02-10T18:00", "America/New_York")).toBe("2027-02-10T23:00:00.000Z");
  expect(isoToZoned("2027-02-10T12:30:00.000Z", "Asia/Kolkata")).toBe("2027-02-10T18:00");
  expect(isoToZoned("2027-02-10T12:30:00.000Z", "America/New_York")).toBe("2027-02-10T07:30");
  expect(zonedToIso("2027-02-10", "Asia/Kolkata")).toBeNull();
  expect(zonedToIso("", "Asia/Kolkata")).toBeNull();
});

test("a skipped DST hour resolves forward instead of failing", () => {
  expect(zonedToIso("2027-03-14T02:30", "America/New_York")).toBe("2027-03-14T07:30:00.000Z");
});

test("'tomorrow 11:00' follows the workspace calendar day, not the browser's", () => {
  const lateUtc = Date.parse("2027-02-10T20:00:00Z"); // already 11 Feb 01:30 in Kolkata
  expect(zonedDayAt("Asia/Kolkata", 1, 11, 0, lateUtc)).toBe("2027-02-12T11:00");
  expect(zonedDayAt("America/New_York", 1, 11, 0, lateUtc)).toBe("2027-02-11T11:00");
});
