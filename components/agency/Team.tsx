"use client";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarOff, ChevronLeft, ChevronRight } from "lucide-react";
import { api, errMsg } from "@/lib/client/api";
import { agencyData } from "@/lib/client/agency-data";
import { SortableLists, type Order } from "@/components/lists/SortableLists";
import { ErrorState, Loading } from "@/components/ui";
import { useAgency } from "./AgencyShell";
import { AgencyHead, Drawer, Due, Field, NoClients, PersonSelect, Problem, Seg, Sure, toHours, toMinutes, useClient, useParams, useSave } from "./ui";
import { DayPlan } from "./DayPlan";
import { day, giveWork, hours, shift, WeekBlocks, workLink, type Person, type TeamData, type Work } from "./WeekBlocks";

type Data = TeamData;

export function Team() {
  const { clients } = useAgency();
  const { client } = useClient();
  const [sp, set] = useParams();
  const week = sp.get("week");
  const asked = sp.get("view"), view = asked === "assign" || asked === "day" ? asked : "load";
  const from = agencyData.team(week);
  const q = useQuery({ queryKey: from.queryKey, queryFn: () => api<Data>(from.url), refetchInterval: 60_000 });
  const d = q.data;
  const [away, setAway] = useState<string | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const people = (d?.people ?? []).filter((p) => !client || p.clients.includes(client.accountId));
  const to = (n: number) => { const w = shift(d!.week, n); set({ week: d!.today >= w && d!.today < shift(w, 7) ? null : w }); };
  return (
    <>
      <AgencyHead title="Team" eyebrow="Agency">{d && <button className="btn" onClick={() => setAway(d.me)}><CalendarOff size={16} aria-hidden /> Add time off</button>}</AgencyHead>
      {!clients.length ? <NoClients /> : (
        <div className="ag-stack">
          {q.isLoading && <Loading lines={6} />}
          {q.isError && !d && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {d && (
            <>
              <div className="ag-bar">
                <Seg label="View" value={view} onChange={(v) => set({ view: v === "load" ? null : v, date: null })} options={[{ id: "load", label: "This week’s load" }, { id: "day", label: "Day" }, { id: "assign", label: "Assign work", count: d.work.filter((w) => !w.ownerId && (!client || w.accountId === client.accountId)).length }]} />
                {view !== "day" && <div className="ag-week"><button className="btn sm" aria-label="Previous week" onClick={() => to(-7)}><ChevronLeft size={16} aria-hidden /></button><strong aria-live="polite">{day(d.week)} to {day(shift(d.week, 6))}</strong><button className="btn sm" aria-label="Next week" onClick={() => to(7)}><ChevronRight size={16} aria-hidden /></button>{week && <button className="btn sm ghost" onClick={() => set({ week: null })}>This week</button>}</div>}
              </div>
              {!d.hasCalendar && <div className="alert warn small">Working hours aren’t set for your clients, so load can’t be compared with time available. {d.canManage && <Link href="/agency/admin">Set the calendar</Link>}</div>}
              {view === "day" ? <DayPlan clientId={client?.accountId} /> : view === "load" && !people.length ? <div className="empty">No team members for this client.</div> : view === "load" ? <WeekBlocks d={d} people={people} clientId={client?.accountId} open={setPerson} away={setAway} /> : <Assign d={d} people={people} clientId={client?.accountId} />}
            </>
          )}
        </div>
      )}
      {d && away && <TimeOff d={d} userId={away} onClose={() => setAway(null)} />}
      {d && person && <PersonPanel p={d.people.find((x) => x.id === person)!} d={d} onClose={() => setPerson(null)} onAway={() => { setAway(person); setPerson(null); }} />}
    </>
  );
}

function Assign({ d, people, clientId }: { d: Data; people: Person[]; clientId?: string }) {
  const { say, clients } = useAgency();
  const qc = useQueryClient();
  const [scope, setScope] = useState<"week" | "all">("week");
  const [moved, setMoved] = useState<Order | null>(null);
  const saving = useRef(false);
  const work = d.work.filter((w) => (!clientId || w.accountId === clientId) && (scope === "all" || w.thisWeek || !w.ownerId || !w.due));
  const byKey = useMemo(() => Object.fromEntries(d.work.map((w) => [w.key, w])), [d.work]);
  const lists = [{ id: "none", title: "Nobody yet", hint: "Drag to a person" }, ...people.map((p) => ({ id: p.id, title: p.name, hint: `${hours(p.load)}${p.capacity !== null ? ` of ${hours(p.capacity)}` : ""}` }))];
  const order: Order = Object.fromEntries(lists.map((l) => [l.id, work.filter((w) => (w.ownerId ?? "none") === l.id).map((w) => w.key)]));
  async function change(next: Order, key: string) {
    const w = byKey[key], to = Object.keys(next).find((l) => next[l].includes(key))!;
    if (saving.current || (w.ownerId ?? "none") === to) return;
    saving.current = true;
    setMoved(next);
    const ownerUserId = to === "none" ? null : to;
    try {
      await giveWork(w, ownerUserId);
      say(ownerUserId ? `${w.title} is with ${people.find((p) => p.id === to)?.name}.` : `${w.title} is unassigned.`);
    } catch (e) { say(errMsg(e), "error"); }
    await qc.invalidateQueries({ queryKey: ["agency"] });
    setMoved(null);
    saving.current = false;
  }
  return (
    <>
      <div className="ag-bar"><Seg label="Which work" value={scope} onChange={setScope} options={[{ id: "week", label: "This week" }, { id: "all", label: "All open work" }]} />{!clients.some((c) => c.isPM) && <span className="ag-meta">A project manager changes who does what.</span>}</div>
      <div className="ag-board ag-people-board"><SortableLists lists={lists} order={moved ?? order} items={byKey} name={(w: Work) => w?.title ?? ""} empty="Nothing here" onChange={(n, k) => void change(n, k)} render={(w: Work) => (w ? <div className="ag-face-card"><strong><Link href={workLink(w)}>{w.title}</Link></strong><span className="ag-meta"><b>{w.client}</b><span>{w.project}</span></span><span className="ag-card-foot"><span>{w.minutes == null ? "No estimate" : hours(w.minutes)}</span><Due at={w.due} now={d.asOf} tz={d.timezone} /></span></div> : null)} /></div>
    </>
  );
}

function TimeOff({ d, userId, onClose }: { d: Data; userId: string; onClose: () => void }) {
  const { save, busy, error, fields } = useSave();
  const [f, setF] = useState({ user: userId, from: d.today, to: d.today, kind: "leave", note: "", cover: "" });
  return (
    <Drawer title="Add time off" onClose={onClose}>
      <form className="ag-form" onSubmit={async (e) => { e.preventDefault(); if (await save("/api/portal/agency/absences", "POST", { userId: f.user, from: f.from, to: f.to, kind: f.kind, note: f.note, coverUserId: f.cover || null }, "Time off added.")) onClose(); }}>
        <Field label="Who"><select className="input" disabled={!d.canManage} value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })}>{d.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <div className="ag-cols"><Field label="First day" error={fields.from}><input className="input" type="date" required value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, to: f.to < e.target.value ? e.target.value : f.to })} /></Field><Field label="Last day" error={fields.to}><input className="input" type="date" required min={f.from} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field></div>
        <Field label="Reason"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="leave">Leave</option><option value="sick">Sick</option><option value="other">Other</option></select></Field>
        <Field label="Who covers (optional)" hint="Work moves to them when a project manager hands it over." error={fields.coverUserId}><PersonSelect people={d.people.filter((p) => p.id !== f.user)} value={f.cover} none="Nobody yet" onChange={(cover) => setF({ ...f, cover })} /></Field>
        <Field label="Note (optional)"><input className="input" maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <Problem text={error} />
        <div className="ag-actions"><button className="btn primary" disabled={busy}>Add time off</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Drawer>
  );
}

function PersonPanel({ p, d, onClose, onAway }: { p: Person; d: Data; onClose: () => void; onAway: () => void }) {
  const { say } = useAgency();
  const { save, busy, error, fields } = useSave();
  const from = { hours: toHours(p.weekly), title: p.title ?? "" };
  const [f, setF] = useState(from);
  const own = d.work.filter((w) => w.ownerId === p.id);
  return (
    <Drawer title={p.name} eyebrow={p.title ?? "Agency team"} onClose={onClose}>
      <div className="ag-stack">
        <Problem text={error} />
        <section className="ag-block"><h3>Open work<span className="ag-n">{own.length}</span></h3>
          {own.length ? <ul className="ag-log">{own.map((w) => <li key={w.key}><Link href={workLink(w)}>{w.title}</Link><Due at={w.due} now={d.asOf} tz={d.timezone} /><p>{w.client} · {w.minutes == null ? "no estimate" : hours(w.minutes)}</p></li>)}</ul> : <p className="ag-meta">Nothing assigned on your clients.</p>}
          {p.elsewhereCount > 0 && <p className="ag-meta">Plus {p.elsewhereCount} on clients you don’t work on.</p>}
        </section>
        <section className="ag-block"><h3>Time off{(d.canManage || p.id === d.me) && <button className="btn sm" onClick={onAway}>Add</button>}</h3>
          {p.absences.length ? <ul className="ag-log">{p.absences.map((a) => (
            <li key={a.id}><span>{day(a.starts_on)} to {day(a.ends_on)} · {a.kind}</span><span />
              <p>{a.cover ? `${a.cover} covers` : "No cover chosen"}{a.note && `. ${a.note}`}</p>
              <div className="ag-actions">{d.canManage && a.cover && <Sure className="btn sm" ask={`Move work due in these days to ${a.cover}?`} yes="Hand over" busy={busy} onYes={async () => { const r = await save<{ moved: number; left: number }>(`/api/portal/agency/absences/${a.id}`, "POST", {}); if (r) say(`${r.moved} moved to ${a.cover}.${r.left ? ` ${r.left} stay: ${a.cover} isn’t on those clients, or you don’t manage them.` : ""}`); }}>Hand over work</Sure>}{(d.canManage || p.id === d.me) && <Sure ask="Cancel this time off?" yes="Cancel it" busy={busy} onYes={() => void save(`/api/portal/agency/absences/${a.id}`, "DELETE", {}, "Time off cancelled.")}>Cancel</Sure>}</div></li>))}</ul> : <p className="ag-meta">None planned.</p>}
        </section>
        {d.canManage && (
          <form className="ag-block" onSubmit={(e) => { e.preventDefault(); void save(`/api/portal/agency/people/${p.id}`, "PATCH", { weeklyMinutes: toMinutes(f.hours), jobTitle: f.title }, "Saved."); }}>
            <h3>Working time</h3>
            <div className="ag-cols"><Field label="Hours a week" hint="Empty means the full working week" error={fields.weeklyMinutes}><input className="input" type="number" min={0} max={100} step={0.5} value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></Field><Field label="Job title"><input className="input" maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field></div>
            <div className="ag-actions"><button className="btn" disabled={busy || JSON.stringify(f) === JSON.stringify(from)}>Save</button></div>
          </form>
        )}
      </div>
    </Drawer>
  );
}
