import { addWorkingMinutes, type WorkCalendar } from "./calendar";

export type SchedTask = {
  id: string;
  title: string;
  dependsOn: string[];
  /** Planned working minutes. null = unknown effort (forecast is provisional). */
  durationMinutes: number | null;
  /** Client inputs: the instant they are due. Pending inputs are floored at now. */
  inputDue?: Date | null;
  isInput?: boolean;
  plannedStart?: Date | null;
  actualFinish?: Date | null;
  /** Prerequisite acceptance that must happen before start (e.g. PM accepting an input). */
  readyAt?: Date | null;
};

export type Forecast = { start?: Date; finish: Date; provisional: boolean; drivenBy: string | null };

export class CycleError extends Error {
  constructor(public taskIds: string[]) {
    super("Task dependencies form a cycle");
  }
}

/** Kahn topological order. Unknown dependency ids are ignored by the caller beforehand. */
export function topoOrder(tasks: SchedTask[]): SchedTask[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const indeg = new Map(tasks.map((t) => [t.id, 0]));
  const next = new Map<string, string[]>();
  for (const t of tasks) {
    for (const d of t.dependsOn) {
      if (!byId.has(d)) continue;
      indeg.set(t.id, (indeg.get(t.id) ?? 0) + 1);
      next.set(d, [...(next.get(d) ?? []), t.id]);
    }
  }
  const queue = tasks.filter((t) => indeg.get(t.id) === 0).map((t) => t.id).sort();
  const out: SchedTask[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    out.push(byId.get(id)!);
    for (const n of (next.get(id) ?? []).sort()) {
      indeg.set(n, indeg.get(n)! - 1);
      if (indeg.get(n) === 0) queue.push(n);
    }
  }
  if (out.length !== tasks.length) throw new CycleError(tasks.filter((t) => indeg.get(t.id)! > 0).map((t) => t.id));
  return out;
}

/**
 * Deterministic forecast. Completed work uses its actual finish. A pending input uses its due time,
 * floored at now if overdue (provisional). Other work starts at the later of planned start, readiness and the
 * latest prerequisite finish, then adds planned working minutes. Delays are not summed: a join takes the max.
 */
export function forecast(tasks: SchedTask[], cal: WorkCalendar, now: Date): Map<string, Forecast> {
  const out = new Map<string, Forecast>();
  for (const t of topoOrder(tasks)) {
    if (t.actualFinish) {
      out.set(t.id, { finish: t.actualFinish, provisional: false, drivenBy: null });
      continue;
    }
    if (t.isInput) {
      const due = t.inputDue ?? now;
      const overdue = due.getTime() < now.getTime();
      out.set(t.id, { finish: overdue ? now : due, provisional: overdue || !t.inputDue, drivenBy: null });
      continue;
    }
    let start = t.plannedStart ?? null;
    let drivenBy: string | null = null;
    let provisional = false;
    if (t.readyAt && (!start || t.readyAt > start)) start = t.readyAt;
    for (const d of t.dependsOn) {
      const f = out.get(d);
      if (!f) continue;
      provisional ||= f.provisional;
      if (!start || f.finish > start) {
        start = f.finish;
        drivenBy = d;
      }
    }
    if (!start) start = now;
    if (t.durationMinutes == null) {
      out.set(t.id, { start, finish: start, provisional: true, drivenBy });
      continue;
    }
    out.set(t.id, { start, finish: addWorkingMinutes(start, t.durationMinutes, cal), provisional, drivenBy });
  }
  return out;
}

/** In-memory what-if: delay one task/input and report which forecasts move. Writes nothing. */
export function simulate(tasks: SchedTask[], cal: WorkCalendar, now: Date, taskId: string, delayMinutes: number) {
  const base = forecast(tasks, cal, now);
  const target = tasks.find((t) => t.id === taskId);
  if (!target) throw new Error("unknown task");
  const shifted = tasks.map((t) => {
    if (t.id !== taskId) return t;
    const b = base.get(t.id)!;
    // Delay = the task finishes `delayMinutes` working minutes after its current forecast.
    return { ...t, actualFinish: addWorkingMinutes(b.finish, delayMinutes, cal), isInput: false };
  });
  const after = forecast(shifted, cal, now);
  const changed: { id: string; title: string; before: string; after: string }[] = [];
  const unchanged: { id: string; title: string }[] = [];
  for (const t of tasks) {
    const a = base.get(t.id)!.finish.getTime();
    const b = after.get(t.id)!.finish.getTime();
    if (a !== b) changed.push({ id: t.id, title: t.title, before: new Date(a).toISOString(), after: new Date(b).toISOString() });
    else unchanged.push({ id: t.id, title: t.title });
  }
  return { changed, unchanged };
}
