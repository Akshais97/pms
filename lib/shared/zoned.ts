import { Temporal } from "@js-temporal/polyfill";

/** "YYYY-MM-DDTHH:MM" wall time in the workspace zone → ISO instant (not the browser's zone). */
export function zonedToIso(local: string, zone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  try {
    return new Date(Temporal.PlainDateTime.from(local).toZonedDateTime(zone, { disambiguation: "later" }).epochMilliseconds).toISOString();
  } catch {
    return null;
  }
}

/** ISO instant → "YYYY-MM-DDTHH:MM" wall time in the workspace zone, for datetime-local inputs. */
export function isoToZoned(iso: string | Date | null | undefined, zone: string): string {
  if (!iso) return "";
  const z = Temporal.Instant.fromEpochMilliseconds(new Date(iso).getTime()).toZonedDateTimeISO(zone);
  return z.toPlainDateTime().toString({ smallestUnit: "minute" });
}

/** "YYYY-MM-DDTHH:MM" for the given wall time `days` from today in the workspace zone. */
export function zonedDayAt(zone: string, days: number, hour: number, minute = 0, at: number = Date.now()): string {
  const d = Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(zone).toPlainDate().add({ days });
  return d.toPlainDateTime({ hour, minute }).toString({ smallestUnit: "minute" });
}
