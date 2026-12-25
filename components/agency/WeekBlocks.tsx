"use client";
// Each person's week as blocks as wide as their hours, against the time they have. The block idea comes from
// Client_Portal_Agent_Kit/workshop/components/time/TimeTracker.tsx; here a block is planned work, not logged time.
// Drag a block to someone and both totals change before you let go. Every block also opens, with the same choice as a
// list, so nothing needs dragging. The server decides who may move what.
import Link from "next/link";
import { useRef, useState, type PointerEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { api, errMsg, newRequestId } from "@/lib/client/api";
import type { Reply } from "@/lib/shared/json";
import type { team } from "@/lib/server/services/agency/team";
import { startDrag } from "@/components/drag/startDrag";
import { useAgency } from "./AgencyShell";
import { Drawer, Due, Field, PersonSelect, Who } from "./ui";
import "./tools.css";

export type TeamData = Reply<typeof team>;
export type Person = TeamData["people"][number];
export type Work = TeamData["work"][number];
export const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const shift = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
export const hours = (m: number) => `${Math.round((m / 60) * 10) / 10} h`;
export const workLink = (w: Work) => (w.kind === "creative" ? `/agency/production?client=${w.accountId}&creative=${w.id}` : `/agency/schedule?client=${w.accountId}&task=${w.id}`);

/** Give one task or creative to someone, or to nobody. */
export function giveWork(w: Work, ownerUserId: string | null) {
  return w.kind === "task"
    ? api(`/api/portal/clients/${w.accountId}/tasks/${w.id}`, { method: "PATCH", json: { requestId: newRequestId(), expectedRevision: w.revision, ownerUserId } })
    : api(`/api/portal/agency/production/${w.id}`, { method: "PATCH", json: { requestId: newRequestId(), ownerUserId } });
}

const NOBODY = "none";
export function WeekBlocks({ d, people, clientId, open, away }: { d: TeamData; people: Person[]; clientId?: string; open: (id: string) => void; away: (id: string) => void }) {
  const { say, clients } = useAgency();
  const qc = useQueryClient();
  const [overOnly, setOverOnly] = useState(false);
  /** Where a block was dropped, until the server confirms it. */
  const [moved, setMoved] = useState<Record<string, string>>({});
  const [drag, setDrag] = useState<{ key: string; over: string | null } | null>(null);
  const [job, setJob] = useState<string | null>(null);
  const ghost = useRef<HTMLDivElement>(null);

  const ownerOf = (w: Work) => moved[w.key] ?? w.ownerId ?? NOBODY;
  const mayMove = (w: Work) => !moved[w.key] && !!clients.find((c) => c.accountId === w.accountId)?.isPM;
  const takes = (id: string, w: Work) => id === NOBODY || !!d.people.find((p) => p.id === id)?.clients.includes(w.accountId);
  const week = d.work.filter((w) => w.thisWeek);
  const held = drag ? d.work.find((w) => w.key === drag.key) : undefined;
  const landing = held && drag?.over && drag.over !== ownerOf(held) && takes(drag.over, held) ? drag.over : null;

  const rows = people.map((p) => {
    const own = week.filter((w) => ownerOf(w) === p.id), sized = own.filter((w) => w.minutes), loose = own.filter((w) => !w.minutes);
    const now = p.elsewhere + sized.reduce((n, w) => n + w.minutes!, 0);
    // What the row would hold if the block were let go here.
    const load = now + (landing === p.id ? held!.minutes ?? 0 : 0) - (landing && held && ownerOf(held) === p.id && held.thisWeek ? held.minutes ?? 0 : 0);
    return { p, sized, loose, now, load, over: p.capacity === null ? 0 : Math.max(0, load - p.capacity) };
  });
  const free = week.filter((w) => ownerOf(w) === NOBODY && (!clientId || w.accountId === clientId));
  const top = Math.max(60, ...rows.map((r) => Math.max(r.now, r.load, r.p.capacity ?? 0)));
  const pct = (m: number) => `${(m / top) * 100}%`;
  const overloaded = rows.filter((r) => r.p.capacity !== null && r.now > r.p.capacity);

  async function give(w: Work, to: string) {
    if (moved[w.key] || ownerOf(w) === to) return;
    setMoved((m) => ({ ...m, [w.key]: to }));
    try {
      await giveWork(w, to === NOBODY ? null : to);
      say(to === NOBODY ? `${w.title} is unassigned.` : `${w.title} is with ${d.people.find((p) => p.id === to)?.name}.`);
    } catch (e) { say(errMsg(e), "error"); }
    await qc.invalidateQueries({ queryKey: ["agency"] });
    setMoved((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== w.key)));
  }
  function press(w: Work, e: PointerEvent) {
    // A finger scrolls and taps. Dragging is for a mouse or a pen.
    if (e.pointerType === "touch" || !mayMove(w)) return;
    let over: string | null = null;
    startDrag(e, {
      onStart: () => setDrag({ key: w.key, over: null }),
      onMove: (x, y) => {
        ghost.current?.style.setProperty("transform", `translate3d(${x + 14}px, ${y + 10}px, 0)`);
        const next = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-person]")?.dataset.person ?? null;
        if (next !== over) { over = next; setDrag({ key: w.key, over }); }
      },
      onEnd: (commit) => {
        setDrag(null);
        if (!commit || !over || over === ownerOf(w)) return;
        if (takes(over, w)) void give(w, over);
        else say(`${d.people.find((p) => p.id === over)?.name} isn’t on ${w.client}. Add them to the client first.`, "error");
      },
    });
  }
  const block = (w: Work, size?: string, right?: boolean) => (
    <button key={w.key} type="button" className="at-block" style={size ? { width: size } : undefined} data-loose={size ? undefined : ""} data-late={w.overdue || undefined} data-right={right || undefined}
      data-faded={(clientId && w.accountId !== clientId) || undefined} data-held={drag?.key === w.key || undefined} data-grab={mayMove(w) ? "" : undefined}
      aria-label={`${w.title}, ${w.client}, ${w.minutes ? hours(w.minutes) : "no estimate"}${w.overdue ? ", overdue" : ""}. Open`} onPointerDown={(e) => press(w, e)} onClick={() => setJob(w.key)}>
      <span>{w.title}</span>
      <span className="at-tip" aria-hidden><b>{w.title}</b>{w.client}<br />{w.minutes ? hours(w.minutes) : "No estimate"} · <Due at={w.due} now={d.asOf} tz={d.timezone} /></span>
    </button>
  );
  const drop = (id: string) => ({ "data-person": id, "data-drop": held && drag?.over === id && ownerOf(held) !== id ? (takes(id, held) ? "yes" : "no") : undefined, "data-refuses": (held && !takes(id, held)) || undefined });

  return (
    <section className="ag-panel at-week" aria-labelledby="ld" data-dragging={drag ? "" : undefined}>
      <h2 id="ld">Who has room<button className="btn sm ghost" type="button" aria-pressed={overOnly} onClick={() => setOverOnly(!overOnly)}>Over capacity <span className="ag-n">{overloaded.length}</span></button></h2>
      <div className="ag-legend"><span><i className="at-key" /> A task or creative, as wide as its hours</span>{rows.some((r) => r.p.elsewhere > 0) && <span><i className="at-key" data-else="" /> Clients you aren’t on</span>}<span><i data-bar="over" /> More than their time</span><span><i data-bar="limit" /> Time they have</span></div>
      <div className="at-free" {...drop(NOBODY)}>
        <p><strong>Nobody yet</strong><span className="ag-meta">{free.length ? "Drag to a person, or open one to choose" : "Everything this week has an owner"}</span></p>
        {free.length > 0 && <div className="at-loose">{free.map((w) => block(w))}</div>}
      </div>
      {overOnly && !overloaded.length && <p className="ag-meta" role="status">No one with recorded capacity is over their limit.</p>}
      <ul className="at-people">
        {(overOnly ? overloaded : rows).map(({ p, sized, loose, load, now, over }) => {
          const absent = p.absences.filter((a) => a.starts_on < shift(d.week, 7) && a.ends_on >= d.week), hidden = p.unestimated - loose.length;
          let at = 0;
          return (
            <li key={p.id} {...drop(p.id)}>
              <button type="button" className="at-person" onClick={() => open(p.id)}><Who name={p.name} /><small>{p.title ?? (p.pm ? "Project manager" : p.reviews ? "Brand manager" : "Team")}</small></button>
              <div className="at-track">
                {sized.map((w) => { const right = at / top > .55; at += w.minutes!; return block(w, pct(w.minutes!), right); })}
                {p.elsewhere > 0 && <span className="at-block" data-else="" style={{ width: pct(p.elsewhere) }} title={`${hours(p.elsewhere)} on clients you aren’t on`} />}
                {landing === p.id && !!held?.minutes && <span className="at-block" data-preview="" style={{ width: pct(held.minutes) }} />}
                {over > 0 && <i className="at-over" style={{ left: pct(p.capacity!), width: pct(over) }} aria-hidden />}
                {p.capacity !== null && <i className="at-cap" style={{ left: pct(p.capacity) }} aria-hidden />}
                {!sized.length && !p.elsewhere && landing !== p.id && <span className="ag-meta">Nothing with hours this week</span>}
              </div>
              <span className="at-total" data-over={over > 0 || undefined} data-changing={load !== now || undefined}><b>{hours(load)}</b><small>{p.capacity !== null ? `of ${hours(p.capacity)}` : "no hours set"}</small></span>
              <div className="at-under">
                {over > 0 && <span className="ag-late"><CircleAlert size={13} aria-hidden /> {hours(over)} too much</span>}
                {loose.length > 0 && <span className="at-loose"><span className="ag-meta">No estimate:</span>{loose.map((w) => block(w))}</span>}
                {hidden > 0 && <span className="ag-meta">{hidden} without an estimate on other clients</span>}
                {absent.map((a) => <span key={a.id} className="ag-meta">Away {a.starts_on === a.ends_on ? day(a.starts_on) : `${day(a.starts_on)} to ${day(a.ends_on)}`}{a.cover ? `, ${a.cover} covers` : ", no cover yet"}</span>)}
                {held && !takes(p.id, held) && drag?.over === p.id && <span className="ag-late">Not on {held.client}</span>}
                {(d.canManage || p.id === d.me) && <button className="btn sm ghost" onClick={() => away(p.id)}>Time off</button>}
              </div>
            </li>
          );
        })}
      </ul>
      {held && <div ref={ghost} className="at-ghost" aria-hidden><b>{held.title}</b>{held.client} · {held.minutes ? hours(held.minutes) : "no estimate"}</div>}
      {job && <Job key={job} w={d.work.find((w) => w.key === job)} d={d} owner={ownerOf} may={mayMove} give={give} onClose={() => setJob(null)} />}
    </section>
  );
}

function Job({ w, d, owner, may, give, onClose }: { w?: Work; d: TeamData; owner: (w: Work) => string; may: (w: Work) => boolean; give: (w: Work, to: string) => Promise<void>; onClose: () => void }) {
  const [to, setTo] = useState("");
  if (!w) return <Drawer title="This is finished" onClose={onClose}><p className="ag-meta">It is no longer on anyone’s list.</p></Drawer>;
  const room = (p: Person) => `${hours(p.load)}${p.capacity !== null ? ` of ${hours(p.capacity)}` : ""}`;
  const able = d.people.filter((p) => p.clients.includes(w.accountId) && p.id !== owner(w)), person = able.find((p) => p.id === to);
  const after = person && person.load + (w.thisWeek ? w.minutes ?? 0 : 0);
  return (
    <Drawer title={w.title} eyebrow={`${w.client} · ${w.project}`} onClose={onClose}>
      <div className="ag-stack">
        <dl className="ag-facts"><div><dt>With</dt><dd><Who name={d.people.find((p) => p.id === owner(w))?.name} /></dd></div><div><dt>Due</dt><dd><Due at={w.due} now={d.asOf} tz={d.timezone} /></dd></div><div><dt>Estimated</dt><dd>{w.minutes ? hours(w.minutes) : "No estimate"}</dd></div></dl>
        {may(w) ? (
          <form className="ag-block ag-key" onSubmit={(e) => { e.preventDefault(); if (to) { void give(w, to); onClose(); } }}>
            <h3>Give it to someone else</h3>
            <Field label="Person" hint={person && after !== undefined ? `${person.name} would have ${hours(after)}${person.capacity !== null ? ` of ${hours(person.capacity)}${after > person.capacity ? `, ${hours(after - person.capacity)} too much` : ""}` : ""} this week.` : "Their hours this week are beside each name."}><PersonSelect people={able.map((p) => ({ id: p.id, name: p.name, title: room(p) }))} value={to} none="Choose a person" required onChange={setTo} /></Field>
            <div className="ag-actions"><button className="btn primary" disabled={!to}>{person ? `Give to ${person.name.split(" ")[0]}` : "Give"}</button>{owner(w) !== NOBODY && <button type="button" className="btn" onClick={() => { void give(w, NOBODY); onClose(); }}>Unassign</button>}</div>
          </form>
        ) : <p className="ag-meta">A project manager on {w.client} changes who does this.</p>}
        <Link className="btn" href={workLink(w)}>Open the {w.kind}</Link>
      </div>
    </Drawer>
  );
}
