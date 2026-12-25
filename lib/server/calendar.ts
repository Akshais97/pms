import { Temporal } from "@js-temporal/polyfill";

/** An account's working calendar. Values come from account settings; validate with the pilot owner before go-live. */
export type WorkCalendar = {
  zone: string; // IANA
  workDays: number[]; // ISO weekday 1=Mon … 7=Sun
  open: string; // "HH:MM"
  close: string; // "HH:MM"
  holidays: string[]; // "YYYY-MM-DD" local dates
};

export function calendarFromSettings(timezone: string, settings: unknown): WorkCalendar | null {
  const s = (settings ?? {}) as Record<string, unknown>;
  const c = s.calendar as Partial<WorkCalendar> | undefined;
  if (!c || !Array.isArray(c.workDays) || typeof c.open !== "string" || typeof c.close !== "string") return null;
  return { zone: timezone, workDays: c.workDays, open: c.open, close: c.close, holidays: Array.isArray(c.holidays) ? c.holidays : [] };
}

const toZdt = (d: Date, zone: string) => Temporal.Instant.fromEpochMilliseconds(d.getTime()).toZonedDateTimeISO(zone);
const toDate = (z: Temporal.ZonedDateTime) => new Date(z.epochMilliseconds);

function windowFor(day: Temporal.PlainDate, cal: WorkCalendar) {
  if (!cal.workDays.includes(day.dayOfWeek)) return null;
  if (cal.holidays.includes(day.toString())) return null;
  const open = day.toZonedDateTime({ timeZone: cal.zone, plainTime: Temporal.PlainTime.from(cal.open) });
  const close = day.toZonedDateTime({ timeZone: cal.zone, plainTime: Temporal.PlainTime.from(cal.close) });
  return { open, close };
}

const MAX_DAYS = 3660;

/** Add working minutes. A start at or after close rolls to the next opening. Ending exactly at close stays at close. */
export function addWorkingMinutes(start: Date, minutes: number, cal: WorkCalendar): Date {
  if (!Number.isFinite(minutes) || minutes < 0) throw new Error("minutes must be a non-negative number");
  if (minutes === 0) return new Date(start);
  let cursor = toZdt(start, cal.zone);
  // A live start can include seconds. Carry the exact remainder across closing
  // and opening times in milliseconds, since Temporal rejects fractional minutes.
  let left = Math.round(minutes * 60_000);
  let day = cursor.toPlainDate();
  for (let i = 0; i < MAX_DAYS; i++, day = day.add({ days: 1 })) {
    const w = windowFor(day, cal);
    if (!w) continue;
    const from = Temporal.ZonedDateTime.compare(cursor, w.open) > 0 ? cursor : w.open;
    if (Temporal.ZonedDateTime.compare(from, w.close) >= 0) continue;
    const avail = w.close.epochMilliseconds - from.epochMilliseconds;
    if (left <= avail) return toDate(from.add({ milliseconds: left }));
    left -= avail;
    cursor = w.close;
  }
  throw new Error("working calendar has no working time");
}

/** Working minutes inside [a, b). Zero when b <= a. */
export function workingMinutesBetween(a: Date, b: Date, cal: WorkCalendar): number {
  if (b.getTime() <= a.getTime()) return 0;
  const start = toZdt(a, cal.zone);
  const end = toZdt(b, cal.zone);
  let total = 0;
  let day = start.toPlainDate();
  const last = end.toPlainDate();
  for (let i = 0; i < MAX_DAYS && Temporal.PlainDate.compare(day, last) <= 0; i++, day = day.add({ days: 1 })) {
    const w = windowFor(day, cal);
    if (!w) continue;
    const s = Temporal.ZonedDateTime.compare(start, w.open) > 0 ? start : w.open;
    const e = Temporal.ZonedDateTime.compare(end, w.close) < 0 ? end : w.close;
    if (Temporal.ZonedDateTime.compare(e, s) > 0) total += s.until(e).total({ unit: "minutes" });
  }
  return Math.round(total);
}

/** Closing time of the working day that contains this instant, or of the next one when that day is over or off. */
export function endOfWorkday(at: Date, cal: WorkCalendar): Date {
  let day = toZdt(at, cal.zone).toPlainDate();
  for (let i = 0; i < MAX_DAYS; i++, day = day.add({ days: 1 })) {
    const w = windowFor(day, cal);
    if (w && w.close.epochMilliseconds > at.getTime()) return toDate(w.close);
  }
  throw new Error("working calendar has no working time");
}

export const WORKDAY_MINUTES = (cal: WorkCalendar) =>
  Temporal.PlainTime.from(cal.open).until(Temporal.PlainTime.from(cal.close)).total({ unit: "minutes" });

/** Local calendar date ("YYYY-MM-DD") of an instant in a zone. */
export const localDate = (d: Date, zone: string) => toZdt(d, zone).toPlainDate().toString();
