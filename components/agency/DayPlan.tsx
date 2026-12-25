"use client";
// One day for the whole team (PMS_FEATURES_PLAN.md, F8), on the hour scale of Client_Portal_Agent_Kit/workshop/
// components/time/TimeTracker.tsx. Drag a piece of work to another time or person, or onto another piece to swap them.
// Every piece also opens with the same choices as lists, and phones get the day as a list. The server checks each move.
import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Check, ChevronLeft, ChevronRight, Plus, Settings2, Sparkles } from "lucide-react";
import { api, errMsg, newRequestId } from "@/lib/client/api";
import type { Reply } from "@/lib/shared/json";
import { clashes, clock, endOf, mins, nextFree, pieces, STEP, trade, type Blocks, spell } from "@/lib/shared/day-plan";
import type { dayView } from "@/lib/server/services/agency/day";
import { startDrag } from "@/components/drag/startDrag";
import { ErrorState, Loading } from "@/components/ui";
import { useAgency } from "./AgencyShell";
import { Drawer, Due, Field, Problem, useParams, useSave, Who } from "./ui";
import { shift } from "./WeekBlocks";
import "./day.css";

type Data = Omit<Reply<typeof dayView>, "blocks"> & { blocks: Blocks };
type Person = Data["people"][number];
type Slot = Person["slots"][number];
type Open = Data["open"][number];
const time = (m: number) => { const h = Math.floor(m / 60), x = m % 60; return `${h % 12 || 12}${x ? `:${String(x).padStart(2, "0")}` : ""}${h < 12 ? " am" : " pm"}`; };
const range = (s: { start: number; minutes: number }, d: Data) => `${time(s.start)} to ${time(endOf(s.start, s.minutes, d.blocks) ?? s.start + s.minutes)}`;
const long = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export function DayPlan({ clientId }: { clientId?: string }) {
  const { say, clients } = useAgency();
  const qc = useQueryClient();
  const [sp, set] = useParams();
  const date = sp.get("date");
  const q = useQuery({ queryKey: ["agency", "day", date ?? "today"], queryFn: () => api<Data>(`/api/portal/agency/day${date ? `?date=${date}` : ""}`), refetchInterval: 60_000 });
  const d = q.data;
  const [busy, setBusy] = useState(false), [open, setOpen] = useState<string | null>(null), [add, setAdd] = useState<{ key?: string; person?: string } | null>(null), [setup, setSetup] = useState(false);
  const [drag, setDrag] = useState<{ id: string; person: string | null; start: number; minutes: number; onto: string | null } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  if (q.isLoading) return <Loading lines={6} />;
  if (!d) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const data = d, people = d.people.filter((p) => !clientId || p.clients.includes(clientId)), from = d.blocks[0][0], to = d.blocks.at(-1)![1], pct = (m: number) => `${((m - from) / (to - from)) * 100}%`;
  const all = d.people.flatMap((p) => p.slots.map((s) => ({ ...s, person: p.id }))), byKey = new Map(d.open.map((w) => [w.key, w])), title = (k: string) => byKey.get(k)?.title ?? "Work";
  const pm = (account: string | null) => !!account && !!clients.find((c) => c.accountId === account)?.isPM;
  const may = (s: Slot, person: string) => !!s.workId && !s.done && (person === d.me || pm(s.accountId)), name = (id: string) => d.people.find((p) => p.id === id)?.name ?? "";
  const go = (n: number) => { const next = shift(d.date, n); set({ date: next === d.today ? null : next }); };

  async function change(path: string, method: "POST" | "PATCH" | "DELETE", json: object, done: string) {
    if (busy) return false;
    setBusy(true);
    let ok = true;
    try { await api(`/api/portal/agency/day${path}`, { method, json: { requestId: newRequestId(), ...json } }); say(done); } catch (e) { ok = false; say(errMsg(e), "error"); }
    await qc.invalidateQueries({ queryKey: ["agency"] });
    setBusy(false);
    return ok;
  }
  const move = (s: Slot, person: string, start: number, minutes = s.minutes) => change(`/${s.id}`, "PATCH", { expectedRevision: s.revision, date: data.date, start, minutes, userId: person }, `${s.title} is at ${time(start)} with ${name(person)}.`);
  const swap = (a: Slot, b: Slot) => change("/swap", "POST", { date: data.date, first: { id: a.id, revision: a.revision }, second: { id: b.id, revision: b.revision } }, `${a.title} and ${b.title} swapped. Everyone involved has been told.`);
  const accept = (p: Person[]) => { const slots = p.flatMap((x) => x.suggested.map((s) => ({ kind: s.key.split(":")[0], id: s.key.split(":")[1], userId: x.id, start: s.start, minutes: s.minutes }))); return change("", "POST", { date: data.date, slots }, `${slots.length} ${slots.length === 1 ? "piece" : "pieces"} of work planned.`); };

  function press(s: Slot, person: string, e: PointerEvent) {
    // A finger scrolls and taps. Dragging is for a mouse or a pen.
    if (e.pointerType === "touch" || busy || !may(s, person)) return;
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect(), hold = e.clientX - box.left;
    let now: { person: string | null; start: number; onto: string | null } = { person, start: s.start, onto: null };
    startDrag(e, {
      onStart: () => setDrag({ id: s.id, minutes: s.minutes, ...now }),
      onMove: (x, y) => {
        const under = document.elementsFromPoint(x, y), row = under.map((n) => n.closest<HTMLElement>("[data-track]")).find(Boolean), over = under.map((n) => n.closest<HTMLElement>("[data-slot]")).find((n) => n && n.dataset.slot !== s.id);
        const r = row?.getBoundingClientRect(), raw = r ? from + ((x - hold - r.left) / r.width) * (to - from) : s.start;
        const next = { person: row?.dataset.track ?? null, start: Math.max(from, Math.min(to - STEP, Math.round(raw / STEP) * STEP)), onto: over?.dataset.slot ?? null };
        if (next.person !== now.person || next.start !== now.start || next.onto !== now.onto) { now = next; setDrag({ id: s.id, minutes: s.minutes, ...next }); }
      },
      onEnd: (commit) => {
        setDrag(null);
        if (!commit || !now.person) return;
        const target = now.onto && all.find((x) => x.id === now.onto);
        if (target) { if (may(target, target.person)) void swap(s, target); else say("That work can’t be moved.", "error"); }
        else if (now.person !== person || now.start !== s.start) void move(s, now.person, now.start);
      },
    });
  }
  const held = drag && all.find((s) => s.id === drag.id), ahead = drag && !drag.onto && drag.person ? pieces(drag.start, drag.minutes, d.blocks) : null;
  const blocked = !!ahead && !!clashes(drag!.start, drag!.minutes, all.filter((s) => s.person === drag!.person && s.id !== drag!.id), d.blocks);
  const slot = all.find((s) => s.id === open), waiting = people.filter((p) => p.suggested.length && (p.id === d.me || p.suggested.every((s) => pm(byKey.get(s.key)?.accountId ?? null))));

  return (
    <section className="ag-panel dp" aria-labelledby="dp-h" data-dragging={drag ? "" : undefined} aria-busy={busy} ref={root}>
      <h2 id="dp-h">{d.date === d.today ? "Today" : long(d.date)}
        <span className="ag-week"><button className="btn sm" aria-label="Previous day" onClick={() => go(-1)}><ChevronLeft size={16} aria-hidden /></button>{d.date !== d.today && <button className="btn sm" onClick={() => set({ date: null })}>Today</button>}<button className="btn sm" aria-label="Next day" onClick={() => go(1)}><ChevronRight size={16} aria-hidden /></button></span>
        <span className="dp-do">{waiting.length > 0 && <button className="btn sm primary" disabled={busy} onClick={() => void accept(waiting)}><Sparkles size={15} aria-hidden /> Use the suggested plan</button>}{d.works && d.date >= d.today && <button className="btn sm" onClick={() => setAdd({})}><Plus size={15} aria-hidden /> Add work</button>}{d.isAdmin && <button className="btn sm ghost" aria-label="Working hours" title="Working hours" onClick={() => setSetup(true)}><Settings2 size={16} aria-hidden /></button>}</span>
      </h2>
      {!d.works ? <p className="ag-meta">Not a working day, so nothing is suggested. {all.length > 0 && "Work already planned is still here."}</p> : <div className="ag-legend"><span><i className="dp-k" /> Planned</span><span><i className="dp-k" data-k="maybe" /> Suggested from due dates</span><span><i className="dp-k" data-k="done" /> Done</span><span className="dp-hint" role="status">{drag?.onto && held ? <b><ArrowLeftRight size={15} aria-hidden /> Swap {held.title} with {all.find((s) => s.id === drag.onto)?.title}</b> : "Drag to move, or onto another piece to swap"}</span></div>}
      <div className="dp-grid" style={{ "--span": (to - from) / 60 } as CSSProperties}>
        <div className="dp-hours" aria-hidden>{Array.from({ length: Math.floor((to - from) / 60) + 1 }, (_, i) => from + i * 60).map((m) => <span key={m} style={{ left: pct(m) }}>{time(m).replace(" ", "")}</span>)}</div>
        <ul>{people.map((p) => {
          const mark = drag && drag.person === p.id;
          return (
            <li key={p.id} data-away={p.away ? "" : undefined}>
              <div className="dp-who"><Who name={p.name} /><small>{p.away ? "Away" : `${spell(p.minutes)} of ${spell(d.dayMinutes)}`}</small></div>
              <div className="dp-track" data-track={p.id} data-over={mark || undefined}>
                {d.blocks.slice(1).map(([start], i) => <i key={start} className="dp-break" style={{ left: pct(d.blocks[i][1]), width: `calc(${pct(start)} - ${pct(d.blocks[i][1])})` }} aria-hidden />)}
                {d.minute !== null && d.minute > from && d.minute < to && <i className="dp-now" style={{ left: pct(d.minute) }} aria-hidden />}
                {p.suggested.map((s) => (pieces(s.start, s.minutes, d.blocks) ?? []).map(([a, b], i) => <button key={s.key + i} type="button" className="dp-slot" data-maybe="" tabIndex={i ? -1 : undefined} style={{ left: pct(a), width: `calc(${pct(b)} - ${pct(a)})` }} aria-label={`Suggested: ${title(s.key)}, ${range(s, d)}. Plan it`} onClick={() => setAdd({ key: s.key, person: p.id })}><b>{title(s.key)}</b><small>{byKey.get(s.key)?.client}</small></button>))}
                {p.slots.map((s) => (pieces(s.start, s.minutes, d.blocks) ?? [[s.start, s.start + s.minutes] as [number, number]]).map(([a, b], i) => (
                  <button key={s.id + i} type="button" className="dp-slot" data-slot={s.id} tabIndex={i ? -1 : undefined} data-done={s.done || undefined} data-hidden={!s.workId || undefined} data-faded={(clientId && s.accountId !== clientId) || undefined} data-held={drag?.id === s.id || undefined} data-swap={drag?.onto === s.id || undefined} data-grab={may(s, p.id) || undefined}
                    style={{ left: pct(a), width: `calc(${pct(b)} - ${pct(a)})` }} aria-label={`${s.title}${s.client && `, ${s.client}`}, ${range(s, d)}, ${spell(s.minutes)}${s.done ? ", done" : ""}`} onPointerDown={(e) => press(s, p.id, e)} onClick={() => s.workId && setOpen(s.id)}>
                    <b>{s.done && <Check size={12} aria-hidden />}{s.title}</b><small>{s.client}</small>
                    <span className="dp-tip" aria-hidden><b>{s.title}</b>{[s.client, range(s, d), spell(s.minutes)].filter(Boolean).join(" · ")}</span>
                  </button>)))}
                {mark && ahead?.map(([a, b]) => <span key={a} className="dp-slot" data-ahead={blocked ? "no" : "yes"} style={{ left: pct(a), width: `calc(${pct(b)} - ${pct(a)})` }}><b>{time(drag.start)}</b></span>)}
                {!p.slots.length && !p.suggested.length && !mark && <span className="ag-meta">{p.away ? "Time off" : "Nothing planned"}</span>}
              </div>
              <ol className="dp-list">{[...p.slots.map((s) => ({ s, maybe: false, start: s.start, minutes: s.minutes, title: s.title, client: s.client, key: s.id })), ...p.suggested.map((s) => ({ s: null, maybe: true, start: s.start, minutes: s.minutes, title: title(s.key), client: byKey.get(s.key)?.client ?? "", key: s.key }))].sort((a, b) => a.start - b.start).map((x) => (
                <li key={x.key}><button type="button" data-maybe={x.maybe || undefined} data-done={x.s?.done || undefined} disabled={!!x.s && !x.s.workId} onClick={() => (x.s ? setOpen(x.s.id) : setAdd({ key: x.key, person: p.id }))}><time>{range(x, d)}</time><span><b>{x.title}</b><small>{[x.client, spell(x.minutes), x.maybe && "suggested"].filter(Boolean).join(" · ")}</small></span></button></li>))}
              </ol>
            </li>
          );
        })}</ul>
      </div>
      {d.date >= d.today && d.open.length > 0 && <details className="ag-more"><summary>Still needs a time ({d.open.filter((w) => !clientId || w.accountId === clientId).length})</summary>
        <ul className="dp-open">{d.open.filter((w) => !clientId || w.accountId === clientId).map((w) => <li key={w.key}><div><b>{w.title}</b><small>{w.client} · {w.minutes == null ? "no estimate" : `${spell(w.left)} left`} · <Due at={w.due} now={d.asOf} tz={d.timezone} /></small></div>{(w.ownerId === d.me || pm(w.accountId)) && d.works && <button className="btn sm" onClick={() => setAdd({ key: w.key })}>Plan it</button>}</li>)}</ul></details>}
      {slot && <SlotPanel key={slot.id + slot.revision} s={slot} d={d} may={may(slot, slot.person)} others={all.filter((x) => x.id !== slot.id && may(x, x.person))} pm={pm(slot.accountId)} busy={busy} name={name} onClose={() => setOpen(null)} move={move} swap={swap} remove={(s) => change(`/${s.id}`, "DELETE", { expectedRevision: s.revision }, `${s.title} is out of the day.`)} />}
      {add && <AddPanel d={d} start={add} pm={pm} busy={busy} onClose={() => setAdd(null)} place={(s) => change("", "POST", { date: d.date, slots: [s] }, "Planned.")} />}
      {setup && <Hours d={d} onClose={() => setSetup(false)} />}
    </section>
  );
}

const starts = (d: Data, minutes: number, taken: { start: number; minutes: number }[]) => d.blocks.flatMap(([a, b]) => Array.from({ length: (b - a) / STEP }, (_, i) => a + i * STEP)).map((s) => ({ s, ok: !!pieces(s, minutes, d.blocks) && !clashes(s, minutes, taken, d.blocks) }));
function Times({ d, start, minutes, taken, onStart, onMinutes }: { d: Data; start: number; minutes: number; taken: { start: number; minutes: number }[]; onStart: (m: number) => void; onMinutes: (m: number) => void }) {
  return (
    <div className="ag-cols">
      <Field label="Starts"><select className="input" value={start} onChange={(e) => onStart(Number(e.target.value))}>{!starts(d, minutes, taken).some((x) => x.s === start) && <option value={start}>{time(start)}</option>}{starts(d, minutes, taken).map((x) => <option key={x.s} value={x.s} disabled={!x.ok}>{time(x.s)}{x.ok ? "" : " (no room)"}</option>)}</select></Field>
      <Field label="Takes"><select className="input" value={minutes} onChange={(e) => onMinutes(Number(e.target.value))}>{[...new Set([15, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 420, 480, minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : spell(m)}</option>)}</select></Field>
    </div>
  );
}

type Placed = Slot & { person: string };
function SlotPanel({ s, d, may, pm, others, busy, name, onClose, move, swap, remove }: { s: Placed; d: Data; may: boolean; pm: boolean; others: Placed[]; busy: boolean; name: (id: string) => string; onClose: () => void; move: (s: Slot, person: string, start: number, minutes: number) => Promise<boolean>; swap: (a: Slot, b: Slot) => Promise<boolean>; remove: (s: Slot) => Promise<boolean> }) {
  const [f, setF] = useState({ start: s.start, minutes: s.minutes, person: s.person }), [other, setOther] = useState("");
  const taken = d.people.find((p) => p.id === f.person)!.slots.filter((x) => x.id !== s.id), able = d.people.filter((p) => s.accountId && p.clients.includes(s.accountId) && !p.away), changed = f.start !== s.start || f.minutes !== s.minutes || f.person !== s.person, target = others.find((x) => x.id === other);
  const next = target && trade(s, target, target.person === s.person, d.blocks);
  const run = async (p: Promise<boolean>) => { if (await p) onClose(); };
  return (
    <Drawer title={s.title} eyebrow={s.client} badge={s.done ? <span className="badge green">Done</span> : undefined} onClose={onClose}>
      <div className="ag-stack">
        <dl className="ag-facts"><div><dt>With</dt><dd><Who name={name(s.person)} /></dd></div><div><dt>When</dt><dd>{range(s, d)}</dd></div><div><dt>Working time</dt><dd>{spell(s.minutes)}</dd></div></dl>
        {may ? <>
          <form className="ag-block" onSubmit={(e) => { e.preventDefault(); void run(move(s, f.person, f.start, f.minutes)); }}>
            <h3>Move it</h3>
            <Times d={d} {...f} taken={taken} onStart={(start) => setF({ ...f, start })} onMinutes={(minutes) => setF({ ...f, minutes })} />
            {pm && <Field label="With"><select className="input" value={f.person} onChange={(e) => setF({ ...f, person: e.target.value })}>{able.map((p) => <option key={p.id} value={p.id}>{p.name} ({spell(p.minutes)} planned)</option>)}</select></Field>}
            <div className="ag-actions"><button className="btn primary" disabled={busy || !changed}>Move</button></div>
          </form>
          {others.length > 0 && <form className="ag-block" onSubmit={(e) => { e.preventDefault(); if (target) void run(swap(s, target)); }}>
            <h3>Swap it</h3>
            <Field label="With" hint={target && next ? `${s.title} goes to ${time(next.a)}${target.person !== s.person ? ` with ${name(target.person)}` : ""}. ${target.title} goes to ${time(next.b)}${target.person !== s.person ? ` with ${name(s.person)}` : ""}.` : undefined}><select className="input" value={other} onChange={(e) => setOther(e.target.value)}><option value="">Choose other work</option>{others.map((o) => <option key={o.id} value={o.id}>{time(o.start)} {o.title} · {o.client} · {name(o.person)}</option>)}</select></Field>
            <div className="ag-actions"><button className="btn" disabled={busy || !target}><ArrowLeftRight size={15} aria-hidden /> Swap</button></div>
          </form>}
          <button type="button" className="btn ghost" disabled={busy} onClick={() => void run(remove(s))}>Take out of the day</button>
        </> : <p className="ag-meta">{s.done ? "This is finished." : `A project manager on ${s.client} moves this.`}</p>}
        <a className="btn" href={s.kind === "creative" ? `/agency/production?client=${s.accountId}&creative=${s.workId}` : `/agency/schedule?client=${s.accountId}&task=${s.workId}`}>Open the {s.kind}</a>
      </div>
    </Drawer>
  );
}

function AddPanel({ d, start, pm, busy, onClose, place }: { d: Data; start: { key?: string; person?: string }; pm: (account: string | null) => boolean; busy: boolean; onClose: () => void; place: (s: object) => Promise<boolean> }) {
  const mine = d.open.filter((w) => w.ownerId === d.me || pm(w.accountId) || (w.kind === "creative" && !w.ownerId));
  const fill = (w: Open | undefined, person?: string) => {
    const who = person ?? w?.ownerId ?? d.me, p = d.people.find((x) => x.id === who), hint = p?.suggested.find((s) => s.key === w?.key), minutes = hint?.minutes ?? Math.max(STEP, Math.min(240, Math.ceil((w?.left ?? 60) / STEP) * STEP));
    return { person: who, minutes, start: hint?.start ?? nextFree(minutes, p?.slots ?? [], d.blocks, d.minute ?? 0) ?? d.blocks[0][0] };
  };
  const [key, setKey] = useState(start.key ?? ""), w = mine.find((x) => x.key === key), [f, setF] = useState(() => fill(w, start.person));
  const able = d.people.filter((p) => w && p.clients.includes(w.accountId) && !p.away && (pm(w.accountId) || p.id === d.me)), taken = d.people.find((p) => p.id === f.person)?.slots ?? [];
  return (
    <Drawer title="Plan work" eyebrow={long(d.date)} onClose={onClose}>
      <form className="ag-form" onSubmit={async (e) => { e.preventDefault(); if (w && (await place({ kind: w.kind, id: w.id, userId: f.person, start: f.start, minutes: f.minutes }))) onClose(); }}>
        <Field label="Work"><select className="input" required value={key} onChange={(e) => { setKey(e.target.value); setF(fill(mine.find((x) => x.key === e.target.value))); }}><option value="">Choose work</option>{mine.map((x) => <option key={x.key} value={x.key}>{x.title} · {x.client}</option>)}</select></Field>
        {w && <><p className="ag-meta">{w.minutes == null ? "This has no estimate, so an hour is filled in." : `${spell(w.left)} of ${spell(w.minutes)} still needs a time.`}</p>
          <Field label="With"><select className="input" value={f.person} onChange={(e) => setF(fill(w, e.target.value))}>{!able.some((p) => p.id === f.person) && <option value={f.person}>Choose a person</option>}{able.map((p) => <option key={p.id} value={p.id}>{p.name} ({spell(p.minutes)} planned)</option>)}</select></Field>
          <Times d={d} {...f} taken={taken} onStart={(s) => setF({ ...f, start: s })} onMinutes={(minutes) => setF({ ...f, minutes })} /></>}
        <div className="ag-actions"><button className="btn primary" disabled={busy || !w || !able.some((p) => p.id === f.person)}>Plan it</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Drawer>
  );
}

function Hours({ d, onClose }: { d: Data; onClose: () => void }) {
  const { save, busy, error, fields } = useSave(), [b, setB] = useState(d.blocks.map((x) => x.map(clock)));
  const total = b.reduce((n, [x, y]) => n + Math.max(0, mins(y || "00:00") - mins(x || "00:00")), 0);
  return (
    <Drawer title="Working hours" eyebrow="Every day, for the whole agency" onClose={onClose}>
      <form className="ag-form" onSubmit={async (e) => { e.preventDefault(); if (await save("/api/portal/agency/day/hours", "PUT", { blocks: b }, "Working hours saved.")) onClose(); }}>
        {b.map((x, i) => <div className="ag-cols" key={i}>{(["From", "To"] as const).map((l, j) => <Field key={l} label={i ? `${l} (after the break)` : l}><input className="input" type="time" step={900} required value={x[j]} onChange={(e) => setB(b.map((y, k) => (k === i ? y.map((z, m) => (m === j ? e.target.value : z)) : y)))} /></Field>)}</div>)}
        <p className="ag-meta">{spell(total)} of work a day. {b.length > 1 ? <button type="button" className="ag-link" onClick={() => setB([[b[0][0], b.at(-1)![1]]])}>No break</button> : <button type="button" className="ag-link" onClick={() => setB([[b[0][0], "13:00"], ["14:00", b[0][1]]])}>Add a break</button>}</p>
        <Problem text={fields.blocks ?? error} />
        <div className="ag-actions"><button className="btn primary" disabled={busy}>Save</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Drawer>
  );
}
