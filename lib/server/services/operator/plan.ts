import "server-only";
import { addWorkingMinutes, workingMinutesBetween } from "../../calendar";
import { pick, rank, score } from "@/lib/shared/match";
import { readWhen, wasSaid } from "@/lib/shared/when";
import { ctxOf, type Person, type Row, type World } from "./world";

/** What the model may ask for: the person's own words, sorted into slots. It holds no ids, no dates and no results. */
export const ACTIONS = ["status", "assign", "date", "new_task", "note", "nudge", "reminder", "meeting"] as const;
export const STATES = ["open", "overdue", "due_today", "due_this_week", "unassigned", "done"] as const;
export const STATUSES = ["planned", "in_progress", "awaiting_client", "in_review", "complete", "cancelled", "approved"] as const;
export type Find = { words: string | null; client: string | null; project: string | null; owner: string | null; type: string | null; state: (typeof STATES)[number] | null; every: boolean };
export type Intent = { action: (typeof ACTIONS)[number]; find: Find | null; status: (typeof STATUSES)[number] | null; person: string | null; least_busy_in: string | null; when: string | null; title: string | null; text: string | null; people: string[] | null; minutes: number | null };

export type Kind = "status" | "assign" | "date" | "task" | "note" | "nudge" | "reminder" | "meeting";
export type Field = "client" | "project" | "record" | "person" | "people" | "at" | "which" | "where" | "title" | "text" | "status";
export type Option = { value: string; label: string; detail?: string };
export type Edit = { field: Field; label: string; needed: boolean; value: string; input: "choice" | "date" | "text"; options?: Option[]; note?: string };
/** A step as the server will run it. Everything in here was found by the server or chosen by the person. */
export type Args = {
  kind: Kind; accountId: string | null; projectId: string | null; record: string | null; records: string[]; person: string | null; people: string[]; at: string | null; status: string | null; title: string; text: string; minutes: number;
  which: "client" | "internal"; where: "private" | "chat"; parent: number | null; why: string | null; near: Option[] | null; missing: Partial<Record<Field, string>>;
  /** How the record looked when the plan was made. A change since then stops the step. */
  seen: { revision: number | null; owner: string | null; due: string | null };
  /** The names as they were said, looked up again when the client changes. */
  named?: { person: string | null; busy: string | null; people: string[]; project: string | null };
};
export type View = { client: string; zone: string; title: string; link: string | null; changes: { label: string; before: string | null; after: string }[]; tags: string[]; why: string | null; edits: Edit[]; blocked: string | null };

export const MAX_STEPS = 40;
export const STAGE: Record<string, string> = { planned: "Planned", in_progress: "In progress", awaiting_client: "Waiting for the client", in_review: "In review", complete: "Done", cancelled: "Cancelled" };
const hours = (m: number) => `${Math.round((m / 60) * 10) / 10} h`;
const list = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
export const show = (at: Date | string, zone: string) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(at));
const official = (r: Row) => r.agreed ?? r.original;
const ME = /^(me|myself|i|my|mine|self)$/i;
/** A plan can't go on. The words go straight to the person. */
export class Unclear extends Error { constructor(message: string, public near: string[] = []) { super(message); } }

const blank = (kind: Kind, o: Partial<Args> = {}): Args => ({ kind, accountId: null, projectId: null, record: null, records: [], person: null, people: [], at: null, status: null, title: "", text: "", minutes: 30, which: "client", where: "private", parent: null, why: null, near: null, missing: {}, seen: { revision: null, owner: null, due: null }, ...o });
const about = (r: Row): Partial<Args> => ({ accountId: r.accountId, projectId: r.projectId, record: r.key, seen: { revision: r.revision, owner: r.ownerId, due: (official(r) ?? r.internal)?.toISOString() ?? null } });
export const rowOption = (w: World, r: Row): Option => ({ value: r.key, label: r.title, detail: [w.actor.accounts.length > 1 && r.client, r.project, r.kind === "creative" ? "Creative" : "Task", r.owner].filter(Boolean).join(" · ") });
export const personOption = (p: Person): Option => ({ value: p.id, label: p.name, detail: [p.title, p.away ? "Away today" : p.load !== null && `${hours(p.load)}${p.capacity ? ` of ${hours(p.capacity)}` : ""} this week${p.unestimated ? `, ${p.unestimated} without an estimate` : ""}`].filter(Boolean).join(" · ") || undefined });

function clientFor(w: World, words: string | null) {
  if (!words) return null;
  const { one, near } = pick(words, w.actor.accounts, (c) => c.accountName);
  if (one) return one;
  throw new Unclear(near.length ? `Which client is “${words}”: ${list(near.map((c) => c.accountName))}?` : `None of your clients is called “${words}”.`, near.map((c) => c.accountName));
}
function whoIs(w: World, words: string, people: Person[]) {
  if (ME.test(words.trim())) return { one: people.find((p) => p.id === w.actor.user.id) ?? null, near: [] };
  return pick(words, people, (p) => p.name);
}

/** The work someone means. Throws when nothing fits, and returns several with `ask` when one was meant and more fit. */
export function select(w: World, f: Find | null, prefer?: Row["kind"]): { rows: Row[]; ask: boolean } {
  const client = clientFor(w, f?.client ?? null) ?? w.actor.here;
  let rows = w.rows.filter((r) => (f?.state === "done" ? !r.open : r.open) && (!client || r.accountId === client.accountId));
  const day = (d: Date, z: string) => new Intl.DateTimeFormat("en-CA", { timeZone: z }).format(d);
  if (f?.state === "overdue") rows = rows.filter((r) => r.due && r.due < w.now);
  if (f?.state === "due_today") rows = rows.filter((r) => r.due && day(r.due, ctxOf(w.actor, r.accountId).timezone) === day(w.now, ctxOf(w.actor, r.accountId).timezone));
  if (f?.state === "due_this_week") { const left = 7 - ((w.now.getUTCDay() + 6) % 7), end = new Date(w.now.getTime() + left * 86400_000); rows = rows.filter((r) => r.due && r.due < end && r.due >= new Date(w.now.getTime() - 86400_000)); }
  if (f?.state === "unassigned") rows = rows.filter((r) => !r.ownerId && r.side === "agency");
  if (f?.owner) {
    const all = [...new Map(w.actor.accounts.flatMap((c) => w.people(c.accountId)).map((p) => [p.id, p])).values()], { one, near } = whoIs(w, f.owner, all);
    if (!one) throw new Unclear(near.length ? `Who is “${f.owner}”: ${list(near.map((p) => p.name))}?` : `Nobody on ${client ? client.accountName : "your clients"} is called “${f.owner}”.`, near.map((p) => p.name));
    rows = rows.filter((r) => r.ownerId === one.id);
  }
  if (f?.project) { const names = [...new Set(rows.map((r) => r.project))], hit = rank(f.project, names, (x) => x)[0]; rows = hit && hit.score >= 0.58 ? rows.filter((r) => r.project === hit.item) : rows.filter((r) => score(f.project!, r.title) >= 0.58); }
  if (f?.type) rows = rows.filter((r) => Math.max(score(f.type!, r.type), score(f.type!, r.title), score(f.type!, r.project)) >= 0.58);
  const named = f?.words ? rank(f.words, rows, (r) => `${r.title}`) : null;
  if (prefer && rows.some((r) => r.kind === prefer && (!named || named.some((n) => n.item === r && n.score >= 0.58)))) rows = rows.filter((r) => r.kind === prefer);
  const what = [f?.state && f.state !== "open" && f.state.replaceAll("_", " "), f?.type, "work", f?.words && `called “${f.words}”`, f?.owner && `with ${f.owner}`, client && `for ${client.accountName}`].filter(Boolean).join(" ");
  if (!f?.words) {
    if (!rows.length) throw new Unclear(`I found no ${what}.`);
    if (!f || (!f.every && rows.length > 1 && !f.state && !f.owner && !f.type && !f.project)) return { rows, ask: true };
    return { rows, ask: !f.every && rows.length > 1 };
  }
  if (f.every) {
    const r = rank(f.words, rows, (x) => x.title).filter((x) => x.score >= 0.58), top = r[0]?.score ?? 0;
    if (r.length) return { rows: r.filter((x) => x.score >= top - 0.15).map((x) => x.item), ask: false };
  }
  const { one, near } = pick(f.words, rows, (r) => r.title);
  if (one) return { rows: [one], ask: false };
  if (near.length) return { rows: near, ask: true };
  const close = rank(f.words, w.rows, (r) => r.title).slice(0, 3).map((x) => x.item.title);
  throw new Unclear(`I found no ${what}.${close.length ? ` The closest are ${list([...new Set(close)])}.` : ""}`, close);
}

function leastBusy(w: World, accountId: string, teamName: string, not: string | null) {
  const free = w.people(accountId).filter((p) => p.side === "agency" && !p.away && p.load !== null && p.id !== not), named = teamName.trim() ? free.filter((p) => p.title && score(teamName, p.title) >= 0.5) : free;
  const best = [...named].sort((a, b) => a.load! - b.load! || (b.capacity ?? 0) - (a.capacity ?? 0))[0];
  return best ? { person: best.id, why: `${best.name} has the least booked this week${teamName.trim() ? ` in ${teamName.trim()}` : ""}: ${personOption(best).detail?.split(" · ").at(-1)?.replace(" this week", "")}.` } : { person: null, why: `Nobody on this client has “${teamName}” in their job title. Choose who.` };
}

/** Date words to an instant. Words the person never used are ignored, so the date is asked for. */
function dateFor(w: World, said: string | null, spoken: string, accountId: string | null, from: Date | null) {
  if (!said || !wasSaid(said, spoken)) return null;
  const cal = accountId ? w.calendar(accountId) : null, zone = accountId ? ctxOf(w.actor, accountId).timezone : (w.actor.accounts[0]?.timezone ?? "Asia/Kolkata"), close = cal ? Number(cal.close.slice(0, 2)) * 60 + Number(cal.close.slice(3, 5)) : 18 * 60;
  const r = readWhen(said, { now: w.now, zone, from, close, workDays: cal?.workDays, holidays: cal ? [...cal.holidays] : undefined });
  return r && r.at > w.now ? r : null;
}

/** Finds the project and people of a new task or call on its client, from the names that were said. */
function settle(w: World, a: Args): Args {
  const id = a.accountId, n = a.named, agency = !!w.actor.agency, missing = { ...a.missing, person: undefined, people: undefined, project: undefined } as Args["missing"], out: Args = { ...a, missing, projectId: null, person: null, people: [] };
  if (!id || !n) return out;
  if (a.kind === "meeting") {
    const lost: string[] = [];
    for (const name of n.people) { const hit = whoIs(w, name, w.people(id)).one; if (hit) out.people.push(hit.id); else lost.push(name); }
    out.people = [...new Set(out.people)].filter((p) => p !== w.actor.user.id);
    if (lost.length) missing.people = `I couldn't find ${list(lost.map((x) => `“${x}”`))} on this client.`;
    return out;
  }
  const projects = w.projects(id), hit = n.project ? pick(n.project, projects, (p) => p.name).one : null, like = rank(a.title, w.rows.filter((r) => r.accountId === id && r.open), (r) => r.title)[0];
  out.projectId = hit?.id ?? (projects.length === 1 ? projects[0].id : like && like.score >= 0.6 ? like.item.projectId : null);
  if (!out.projectId) missing.project = "Which project is this for?";
  if (n.busy !== null && agency) Object.assign(out, leastBusy(w, id, n.busy, null));
  else if (n.person) { const p = whoIs(w, n.person, w.people(id)); out.person = p.one?.id ?? null; if (!p.one) missing.person = p.near.length ? `You said “${n.person}”. Who is that?` : `Nobody on ${ctxOf(w.actor, id).accountName} is called “${n.person}”.`; }
  return out;
}
/** The one client the rest of a request is about, so "they" and "the client" have a meaning. */
function sameClient(w: World, intents: Intent[]) {
  const ids = new Set<string>();
  for (const i of intents) {
    if (["new_task", "meeting", "reminder"].includes(i.action)) { const c = i.find?.client ? pick(i.find.client, w.actor.accounts, (x) => x.accountName).one : null; if (c) ids.add(c.accountId); continue; }
    try { for (const r of select(w, i.find).rows) ids.add(r.accountId); } catch (e) { if (!(e instanceof Unclear)) throw e; }
  }
  return ids.size === 1 ? w.actor.accounts.find((c) => c.accountId === [...ids][0])! : null;
}

/** Turns the request into steps. Several records make several steps; notes with the same words become one per project. */
export function expand(w: World, intents: Intent[], spoken: string): Args[] {
  const out: Args[] = [], agency = !!w.actor.agency, rest = w.actor.here || intents.length < 2 ? null : sameClient(w, intents);
  for (const i of intents) {
    const said = i.when, missing: Args["missing"] = {};
    if (i.action === "new_task" || i.action === "meeting" || i.action === "reminder") {
      const only = w.actor.accounts.length === 1 ? w.actor.accounts[0] : null, mentioned = i.find?.client ? pick(i.find.client, w.actor.accounts, (c) => c.accountName) : null;
      // Not named: the client this work is found under, when the words name existing work.
      const near = !mentioned && !only && !w.actor.here && i.title ? rank(i.title, w.rows.filter((r) => r.open), (r) => r.title).filter((x) => x.score >= 0.75)[0]?.item : null;
      const ctx = mentioned ? mentioned.one : (w.actor.here ?? only ?? rest ?? (near ? ctxOf(w.actor, near.accountId) : i.action === "reminder" ? (w.actor.accounts[0] ?? null) : null)), id = ctx?.accountId ?? null;
      const when = dateFor(w, said, spoken, id, null), a = blank(i.action === "new_task" ? "task" : i.action, { accountId: id, at: when?.at.toISOString() ?? null, title: (i.title ?? "").trim().slice(0, 200), text: (i.text ?? "").trim().slice(0, 2000), missing });
      if (mentioned && !mentioned.one) missing.client = `I don't know a client called “${i.find!.client}”.`;
      if (said && !when) missing.at = `I couldn't turn “${said}” into a date.`;
      if (i.action === "meeting") {
        a.minutes = Math.min(480, Math.max(15, i.minutes ?? 30));
        if (when && !when.timed) { a.at = null; missing.at = "Choose a time."; }
        a.title ||= ctx ? (agency ? `Call with ${ctx.accountName}` : "Call with our agency") : "Call";
      }
      if (i.action === "reminder") a.title ||= (i.text ?? "").trim().slice(0, 200);
      if (i.action === "new_task") {
        if (rest && ctx === rest && !mentioned) a.why = `For ${rest.accountName}, like the rest of your request.`;
      }
      a.named = { person: i.person, busy: i.least_busy_in, people: i.people ?? [], project: i.find?.project ?? null };
      out.push(i.action === "reminder" ? a : settle(w, a));
      continue;
    }
    if (i.action === "note" && !i.find?.words && !i.find?.owner && !i.find?.state && !i.find?.type) {
      // A message to a client, not about one piece of work.
      const ctx = clientFor(w, i.find?.client ?? null) ?? w.actor.here ?? (w.actor.accounts.length === 1 ? w.actor.accounts[0] : null), projects = ctx ? w.projects(ctx.accountId) : [], hit = i.find?.project ? pick(i.find.project, projects, (p) => p.name).one : null;
      out.push(blank("note", { accountId: ctx?.accountId ?? null, projectId: hit?.id ?? (projects.length === 1 ? projects[0].id : null), text: (i.text ?? "").trim().slice(0, 2000), where: "chat" }));
      continue;
    }
    const approved = i.action === "status" && i.status === "approved", found = select(w, i.find, approved || i.action === "nudge" ? "creative" : i.action === "date" ? "task" : undefined);
    if (found.ask && i.action !== "note") {
      const r = found.rows[0], kind: Kind = approved || i.action === "nudge" ? "nudge" : (i.action as Kind), one = found.rows.every((x) => x.accountId === r.accountId) ? r.accountId : null;
      const p = i.person && one ? whoIs(w, i.person, w.people(one)).one : null;
      out.push(blank(kind, { accountId: one, near: found.rows.slice(0, 12).map((x) => rowOption(w, x)), status: i.status, person: p?.id ?? null, at: dateFor(w, said, spoken, one, null)?.at.toISOString() ?? null, text: (i.text ?? "").trim().slice(0, 2000), missing: { record: i.find?.words ? `Several fit “${i.find.words}”.` : "Which one?" } }));
      continue;
    }
    if (i.action === "note") {
      if (!i.text?.trim()) missing.text = "What should the note say?";
      const groups = new Map<string, Row[]>();
      for (const r of found.ask ? found.rows.slice(0, 1) : found.rows) groups.set(r.projectId, [...(groups.get(r.projectId) ?? []), r]);
      for (const rows of groups.values()) out.push(blank("note", { accountId: rows[0].accountId, projectId: rows[0].projectId, records: rows.map((r) => r.key), near: found.ask ? found.rows.slice(0, 12).map((x) => rowOption(w, x)) : null, text: (i.text ?? "").trim().slice(0, 2000), where: agency ? "private" : "chat", missing: { ...missing } }));
      continue;
    }
    const chosen = new Map<string, { person: string | null; why: string | null }>(), away = i.find?.owner && i.least_busy_in !== null ? (found.rows[0]?.ownerId ?? null) : null;
    for (const r of found.rows) {
      const base = about(r);
      if (i.action === "assign") {
        if (!chosen.has(r.accountId)) {
          if (i.least_busy_in !== null) chosen.set(r.accountId, leastBusy(w, r.accountId, i.least_busy_in, away));
          else { const p = i.person ? whoIs(w, i.person, w.people(r.accountId).filter((x) => x.side === "agency")) : { one: null, near: [] }; chosen.set(r.accountId, { person: p.one?.id ?? null, why: null }); if (!p.one) missing.person = i.person ? `${p.near.length ? `You said “${i.person}”. Who is that?` : `Nobody working on ${r.client} is called “${i.person}”.`}` : "Who should have it?"; }
        }
        out.push(blank("assign", { ...base, ...chosen.get(r.accountId)!, missing: { ...missing } }));
      } else if (i.action === "date") {
        const when = dateFor(w, said, spoken, r.accountId, official(r) ?? r.internal), n = out.length;
        out.push(blank("date", { ...base, at: when?.at.toISOString() ?? null, text: (i.text ?? "").trim().slice(0, 1000), which: official(r) && r.kind === "task" ? "client" : "internal", missing: when || !said ? {} : { at: `I couldn't turn “${said}” into a date ahead of now.` } }));
        if (when) out.push(...followers(w, r, when.at, n, new Set(out.map((a) => a.record))));
      } else if (i.action === "nudge") out.push(blank("nudge", base));
      else if (approved && r.kind === "creative" && r.version === "in_review" && agency) out.push(blank("nudge", { ...base, why: `Only the client can approve. This reminds ${r.reviewer ?? "their approver"} to do it in the portal.` }));
      else out.push(blank("status", { ...base, status: approved ? (r.kind === "task" ? "complete" : "approved") : (i.status ?? "in_progress"), why: approved && r.kind === "task" ? "This is a task without a creative, so it is marked done." : null }));
    }
  }
  if (!out.length) throw new Unclear("I couldn't tell what to change. Say the work and what should happen to it.");
  if (out.length > MAX_STEPS) throw new Unclear(`That would change ${out.length} things. I do up to ${MAX_STEPS} at once, so narrow it to one client, person or project.`);
  return out;
}

/** Later work that can no longer start on time when this moves. Work that still fits stays where it is. */
export function followers(w: World, base: Row, due: Date, parent: number, taken = new Set<string | null>()): Args[] {
  const cal = w.calendar(base.accountId), old = official(base) ?? base.internal;
  if (!cal || base.kind !== "task" || !old || due <= old) return [];
  const moved = new Map<string, { due: Date; by: number; title: string }>([[base.id, { due, by: workingMinutesBetween(old, due, cal), title: base.title }]]), out: Args[] = [], rest = w.rows.filter((r) => r.kind === "task" && r.projectId === base.projectId && r.open && r.id !== base.id);
  for (let again = true; again;) {
    again = false;
    for (const r of rest) {
      const deps = r.dependsOn.flatMap((d) => (moved.has(d) ? [moved.get(d)!] : [])), was = official(r) ?? r.internal;
      if (moved.has(r.id) || !deps.length || !was) continue;
      const by = Math.max(0, ...deps.map((d) => Math.min(d.by, r.start ? workingMinutesBetween(r.start, d.due, cal) : workingMinutesBetween(was, addWorkingMinutes(d.due, r.duration ?? 0, cal), cal))));
      if (!by) continue;
      const at = addWorkingMinutes(was, by, cal);
      moved.set(r.id, { due: at, by, title: r.title }); again = true;
      if (!taken.has(r.key)) out.push(blank("date", { ...about(r), at: at.toISOString(), which: official(r) ? "client" : "internal", parent, why: `Starts after ${deps[0].title}.` }));
    }
  }
  return out;
}

/** What the person sees and may still change, worked out fresh from the records. */
export function view(w: World, a: Args): View {
  const agency = !!w.actor.agency, ctx = a.accountId ? w.actor.accounts.find((c) => c.accountId === a.accountId) : undefined, zone = ctx?.timezone ?? w.actor.accounts[0]?.timezone ?? "Asia/Kolkata", r = w.row(a.record), changes: View["changes"] = [], tags: string[] = [], edits: Edit[] = [];
  const clients = w.actor.accounts.map((c) => ({ value: c.accountId, label: c.accountName })), pickClient = !ctx || (!w.actor.here && clients.length > 1);
  let title = r?.title ?? a.title, blocked: string | null = null, why = a.why;
  const people = ctx ? w.people(ctx.accountId) : [], name = (id: string | null) => people.find((p) => p.id === id)?.name ?? null;
  const edit = (field: Field, label: string, value: string | null, input: Edit["input"], o: { options?: Option[]; needed?: boolean } = {}) => edits.push({ field, label, value: value ?? "", input, options: o.options, needed: !!o.needed && !value, note: !value ? a.missing[field] : undefined });
  const link = r ? (agency ? (r.kind === "creative" ? `/agency/production?client=${r.accountId}&creative=${r.id}` : `/agency/schedule?client=${r.accountId}&task=${r.id}`) : r.kind === "creative" ? `/w/${r.accountId}/approvals/${r.id}` : `/w/${r.accountId}/projects/${r.projectId}?task=${r.id}`) : null;
  if (["status", "assign", "date", "nudge"].includes(a.kind) && !r) { edit("record", "Which one?", null, "choice", { options: a.near ?? [], needed: true }); title = a.kind === "nudge" ? "Remind the client" : a.kind === "assign" ? "Hand over work" : a.kind === "date" ? "Move a date" : "Change a status"; }
  if (r && !r.open && a.kind !== "status") blocked = `${r.title} is already finished.`;

  if (a.kind === "status") {
    if (r) {
      changes.push({ label: "Status", before: r.kind === "creative" ? ({ approved: "Approved", in_review: "With the client", changes_requested: "Changes asked for" }[r.stage] ?? "Being made") : (STAGE[r.stage] ?? r.stage), after: STAGE[a.status ?? ""] ?? (a.status === "approved" ? "Approved" : "Choose") });
      if (r.kind === "creative") blocked = r.version === "approved" ? "Already approved. Choose when it goes live in Production." : r.version === "in_review" ? (agency ? "The client decides this one." : "Open it to approve. A decision is always made on the artwork itself.") : a.status === "approved" ? "The client doesn't have this yet. Release it from Production first." : "A creative moves when a version is checked or reviewed. Open it to do that.";
      else if (!agency && (r.side !== "client" || (r.ownerId && r.ownerId !== w.actor.user.id))) blocked = "Only the person who has this task can finish it.";
      else if (!agency && a.status !== "complete" && a.status !== "in_progress") blocked = "You can finish or reopen your own tasks.";
      else if (r.linked && r.side === "client" && a.status === "complete") blocked = "This finishes by itself when the client submits the brief or decides the review.";
      else if (r.stage === a.status) blocked = `Already ${(STAGE[r.stage] ?? r.stage).toLowerCase()}.`;
      if (r.kind === "task" && agency) edit("status", "Status", a.status, "choice", { options: Object.entries(STAGE).map(([value, label]) => ({ value, label })), needed: true });
      if (r.shared && !blocked && agency) tags.push("The client sees this");
    }
  } else if (a.kind === "assign") {
    if (r) {
      changes.push({ label: "With", before: r.owner ?? "Nobody", after: name(a.person) ?? "Choose someone" });
      if (r.side !== "agency") blocked = "This is the client's own task.";
      else if (!agency) blocked = "Your agency decides who does its work. Leave them a note instead.";
      else if (!ctx?.isPM && !(r.kind === "creative" && !r.ownerId && a.person === w.actor.user.id)) blocked = `A project manager on ${r.client} hands out work.`;
      else if (a.person && a.person === r.ownerId) blocked = `${r.owner} already has this.`;
      edit("person", "With", a.person, "choice", { options: people.filter((p) => p.side === "agency").sort((x, y) => (x.load ?? 0) - (y.load ?? 0)).map(personOption), needed: true });
    }
  } else if (a.kind === "date") {
    if (r) {
      const asks = r.kind === "task" && r.shared && !!official(r) && a.which === "client", was = asks || (a.which === "client" && official(r)) ? official(r) : (r.internal ?? official(r));
      changes.push({ label: asks ? "Client date" : r.shared ? "Internal date" : "Due", before: was ? show(was, zone) : "No date", after: a.at ? show(a.at, zone) : "Choose a date" });
      if (!agency) blocked = "Dates are your agency's to move. Leave them a note instead.";
      else if (!asks && !ctx?.isPM) blocked = `A project manager on ${r.client} moves dates.`;
      else if (a.at && was && new Date(a.at).getTime() === was.getTime()) blocked = "It already has this date.";
      edit("at", "New date", a.at, "date", { needed: true });
      if (r.kind === "task" && r.shared && official(r)) edit("which", "Which date", a.which, "choice", { options: [{ value: "client", label: "The date the client has", detail: "They are asked to agree first" }, { value: "internal", label: "Only our internal date" }] });
      if (asks) { tags.push("Asks the client first"); edit("text", "Reason the client reads", a.text || "Our plan for this work changed.", "text"); }
    }
  } else if (a.kind === "nudge") {
    if (r) {
      changes.push({ label: "Reminder to", before: null, after: r.reviewer ?? "The client's approver" });
      if (!agency) blocked = "This is waiting for your side. Open it to decide."; else if (r.kind !== "creative" || r.version !== "in_review") blocked = "The client has no open review for this."; else tags.push("Goes to the client");
    }
  } else if (a.kind === "task") {
    title = a.title || "New task";
    const owner = people.find((p) => p.id === a.person), project = ctx ? w.projects(ctx.accountId) : [];
    if (pickClient) edit("client", "Client", a.accountId, "choice", { options: clients, needed: true });
    if (ctx) edit("project", "Project", a.projectId, "choice", { options: project.map((p) => ({ value: p.id, label: p.name })), needed: true });
    changes.push({ label: "With", before: null, after: owner?.name ?? (agency ? (a.missing.person ? "Choose someone" : "Nobody yet") : "Your agency") }, { label: agency || owner ? "Due" : "Wanted by", before: null, after: a.at ? show(a.at, zone) : "No date" });
    if (ctx) edit("person", "With", a.person, "choice", { options: people.filter((p) => ctx.isPM || (agency ? p.side === "agency" : p.side === "client")).map(personOption), needed: !!a.missing.person || (agency && !ctx.isPM) });
    edit("at", "Due", a.at, "date", { needed: !!a.missing.at }); edit("title", "Name", a.title, "text", { needed: true });
    if (ctx && a.projectId) tags.push(!agency || owner?.side === "client" ? "The client sees this" : "Only the agency sees this");
    if (!agency && !owner) why ??= "Your agency chooses who does it and confirms the date.";
  } else if (a.kind === "note") {
    const rows = a.records.flatMap((k) => w.row(k) ?? []), project = ctx ? w.projects(ctx.accountId).find((p) => p.id === a.projectId) : null, chat = a.where === "chat";
    title = rows.length > 1 ? `${rows.length} pieces of work in ${rows[0].project}` : (rows[0]?.title ?? project?.name ?? "A note");
    changes.push({ label: chat ? "Project chat" : "Note to", before: null, after: a.text || "Write the note" });
    if (!chat) why ??= `Tells ${list([...new Set(rows.flatMap((x) => x.owner ?? []))].slice(0, 3)) || "the project managers"}${rows.some((x) => x.owner) ? " and the project managers" : ""}.`;
    if (!ctx) edit("client", "Client", null, "choice", { options: clients, needed: true });
    else if (!a.projectId) edit("project", "Project", null, "choice", { options: w.projects(ctx.accountId).map((p) => ({ value: p.id, label: p.name })), needed: true });
    if (a.near) edit("record", "About", a.records[0] ?? null, "choice", { options: a.near, needed: true });
    edit("text", "Note", a.text, "text", { needed: true });
    if (agency && rows.length) edit("where", "Who reads it", a.where, "choice", { options: [{ value: "private", label: "Only the agency", detail: "The owner and project managers are told" }, { value: "chat", label: "Project chat", detail: "The client can read it" }] });
    if (chat && agency) tags.push("The client can read this");
  } else if (a.kind === "reminder") {
    title = a.title || "Reminder";
    changes.push({ label: "Remind me", before: null, after: a.at ? show(a.at, zone) : "Choose a time" });
    edit("title", "About", a.title, "text", { needed: true }); edit("at", "When", a.at, "date", { needed: true });
  } else if (a.kind === "meeting") {
    title = a.title;
    changes.push({ label: "When", before: null, after: `${a.at ? show(a.at, zone) : "Choose a time"}, ${a.minutes} min` }, { label: "Invites", before: null, after: list(a.people.flatMap((p) => name(p) ?? [])) || "Nobody yet" });
    if (pickClient) edit("client", "Client", a.accountId, "choice", { options: clients, needed: true });
    edit("at", "When", a.at, "date", { needed: true }); edit("title", "Title", a.title, "text", { needed: true });
    if (ctx) edit("people", "Add someone", null, "choice", { options: people.filter((p) => p.id !== w.actor.user.id && !a.people.includes(p.id)).map((p) => ({ value: p.id, label: p.name, detail: p.side === "client" ? "Client" : (p.title ?? "Agency") })) });
    if (a.missing.people) why = a.missing.people;
    if (people.some((p) => a.people.includes(p.id) && p.side === "client") && agency) tags.push("Invites the client");
  }
  if (r && (r.revision !== a.seen.revision || r.ownerId !== a.seen.owner)) blocked ??= "Someone changed this while you were deciding. Ask again to see it as it is now.";
  return { client: ctx?.accountName ?? "", zone, title, link, changes, tags, why, edits: blocked ? [] : edits, blocked };
}

/** One change by the person on the card. Only offered choices are taken. */
export function change(w: World, a: Args, field: Field, value: string): Args {
  const e = view(w, a).edits.find((x) => x.field === field);
  if (!e || (e.input === "choice" && !e.options?.some((o) => o.value === value)) || (e.input === "date" && Number.isNaN(Date.parse(value)))) throw new Unclear("That choice isn't available any more. Ask again.");
  const n: Args = { ...a, missing: { ...a.missing, [field]: undefined } };
  if (field === "record") { const r = w.row(value)!; if (a.kind === "note") Object.assign(n, { records: [value], projectId: r.projectId, accountId: r.accountId }); else Object.assign(n, about(r), { near: null, which: official(r) && r.kind === "task" ? "client" : "internal", ...(a.kind === "nudge" && !a.why ? { why: "Only the client can approve. This reminds their approver." } : {}) }); }
  else if (field === "client") {
    const p = w.projects(value);
    if (a.named) return { ...settle(w, { ...n, accountId: value, why: null }), title: a.kind === "meeting" && (!a.title || a.title === "Call" || a.title.startsWith("Call with ")) ? `Call with ${ctxOf(w.actor, value).accountName}` : a.title };
    Object.assign(n, { accountId: value, projectId: p.length === 1 ? p[0].id : null, person: null, people: [] });
  }
  else if (field === "project") n.projectId = value;
  else if (field === "person") Object.assign(n, { person: value, why: null });
  else if (field === "people") n.people = [...a.people, value];
  else if (field === "at") { if (new Date(value) <= w.now) throw new Unclear("Choose a time that is still ahead."); n.at = new Date(value).toISOString(); }
  else if (field === "which") n.which = value === "internal" ? "internal" : "client";
  else if (field === "where") n.where = value === "chat" ? "chat" : "private";
  else if (field === "status") n.status = value;
  else if (field === "title") n.title = value.trim().slice(0, 200);
  else n.text = value.trim().slice(0, 2000);
  return n;
}
