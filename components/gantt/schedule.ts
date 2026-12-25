// Adapted from Client_Portal_Agent_Kit/workshop/components/gantt/schedule.ts.
// Working-day scheduling for the what-if Gantt. Pure functions over whole days, with no clock and no storage, so a
// preview can never touch a live date. Rules from TRD section 5: a successor moves only when a prerequisite pushes
// it (slack absorbs the rest), parallel delays don't add up, finished work keeps its actual date, a fixed date never
// rolls, and a dependency loop is refused.

/** Days since 1970-01-01, so date arithmetic never meets a time zone. */
export type Day = number;

export type Calendar = { /** 0 = Sunday … 6 = Saturday */ workdays: number[]; holidays: Day[] };

export type GanttTask = {
  id: string;
  title: string;
  side: "client" | "agency";
  workstream: string;
  start: Day;
  /** Working days. */
  days: number;
  dependsOn: string[];
  /** The first commitment. Stored once and never rewritten. */
  original?: { start: Day; end: Day };
  agreed?: Day;
  /** Where past work says it will really end. Agency only; drawn, never planned with. */
  realistic?: Day;
  baseline?: Span;
  /** Finished on this day. */
  actual?: Day;
  /** Work has begun: the start is history and only the finish can change. */
  started?: boolean;
  /** A date that doesn't move, such as a launch. */
  fixed?: boolean;
};

export type Move = { start?: Day; days?: number };
export type Moves = Record<string, Move>;
export type Span = { start: Day; end: Day; days: number; /** The prerequisite holding it later than asked. */ heldBy?: string };
export type Plan = { spans: Record<string, Span>; cycle?: string[] };

export const toDay = (iso: string): Day => Math.round(Date.parse(`${iso}T00:00:00Z`) / 864e5);
export const toIso = (day: Day) => new Date(day * 864e5).toISOString().slice(0, 10);
const utc = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o });
const SHORT = utc({ day: "numeric", month: "short" }), LONG = utc({ weekday: "short", day: "numeric", month: "short" });
export const short = (day: Day) => SHORT.format(day * 864e5);
export const long = (day: Day) => LONG.format(day * 864e5).replace(",", "");
export const weekday = (day: Day) => new Date(day * 864e5).getUTCDay();

export const isWorking = (day: Day, cal: Calendar) => cal.workdays.includes(weekday(day)) && !cal.holidays.includes(day);

/** The nearest working day on or after (step 1) or on or before (step -1) a day. */
export function workingFrom(day: Day, cal: Calendar, step: 1 | -1 = 1): Day {
  while (!isWorking(day, cal)) day += step;
  return day;
}

/** The last day of work that starts on `start` and takes `days` working days. */
export function finishOf(start: Day, days: number, cal: Calendar): Day {
  let end = workingFrom(start, cal);
  for (let left = days - 1; left > 0; left--) end = workingFrom(end + 1, cal);
  return end;
}

/** Working days from a to b, both included. Zero when b is before a. */
export function workingDays(a: Day, b: Day, cal: Calendar): number {
  let n = 0;
  for (let d = a; d <= b; d++) if (isWorking(d, cal)) n++;
  return n;
}

/** A day moved by a number of working days, in either direction. */
export function shift(day: Day, by: number, cal: Calendar): Day {
  const step = by < 0 ? -1 : 1;
  let at = workingFrom(day, cal, step);
  for (let left = Math.abs(by); left > 0; left--) at = workingFrom(at + step, cal, step);
  return at;
}

/** Forward pass in dependency order. Returns the loop instead of dates when the links are circular. */
export function plan(tasks: GanttTask[], moves: Moves, cal: Calendar): Plan {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const spans: Record<string, Span> = {};
  const state = new Map<string, "open" | "done">();
  let cycle: string[] | undefined;

  const visit = (t: GanttTask, trail: string[]) => {
    if (cycle || state.get(t.id) === "done") return;
    if (state.get(t.id) === "open") { cycle = [...trail.slice(trail.indexOf(t.id)), t.id]; return; }
    state.set(t.id, "open");
    let ready = -Infinity, holder: string | undefined;
    for (const id of t.dependsOn) {
      const dep = byId.get(id);
      if (!dep) continue;
      visit(dep, [...trail, t.id]);
      if (cycle) return;
      if (spans[id].end > ready) { ready = spans[id].end; holder = id; }
    }
    state.set(t.id, "done");
    if (t.actual !== undefined) { spans[t.id] = { start: t.start, end: t.actual, days: workingDays(t.start, t.actual, cal) }; return; }
    if (t.fixed) { spans[t.id] = { start: t.start, end: t.start, days: 1 }; return; }
    const move = moves[t.id] ?? {};
    const pushed = t.dependsOn.some(id => spans[id] && byId.get(id)?.baseline && spans[id].end > byId.get(id)!.baseline!.end);
    if (t.baseline && !moves[t.id] && (!pushed || ready <= t.baseline.start || t.started)) { spans[t.id] = t.baseline; return; }
    const days = Math.max(1, move.days ?? t.days);
    if (t.started) { spans[t.id] = { start: t.start, end: finishOf(t.start, days, cal), days }; return; }
    const asked = workingFrom(move.start ?? t.start, cal);
    const earliest = ready === -Infinity ? asked : workingFrom(ready + 1, cal);
    const start = Math.max(asked, earliest);
    spans[t.id] = { start, end: finishOf(start, days, cal), days, heldBy: earliest > asked ? holder : undefined };
  };
  for (const t of tasks) visit(t, []);
  return cycle ? { spans: {}, cycle } : { spans };
}

/** Spare working days between the last prerequisite and a fixed date. Negative when it would be missed. */
export function slack(task: GanttTask, spans: Plan["spans"], cal: Calendar): number | null {
  const ends = task.dependsOn.map((id) => spans[id]?.end).filter((d) => d !== undefined);
  if (!ends.length) return null;
  const ready = Math.max(...ends);
  return ready < task.start ? workingDays(ready + 1, task.start - 1, cal) : -workingDays(task.start, ready, cal);
}

export type Change = { id: string; before: Span; after: Span; /** Working days the finish moves by. */ by: number };

export function compare(tasks: GanttTask[], before: Plan["spans"], after: Plan["spans"], cal: Calendar) {
  const changed: Change[] = [], unchanged: string[] = [];
  for (const t of tasks) {
    const a = before[t.id], b = after[t.id];
    if (!a || !b) continue;
    if (a.start === b.start && a.end === b.end) { unchanged.push(t.id); continue; }
    const by = b.end >= a.end ? workingDays(a.end + 1, b.end, cal) : -workingDays(b.end + 1, a.end, cal);
    changed.push({ id: t.id, before: a, after: b, by });
  }
  return { changed, unchanged };
}
