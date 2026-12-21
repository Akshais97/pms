// Adapted from Client_Portal_Agent_Kit/workshop/components/risk/risk.ts.
// Risk radar rules (TRD section 7). Every signal comes from a dated record or a count, and carries its evidence and
// one recommended action. There is no score. Pure functions: the portal can run them on the server.
import { long, workingDays, type Calendar, type Day } from "@/components/gantt/schedule";
import { explain, overflows, units, type ScopeLine } from "@/components/scope/scope";

export type Side = "client" | "agency";
/** Clockwise from the top. Late inputs and fixed dates sit beside the ring labels because they rarely land on them. */
export const KINDS = ["target", "deadline", "approval", "rounds", "scope", "capacity", "input"] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_LABEL: Record<Kind, string> = {
  input: "Late inputs", target: "Fixed dates", deadline: "Deadlines", approval: "Approvals", rounds: "Revisions", scope: "Extra scope", capacity: "Team capacity",
};

export type Facts = {
  today: Day;
  calendar: Calendar;
  /** Inputs the work is waiting for. */
  inputs: { id: string; title: string; from: Side; due: Day; received?: Day; holdsUp: string[]; href?: string }[];
  /** Dates that can't move, with the day the work before them is forecast to be ready. */
  targets: { id: string; title: string; date: Day; ready: Day; href?: string }[];
  deadlines: { id: string; title: string; owner: Side; due: Day; href?: string }[];
  approvals: { id: string; title: string; sent: Day; due: Day; href?: string }[];
  projects: { id: string; title: string; rounds: number; href?: string }[];
  scope: (ScopeLine & { href?: string })[];
  /** Agency only. The server leaves it out for clients. */
  capacity?: { id: string; team: string; booked: number; available: number; href?: string }[];
};
/** The TRD's pilot defaults. Each account can change them. */
export type Limits = { soon: number; rounds: number };
export const PILOT: Limits = { soon: 2, rounds: 3 };

export type Signal = {
  id: string;
  kind: Kind;
  /** act: a limit has been passed. watch: it is close. */
  level: "act" | "watch";
  /** Working days until the date; negative once it has passed; null when the signal is a count. */
  days: number | null;
  /** The date has passed. `days` can still be 0 then: a weekend adds no working day. */
  late: boolean;
  /** `days` in words. */
  timing: string;
  title: string;
  evidence: string[];
  action: string;
  owner: Side;
  href?: string;
};

/** Working days from today to a date: 0 today, 1 the next working day, negative once it is over. */
export function daysLeft(today: Day, date: Day, cal: Calendar): number {
  if (date === today) return 0;
  return date > today ? workingDays(today + 1, date, cal) : 0 - workingDays(date + 1, today, cal);
}
const count = (n: number) => `${n} working ${n === 1 ? "day" : "days"}`;
/** Where a date stands today. */
function due(date: Day, f: Facts) {
  const days = daysLeft(f.today, date, f.calendar), late = date < f.today;
  return { days, late, timing: late ? (days ? `${count(-days)} late` : "Late since the last working day") : days ? `${count(days)} left` : "Due today" };
}

export function assess(f: Facts, limits: Limits = PILOT): Signal[] {
  const out: Signal[] = [];
  const counted = { days: null, late: false };

  for (const i of f.inputs) {
    if (i.received !== undefined || i.due >= f.today) continue;
    out.push({
      id: `input:${i.id}`, kind: "input", level: "act", ...due(i.due, f), title: i.title, owner: i.from, href: i.href,
      evidence: [`Was due ${long(i.due)}`, ...(i.holdsUp.length ? [`Holds up ${i.holdsUp.join(" and ")}`] : [])],
      action: i.from === "client" ? "Send it, or agree a new date." : "Deliver it, or propose a new date.",
    });
  }
  for (const t of f.targets) {
    if (t.date < f.today) continue;
    // Working days between being ready and the fixed date itself.
    const spare = t.ready < t.date ? workingDays(t.ready + 1, t.date - 1, f.calendar) : 0 - workingDays(t.date, t.ready, f.calendar);
    if (spare >= limits.soon) continue;
    out.push({
      id: `target:${t.id}`, kind: "target", level: spare < 0 ? "act" : "watch", ...due(t.date, f), title: t.title, owner: "agency", href: t.href,
      evidence: [`Fixed for ${long(t.date)}`, `The work before it is forecast for ${long(t.ready)}`, spare < 0 ? `${count(-spare)} too late` : spare === 0 ? "No working day to spare" : `${count(spare)} to spare`],
      action: spare < 0 ? "Agree what to shorten, drop or move before this date." : "Keep every date before it, or agree a fallback now.",
    });
  }
  for (const d of f.deadlines) {
    const at = due(d.due, f);
    if (!at.late && at.days > limits.soon) continue;
    out.push({ id: `deadline:${d.id}`, kind: "deadline", level: at.late ? "act" : "watch", ...at, title: d.title, owner: d.owner, href: d.href, evidence: [`Due ${long(d.due)}`], action: "Finish it, or say what is in the way." });
  }
  for (const a of f.approvals) {
    const at = due(a.due, f);
    if (!at.late && at.days > limits.soon) continue;
    out.push({ id: `approval:${a.id}`, kind: "approval", level: at.late ? "act" : "watch", ...at, title: a.title, owner: "client", href: a.href, evidence: [`Sent ${long(a.sent)}`, `Answer due ${long(a.due)}`], action: "Approve it or ask for changes." });
  }
  for (const p of f.projects) {
    if (p.rounds < limits.rounds) continue;
    out.push({
      id: `rounds:${p.id}`, kind: "rounds", level: p.rounds > limits.rounds ? "act" : "watch", ...counted, timing: `${p.rounds} rounds of changes`, title: p.title, owner: "client", href: p.href,
      evidence: [`${p.rounds} rounds of changes so far`, `The warning starts at ${limits.rounds}`], action: "Agree what is left to change before the next version.",
    });
  }
  for (const o of overflows(f.scope)) {
    const href = f.scope.find((l) => l.id === o.line.id)?.href;
    out.push({ id: `scope:${o.line.id}`, kind: "scope", level: o.kind === "over" ? "act" : "watch", ...counted, timing: `${units(o.units)} ${o.kind === "over" ? "beyond scope" : "too many coming"}`,
      title: o.line.category, owner: o.line.pending ? "client" : "agency", href, evidence: explain(o),
      action: o.line.pending ? "Approve or decline the quote for the extra." : o.kind === "over" ? "Send a quote for the extra." : "Get the extra approved before the work starts." });
  }
  for (const c of f.capacity ?? []) {
    const load = c.available ? Math.round((c.booked / c.available) * 100) : 0;
    if (load < 90) continue;
    out.push({ id: `capacity:${c.id}`, kind: "capacity", level: load > 100 ? "act" : "watch", ...counted, timing: `${load}% booked`, title: c.team, owner: "agency", href: c.href, evidence: [`${c.booked} of ${c.available} hours booked this week`], action: "Move or hand over work before taking on more." });
  }
  // Passed limits first, then the nearest date. Counts follow the dated ones of the same level.
  return out.sort((a, b) => Number(b.level === "act") - Number(a.level === "act") || (a.days ?? 99) - (b.days ?? 99) || a.title.localeCompare(b.title));
}
