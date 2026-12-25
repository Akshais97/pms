"use client";
// Adapted from Client_Portal_Agent_Kit/workshop/components/gantt/Gantt.tsx.
// What-if Gantt. Motion reference: Frappe Gantt (movability only). Drag a bar to move it, drag an edge to change its
// length, and every task that depends on it glides to its new place. Rules: components/gantt/schedule.ts.
// It only ever edits `moves`, an in-memory preview. Nothing here can change a live date (PRD C05).
// Without dragging: arrow keys on a bar, or the Start and Finish fields below the chart.
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { CalendarCheck2, Check, Flag, LocateFixed, RotateCcw } from "lucide-react";
import { startDrag } from "@/components/drag/startDrag";
import { motionOk } from "@/lib/motion";
import { compare, isWorking, long, plan, shift, short, slack, toDay, toIso, weekday, workingDays, workingFrom, type Calendar, type Day, type GanttTask, type Move, type Moves, type Span } from "./schedule";
import "./gantt.css";

type Zoom = "Days" | "Weeks" | "Months";
const DAY_WIDTH: Record<Zoom, number> = { Days: 40, Weeks: 21, Months: 9 };
const MIN_ROW = 56;
const days = (n: number) => `${n} working ${Math.abs(n) === 1 ? "day" : "days"}`;
const MONTH = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" });

type Props = { demo?: boolean; tasks: GanttTask[]; calendar: Calendar; today: Day; moves: Moves; onMoves: (next: Moves) => void };

export function Gantt({ tasks, calendar, today, moves, onMoves, demo }: Props) {
  const [zoom, setZoom] = useState<Zoom>(demo ? "Weeks" : "Days");
  const [drag, setDrag] = useState<{ id: string; move: Move } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const uid = useId();

  const base = useMemo(() => plan(tasks, {}, calendar), [tasks, calendar]);
  const now = useMemo(
    () => plan(tasks, drag ? { ...moves, [drag.id]: { ...moves[drag.id], ...drag.move } } : moves, calendar),
    [tasks, moves, drag, calendar],
  );
  const diff = useMemo(() => compare(tasks, base.spans, now.spans, calendar), [tasks, base, now, calendar]);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const W = DAY_WIDTH[zoom];

  const [first, last] = useMemo(() => {
    const spans = Object.values(base.spans);
    let from = Math.min(today, ...spans.map((s) => s.start), ...tasks.flatMap((t) => t.original ? [t.original.start] : [])) - 3;
    while (weekday(from) !== 1) from--;
    const to = Math.max(today, ...tasks.flatMap((t) => t.realistic ?? []), ...spans.map((s) => s.end), ...Object.values(now.spans).map((s) => s.end));
    return [from, to + 14];
  }, [base, now, tasks, today]);
  const x = (d: Day) => (d - first) * W;
  const width = (last - first + 1) * W;

  function toToday(smooth: boolean) {
    const el = scroller.current;
    if (!el) return;
    const names = el.querySelector<HTMLElement>(".gt-names")?.offsetWidth ?? 0;
    el.scrollTo({ left: x(today) - (el.clientWidth - names) * 0.3, behavior: smooth && motionOk() ? "smooth" : "auto" });
  }
  // Keep today in view when the scale changes.
  const center = useRef(toToday);
  useEffect(() => { center.current = toToday; });
  useEffect(() => center.current(false), [zoom]);

  // Let labels determine row heights, including after font loads and viewport changes.
  // Only the label column is measured so updating the timeline cannot resize the observer targets.
  const [heights, setHeights] = useState<number[]>([]);
  useEffect(() => {
    const labels = scroller.current?.querySelectorAll<HTMLElement>(".gt-name");
    if (!labels?.length) return;
    const observer = new ResizeObserver(() => {
      const next = Array.from(labels, label => label.offsetHeight);
      setHeights(previous => previous.length === next.length && next.every((height, i) => height === previous[i]) ? previous : next);
    });
    labels.forEach(label => observer.observe(label));
    return () => observer.disconnect();
  }, [tasks, base.cycle]);

  if (base.cycle) {
    return (
      <div className="alert error" role="alert">
        These tasks wait for each other in a loop, so no dates can be worked out: {base.cycle.map((id) => byId.get(id)!.title).join(" → ")}. Remove one of the links first.
      </div>
    );
  }

  const open = (t: GanttTask) => t.actual === undefined && !t.fixed;
  const canSlide = (t: GanttTask) => open(t) && !t.started;
  const soonest = workingFrom(today, calendar);

  /** Keep a previewed move, or forget it when the bar is back on its forecast. */
  function keep(id: string, move: Move) {
    const next = { ...moves, [id]: { ...moves[id], ...move } };
    const after = plan(tasks, next, calendar).spans;
    const a = base.spans[id], b = after[id];
    if (a.start === b.start && a.days === b.days) delete next[id];
    else next[id] = { start: b.start, days: b.days };
    onMoves(next);
    const others = compare(tasks, base.spans, after, calendar).changed.filter((c) => c.id !== id).map((c) => byId.get(c.id)!.title);
    setSaid([
      `${byId.get(id)!.title}: ${long(b.start)} to ${long(b.end)}, ${days(b.days)}.`,
      b.heldBy && `It waits for ${byId.get(b.heldBy)!.title}.`,
      others.length ? `Also moves: ${others.join(", ")}.` : "Nothing else moves.",
    ].filter(Boolean).join(" "));
  }
  function putBack(id: string) {
    const next = { ...moves };
    delete next[id];
    onMoves(next);
    setSaid(`${byId.get(id)!.title} is back on its forecast.`);
  }
  const slideTo = (t: GanttTask, start: Day): Move => (canSlide(t) ? { start: Math.max(start, soonest) } : {});
  const finishAt = (t: GanttTask, start: Day, end: Day): Move => ({ days: Math.max(1, workingDays(start, Math.max(end, t.started ? today : start), calendar)) });

  function press(t: GanttTask, e: PointerEvent<HTMLElement>) {
    const edge = (e.target as HTMLElement).dataset.edge;
    if (!open(t) || (!edge && !canSlide(t))) return;
    const from = now.spans[t.id], el = scroller.current!;
    const x0 = e.clientX, scroll0 = el.scrollLeft;
    const ready = Math.max(soonest, ...t.dependsOn.map((id) => workingFrom(now.spans[id].end + 1, calendar)));
    let move: Move = {};
    startDrag(e, {
      threshold: 3,
      scroller: el,
      onStart: () => { setPicked(t.id); setDrag({ id: t.id, move: {} }); },
      onMove: (px) => {
        const by = Math.round((px - x0 + el.scrollLeft - scroll0) / W);
        const step = by < 0 ? -1 : 1;
        if (edge === "end") move = finishAt(t, from.start, workingFrom(from.end + by, calendar, step));
        else if (edge === "start") {
          const start = Math.min(from.end, Math.max(ready, workingFrom(from.start + by, calendar, step)));
          move = { start, days: workingDays(start, from.end, calendar) };
        } else move = slideTo(t, workingFrom(from.start + by, calendar, step));
        const next = move;
        setDrag((d) => (d && d.move.start === next.start && d.move.days === next.days ? d : { id: t.id, move: next }));
      },
      onEnd: (commit) => { setDrag(null); if (commit) keep(t.id, move); else setSaid("Cancelled."); },
      onTap: () => setPicked(t.id),
    });
  }
  function keys(t: GanttTask, e: KeyboardEvent) {
    if (e.key === "Escape" && moves[t.id]) { e.preventDefault(); return putBack(t.id); }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const by = e.key === "ArrowLeft" ? -1 : 1, s = now.spans[t.id];
    if (!open(t)) return setSaid(t.fixed ? `${t.title} is a fixed date.` : `${t.title} is finished.`);
    if (e.shiftKey || t.started) keep(t.id, finishAt(t, s.start, shift(s.end, by, calendar)));
    else keep(t.id, slideTo(t, shift(s.start, by, calendar)));
  }

  const row = new Map<string, { height: number; center: number }>();
  let bodyHeight = 0;
  for (const [i, task] of tasks.entries()) {
    const height = heights[i] || MIN_ROW;
    row.set(task.id, { height, center: bodyHeight + height / 2 });
    bodyHeight += height;
  }
  const hotId = drag?.id ?? picked;
  const links = tasks.flatMap((t) => t.dependsOn.filter((d) => now.spans[d]).map((d) => {
    const x1 = x(now.spans[d].end + 1), x2 = x(now.spans[t.id].start) + (t.fixed ? W / 2 - 14 : 0);
    const { center: y1, height } = row.get(d)!;
    const y2 = row.get(t.id)!.center;
    // Always the same five commands, so the browser can glide one route into the next.
    const roomy = x2 - x1 > 18;
    const a = roomy ? x2 - 11 : x1 + 7, c = roomy ? a : x2 - 10;
    const b = roomy ? (y1 + y2) / 2 : y1 + (y2 > y1 ? height / 2 : -height / 2);
    return { key: `${d}>${t.id}`, d: `M${x1} ${y1} H${a} V${b} H${c} V${y2} H${x2 - 2}`, hot: hotId === d || hotId === t.id };
  }));

  const shown = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const months = shown.filter((d, i) => i === 0 || new Date(d * 864e5).getUTCDate() === 1);
  const moved = new Map(diff.changed.map((c) => [c.id, c]));
  const focus = picked ? byId.get(picked) : undefined;

  return (
    <div className="gt" data-dragging={drag ? "" : undefined}>
      <div className="gt-top">
        <div className="gt-zoom" role="group" aria-label="Scale">
          {(Object.keys(DAY_WIDTH) as Zoom[]).map((z) => <button key={z} type="button" aria-pressed={zoom === z} onClick={() => setZoom(z)}>{z}</button>)}
        </div>
        <button type="button" className="btn sm" onClick={() => toToday(true)}><LocateFixed size={15} aria-hidden /> {demo ? "Brief deadline" : "Today"}</button>
        <span className="gt-legend small muted">
          <span><i data-k="agency" /> Agency</span><span><i data-k="client" /> Client</span><span><i data-k="done" /> Finished</span>
          <span><i data-k="original" /> Original finish</span>{tasks.some(t => t.agreed !== undefined) && <span><i data-k="agreed" /> Agreed revision</span>}{tasks.some(t => t.realistic !== undefined) && <span><i data-k="real" /> Realistic finish</span>}<span><i data-k="ghost" /> Forecast</span><span><i data-k="moved" /> What-if</span>
        </span>
        <button type="button" className="btn sm" disabled={!diff.changed.length} onClick={() => { onMoves({}); setSaid("Every bar is back on its forecast."); }}><RotateCcw size={15} aria-hidden /> Reset</button>
      </div>
      <p className="sr-only" id={`${uid}-help`}>Left and right arrows move a bar by one working day. With Shift they change its length. Escape puts it back.</p>

      <div className="gt-scroll" ref={scroller} style={{ "--w": `${W}px`, "--min-row": `${MIN_ROW}px` } as CSSProperties}>
        {/* The bars carry the full names for assistive tech, so this column is visual only. */}
        <div className="gt-names" aria-hidden>
          <div className="gt-corner">Task</div>
          {tasks.map((t) => (
            <div key={t.id} className="gt-name" data-picked={picked === t.id || undefined} onClick={() => document.getElementById(`${uid}-${t.id}`)?.focus()}>
              <i data-k={t.side} /><span title={t.title}><b>{t.title}</b><small>{t.workstream}</small></span>
              {t.actual !== undefined ? <Check size={14} /> : t.fixed ? <Flag size={14} /> : t.started ? <em>Started</em> : null}
            </div>
          ))}
        </div>
        <div className="gt-canvas" style={{ width }}>
          <div className="gt-head" aria-hidden>
            {months.map((d, i) => <span key={d} className="gt-month" style={{ left: x(d), width: ((months[i + 1] ?? last + 1) - d) * W }}><b>{MONTH.format(d * 864e5)}</b></span>)}
            {zoom === "Days" && shown.map((d) => (
              <span key={d} className="gt-day" data-off={!isWorking(d, calendar) || undefined} data-today={d === today || undefined} style={{ left: x(d) }}>
                <small>{"SMTWTFS"[weekday(d)]}</small>{new Date(d * 864e5).getUTCDate()}
              </span>
            ))}
            {zoom === "Weeks" && shown.filter((d) => weekday(d) === 1).map((d) => <span key={d} className="gt-week" style={{ left: x(d) }}>{short(d)}</span>)}
          </div>
          <div className="gt-body" style={{ height: bodyHeight }}>
            {shown.filter((d) => !isWorking(d, calendar)).map((d) => <i key={d} className="gt-off" style={{ left: x(d) }} aria-hidden />)}
            <i className="gt-today" style={{ left: x(today) + W / 2 }} aria-hidden />
            <svg className="gt-links" width={width} height={bodyHeight} aria-hidden>
              <defs>
                {[["m", undefined], ["h", "hot"]].map(([k, cls]) => (
                  <marker key={k} id={`${uid}-${k}`} viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path className={cls} d="M0 0 L7 4 L0 8 Z" /></marker>
                ))}
              </defs>
              {links.map((l) => <path key={l.key} className={l.hot ? "hot" : undefined} d={l.d} markerEnd={`url(#${uid}-${l.hot ? "h" : "m"})`} />)}
            </svg>
            <ol>
              {tasks.map((t, i) => {
                const s = now.spans[t.id], was = base.spans[t.id], change = moved.get(t.id);
                const kind = t.actual !== undefined ? "done" : t.fixed ? "fixed" : t.started ? "started" : "open";
                const size = (s.end - s.start + 1) * W;
                const real = t.realistic !== undefined ? `. Realistic finish ${long(t.realistic)}` : "", about = kind === "done" ? `finished ${long(s.end)}` : kind === "fixed" ? `fixed date, ${long(s.start)}` : `${long(s.start)} to ${long(s.end)}, ${days(s.days)}`;
                return (
                  <li key={t.id} style={{ height: row.get(t.id)!.height }} data-picked={picked === t.id || undefined}>
                    {t.original && <i className="gt-original" style={{ left: x(t.original.end + 1) }} title={`Original finish ${short(t.original.end)}`} aria-hidden />}
                    {t.agreed !== undefined && <i className="gt-original gt-agreed" style={{ left: x(t.agreed + 1) }} title={`Agreed finish ${short(t.agreed)}`} aria-hidden />}
                    {t.realistic !== undefined && <i className="gt-real" style={{ left: x(t.realistic + 1) }} title={`Realistic finish ${short(t.realistic)}`} aria-hidden />}
                    {change && <i className="gt-ghost" style={{ left: x(was.start), width: (was.end - was.start + 1) * W }} aria-hidden />}
                    <button
                      type="button" id={`${uid}-${t.id}`} className="gt-task" data-kind={kind} data-side={t.side}
                      data-moved={change ? "" : undefined} data-active={drag?.id === t.id || undefined} data-grab={canSlide(t) ? "" : undefined}
                      style={{ transform: `translateX(${kind === "fixed" ? x(s.start) + W / 2 - 14 : x(s.start)}px)`, width: kind === "fixed" ? 28 : size }}
                      aria-label={`${t.title}, ${t.side}: ${about}${change?.by ? `. What-if, ${days(Math.abs(change.by))} ${change.by > 0 ? "later" : "earlier"}` : ""}${real}`}
                      aria-describedby={open(t) ? `${uid}-help` : undefined}
                      onPointerDown={(e) => press(t, e)} onKeyDown={(e) => keys(t, e)} onFocus={() => setPicked(t.id)}
                    >
                      {kind === "fixed" ? <Flag size={13} aria-hidden /> : size > 58 && <span aria-hidden>{kind === "done" && <Check size={13} />}{s.days}d</span>}
                      {canSlide(t) && <i className="gt-edge start" data-edge="start" data-no-grab="" />}
                      {open(t) && <i className="gt-edge end" data-edge="end" data-no-grab="" />}
                    </button>
                    {hotId === t.id && (
                      <span className="gt-tip" data-below={i === 0 || undefined} style={{ transform: `translateX(${x(s.start)}px)` }} aria-hidden>
                        {kind === "fixed" ? long(s.start) : `${long(s.start)} → ${long(s.end)}`}
                        {!!change?.by && <b>{change.by > 0 ? "+" : "−"}{Math.abs(change.by)}</b>}
                        {s.heldBy && <em>waits for {byId.get(s.heldBy)!.title}</em>}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </div>

      <div className="gt-under">
        <section className="card" aria-labelledby={`${uid}-d`}>
          <h2 id={`${uid}-d`}>{focus ? focus.title : "Exact dates"}</h2>
          {!focus && <p className="muted small" style={{ margin: 0 }}>Select a bar to type its dates, or drag it on the chart.</p>}
          {focus && !open(focus) && (
            <p className="muted" style={{ margin: 0 }}>
              {focus.fixed ? `Fixed for ${long(focus.start)}. It doesn't move when the work before it slips.` : `Finished ${long(focus.actual!)}.${focus.original ? ` The original finish was ${long(focus.original.end)}.` : ""}`}
            </p>
          )}
          {focus && open(focus) && (
            <Fields
              key={focus.id} task={focus} span={now.spans[focus.id]} forecast={base.spans[focus.id].end} heldBy={byId.get(now.spans[focus.id].heldBy ?? "")?.title}
              minStart={soonest} minFinish={focus.started ? today : now.spans[focus.id].start}
              onStart={(d) => keep(focus.id, slideTo(focus, workingFrom(d, calendar)))}
              onFinish={(d) => keep(focus.id, finishAt(focus, now.spans[focus.id].start, workingFrom(d, calendar, -1)))}
              onPutBack={moves[focus.id] ? () => putBack(focus.id) : undefined}
            />
          )}
        </section>
        <section className="card" aria-labelledby={`${uid}-w`}>
          <h2 id={`${uid}-w`}>What would move</h2>
          {tasks.filter((t) => t.fixed).map((t) => <Readiness key={t.id} task={t} spare={slack(t, now.spans, calendar)} />)}
          {diff.changed.length === 0 ? <p className="muted small" style={{ margin: 0 }}>Nothing yet. Every bar is on its forecast.</p> : (
            <>
              <ul className="list gt-changes">
                {diff.changed.map((c) => (
                  <li key={c.id}>
                    <span>{byId.get(c.id)!.title}</span>
                    <span className="small muted">{short(c.before.end)} → <b>{short(c.after.end)}</b></span>
                    <span className={`badge ${c.by > 0 ? "red" : c.by < 0 ? "green" : ""}`}>{c.by === 0 ? "same finish" : `${c.by > 0 ? "+" : "−"}${Math.abs(c.by)}d`}</span>
                  </li>
                ))}
              </ul>
              <p className="small muted" style={{ margin: "10px 0 0" }}>Not affected: {diff.unchanged.map((id) => byId.get(id)!).filter(open).map((t) => t.title).join(", ") || "none"}.</p>
            </>
          )}
        </section>
      </div>
      <p className="sr-only" aria-live="polite">{said}</p>
    </div>
  );
}

function Readiness({ task, spare }: { task: GanttTask; spare: number | null }) {
  if (spare === null) return null;
  return (
    <p className={`alert ${spare < 0 ? "error" : spare < 2 ? "warn" : "ok"}`} style={{ margin: "0 0 10px" }}>
      <CalendarCheck2 size={18} aria-hidden style={{ flex: "none", marginTop: 2 }} />
      {spare < 0
        ? <span><strong>{task.title} would be missed by {days(-spare)}.</strong> The work before it isn&apos;t ready for {short(task.start)}.</span>
        : <span><strong>{task.title} is on track.</strong> Everything is ready {spare === 0 ? "the working day before" : `with ${days(spare)} to spare`}.</span>}
    </p>
  );
}

type FieldsProps = {
  task: GanttTask; span: Span; forecast: Day; heldBy?: string; minStart: Day; minFinish: Day;
  onStart: (d: Day) => void; onFinish: (d: Day) => void; onPutBack?: () => void;
};
function Fields({ task, span, forecast, heldBy, minStart, minFinish, onStart, onFinish, onPutBack }: FieldsProps) {
  // A date input reports half-typed years; wait for a real one.
  const real = (value: string) => value >= "2000-01-01";
  return (
    <div className="gt-fields">
      <label className="field">
        <span className="label">Start</span>
        <input className="input" type="date" disabled={task.started} min={toIso(minStart)} value={toIso(span.start)} onChange={(e) => real(e.target.value) && onStart(toDay(e.target.value))} />
      </label>
      <label className="field">
        <span className="label">Finish</span>
        <input className="input" type="date" min={toIso(minFinish)} value={toIso(span.end)} onChange={(e) => real(e.target.value) && onFinish(toDay(e.target.value))} />
      </label>
      <p className="small muted">
        {days(span.days)}. {task.original && <>Original finish {short(task.original.end)}. </>}Forecast {short(forecast)}.
        {task.started && ` Work began ${short(task.start)}, so only the finish can change.`}
        {heldBy && ` It can't start before ${heldBy} finishes.`}
      </p>
      {onPutBack && <button type="button" className="btn sm" onClick={onPutBack}>Put back</button>}
    </div>
  );
}
