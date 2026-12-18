// A replaceable clock so scheduling rules can be tested with a fake time.
let fixed: Date | null = null;

export function now(): Date {
  return fixed ? new Date(fixed) : new Date();
}

/** Test-only: freeze the clock. Refused in production. */
export function setFakeNow(d: Date | null) {
  if (process.env.NODE_ENV === "production") throw new Error("fake clock is not available in production");
  fixed = d;
}
