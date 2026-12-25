// "Realistic finish": the plan, corrected by how long this kind of work and this client really took before.
// Pure arithmetic over finished work. No guesses: with fewer than three past items nothing is corrected.
import { addWorkingMinutes, type WorkCalendar } from "./calendar";
import { topoOrder, type SchedTask } from "./schedule";

/** ratio: time taken / time planned. late: working minutes past the due time. response: working minutes to answer. */
export type RateKind = "ratio" | "late" | "response";
export type Sample = { id: string; title: string; accountId: string; client: string; planned: number | null; took: number; value: number; at: Date };
export type Rate = { key: string; kind: RateKind; basis: "client" | "all" | null; average: number | null; samples: (Sample & { used: boolean })[] };

export const ENOUGH = 3;
/** One forgotten task shouldn't bend every date, so far-off items start left out. A person can put them back. */
const farOff = (kind: RateKind, s: Sample, day: number) => (kind === "ratio" ? s.value > 5 || s.value < 0.2 : s.value > 30 * day);

/** This client's own history when there is enough of it, otherwise everyone's. The last twelve count. */
export function learn(key: string, kind: RateKind, all: Sample[], accountId: string, day: number, skip?: Set<string>): Rate {
  const recent = (s: Sample[]) => [...s].sort((a, b) => +b.at - +a.at).slice(0, 12);
  const own = recent(all.filter((s) => s.accountId === accountId));
  // How fast a client answers says nothing about another client.
  const pool = own.length >= ENOUGH || kind !== "ratio" ? own : recent(all), basis = pool.length < ENOUGH ? null : pool === own ? ("client" as const) : ("all" as const);
  const samples = pool.map((s) => ({ ...s, used: skip ? !skip.has(s.id) : !farOff(kind, s, day) }));
  const used = samples.filter((s) => s.used);
  return { key, kind, basis, average: basis && used.length ? used.reduce((n, s) => n + s.value, 0) / used.length : null, samples };
}

export type RealTask = SchedTask & { rate: string | null };
export type Realistic = { start: Date; finish: Date; planned: number | null; minutes: number | null; rate: string | null; drivenBy: string | null; /** False when history changes nothing here, or before it. */ learned: boolean };

/** The same walk as the normal forecast, with corrected lengths. Unfinished work never finishes in the past. */
export function realistic(tasks: RealTask[], rates: Map<string, Rate>, cal: WorkCalendar, now: Date): Map<string, Realistic> {
  const out = new Map<string, Realistic>();
  for (const x of topoOrder(tasks)) {
    const t = x as RealTask, avg = t.rate ? rates.get(t.rate)?.average ?? null : null, kind = t.rate ? rates.get(t.rate)?.kind : undefined;
    if (t.actualFinish) { out.set(t.id, { start: t.actualFinish, finish: t.actualFinish, planned: null, minutes: null, rate: null, drivenBy: null, learned: false }); continue; }
    if (t.isInput) {
      const due = t.inputDue ?? now, late = kind === "late" && avg ? Math.round(avg) : 0, at = late ? addWorkingMinutes(due, late, cal) : due;
      out.set(t.id, { start: due, finish: at < now ? now : at, planned: 0, minutes: late, rate: avg === null ? null : t.rate, drivenBy: null, learned: late > 0 });
      continue;
    }
    let start = t.plannedStart ?? null, drivenBy: string | null = null, learned = false;
    if (t.readyAt && (!start || t.readyAt > start)) start = t.readyAt;
    for (const d of t.dependsOn) {
      const f = out.get(d);
      if (f && (!start || f.finish > start)) { start = f.finish; drivenBy = d; learned = f.learned; }
    }
    start ??= now;
    const planned = t.durationMinutes;
    if (planned == null) { out.set(t.id, { start, finish: start < now ? now : start, planned, minutes: null, rate: null, drivenBy, learned }); continue; }
    const minutes = Math.round(avg === null ? planned : kind === "ratio" ? planned * avg : avg), finish = addWorkingMinutes(start, minutes, cal);
    out.set(t.id, { start, finish: finish < now ? now : finish, planned, minutes, rate: avg === null ? null : t.rate, drivenBy, learned: learned || (avg !== null && Math.abs(minutes - planned) >= 15) });
  }
  return out;
}

/** Extra working time revisions are likely to take beyond the rounds the price covers. Unknown stays unknown. */
export function erosion(items: { due: Date; used: number }[], averageRounds: number | null, included: number | null, perRound: number | null, now: Date) {
  const weeks = [0, 1, 2].map((n) => ({ n, items: 0, minutes: 0 }));
  for (const i of items) {
    const n = Math.min(2, Math.max(0, Math.floor((+i.due - +now) / (7 * 86400_000))));
    weeks[n].items++;
    if (averageRounds !== null && included !== null && perRound !== null) weeks[n].minutes += Math.max(0, Math.max(averageRounds, i.used) - included) * perRound;
  }
  const known = averageRounds !== null && included !== null && perRound !== null;
  return { weeks: weeks.map((w) => ({ ...w, minutes: known ? Math.round(w.minutes) : null })), minutes: known ? Math.round(weeks.reduce((s, w) => s + w.minutes, 0)) : null };
}
