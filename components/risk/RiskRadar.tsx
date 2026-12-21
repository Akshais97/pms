"use client";
// Adapted from Client_Portal_Agent_Kit/workshop/components/risk/RiskRadar.tsx.
// Project risk radar (Features.md). The centre is today: the nearer a blip, the less time is left. Each slice is one
// kind of risk. One sweep finds the blips, then it rests. Every blip is also a row with its evidence and one action.
// Rules: components/risk/risk.ts. There is deliberately no score (TRD section 7).
import { useId, useState, type CSSProperties } from "react";
import Link from "next/link";
import { ArrowRight, CalendarClock, Flag, Gauge, Inbox, PackagePlus, Radar, RefreshCcwDot, Stamp, type LucideIcon } from "lucide-react";
import { motionOk } from "@/lib/motion";
import { KIND_LABEL, KINDS, type Kind, type Signal } from "./risk";
import "./risk.css";

const ICON: Record<Kind, LucideIcon> = { input: Inbox, target: Flag, deadline: CalendarClock, approval: Stamp, rounds: RefreshCcwDot, scope: PackagePlus, capacity: Gauge };
const RINGS = [{ days: 0, r: 32, label: "Today" }, { days: 2, r: 52, label: "2 days" }, { days: 5, r: 72, label: "5 days" }, { days: 10, r: 92, label: "10 days" }];

/** Working days left → distance from the centre, 0 to 100. Counts sit where a date of the same urgency would. */
function reach({ days, level, late }: Signal) {
  const d = days ?? (level === "act" ? -1 : 2);
  if (late || d < 0) return Math.max(8, 26 + d * 2);
  const i = RINGS.findIndex((r) => d <= r.days);
  if (i < 0) return 97;
  if (i === 0) return RINGS[0].r;
  const a = RINGS[i - 1], b = RINGS[i];
  return a.r + ((d - a.days) / (b.days - a.days)) * (b.r - a.r);
}
const at = (angle: number, r: number) => { const a = ((angle - 90) * Math.PI) / 180; return { x: Math.cos(a) * r, y: Math.sin(a) * r }; };
/** Keeps blips apart inside their slice. Distance is the message, so a dated one only moves sideways. Everything in
 *  the centre is already late, so there it may also move in or out. */
function place(signals: Signal[], kinds: Kind[]) {
  const slice = 360 / kinds.length, GAP = 15;
  const placed: { s: Signal; angle: number; x: number; y: number }[] = [];
  for (const s of signals) {
    const own = reach(s), mid = (kinds.indexOf(s.kind) + 0.5) * slice, inside = own < RINGS[0].r - 1;
    let best = { room: -1, angle: mid, ...at(mid, own) };
    for (const r of inside ? [own, 25, 18, 10] : [own])
      for (let off = 0; off < slice / 2 - 5 && best.room < GAP; off += 3)
        for (const angle of [mid + off, mid - off]) {
          const p = at(angle, r), room = Math.min(GAP, ...placed.map((o) => Math.hypot(o.x - p.x, o.y - p.y)));
          if (room > best.room) best = { room, angle, ...p };
        }
    placed.push({ s, angle: best.angle, x: best.x, y: best.y });
  }
  return placed;
}

export function RiskRadar({ signals, capacity }: { signals: Signal[]; capacity: boolean }) {
  const [scan, setScan] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [hot, setHot] = useState<string | null>(null);
  const uid = useId();
  const kinds = KINDS.filter((k) => k !== "capacity" || capacity), slice = 360 / kinds.length;
  const act = signals.filter((s) => s.level === "act").length, watch = signals.length - act;
  const blips = place(signals, kinds);
  /** A blip leads to its evidence, and so does the keyboard focus. */
  function open(id: string) {
    setPicked(id);
    const row = document.getElementById(`${uid}-${id}`);
    row?.querySelector("button")?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest", behavior: motionOk() ? "smooth" : "auto" });
  }

  return (
    <div className="rr">
      <section className="card rr-screen" aria-label="Radar">
        <div className="rr-face" data-hot={hot ?? picked ?? undefined}>
          <svg viewBox="-118 -118 236 236" aria-hidden>
            {RINGS.map((r) => <circle key={r.r} r={r.r} />)}
            <circle r={RINGS[0].r} className="rr-now" />
            {kinds.map((k, i) => { const a = at(i * slice, RINGS[0].r), b = at(i * slice, 98); return <line key={k} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />; })}
            {kinds.map((k, i) => {
              const mid = i * slice + slice / 2, low = mid > 90 && mid < 270, from = at(i * slice + (low ? slice : 0), low ? 108 : 102), to = at(i * slice + (low ? 0 : slice), low ? 108 : 102);
              return <g key={k}><path id={`${uid}-${k}`} className="rr-arc" d={`M${from.x} ${from.y} A${low ? 108 : 102} ${low ? 108 : 102} 0 0 ${low ? 0 : 1} ${to.x} ${to.y}`} /><text><textPath href={`#${uid}-${k}`} startOffset="50%">{KIND_LABEL[k]}</textPath></text></g>;
            })}
            {RINGS.map((r) => <text key={r.label} className="rr-ring" y={1.7 - r.r}>{r.label}</text>)}
            {blips.filter((b) => b.s.id === (hot ?? picked)).map((b) => <line key={b.s.id} className="rr-lead" x2={b.x} y2={b.y} />)}
          </svg>
          <span className="rr-beam" key={scan} aria-hidden />
          {blips.map(({ s, angle, x, y }) => {
            const Icon = ICON[s.kind];
            return (
              <button
                key={`${scan}${s.id}`} type="button" className="rr-blip" data-level={s.level} data-hot={(hot ?? picked) === s.id || undefined}
                style={{ left: `${50 + (x / 236) * 100}%`, top: `${50 + (y / 236) * 100}%`, "--hit": `${((angle / 360) * 2.6).toFixed(2)}s` } as CSSProperties}
                aria-label={`${s.title}, ${KIND_LABEL[s.kind]}, ${s.timing}. Show the evidence`} title={`${s.title}: ${s.timing}`}
                onClick={() => open(s.id)} onPointerEnter={() => setHot(s.id)} onPointerLeave={() => setHot(null)} onFocus={() => setHot(s.id)} onBlur={() => setHot(null)}
              ><Icon strokeWidth={2} aria-hidden /></button>
            );
          })}
        </div>
        <div className="rr-foot">
          <p className="small muted">The centre is today. Dates move inwards as they get closer. Counts, such as revision rounds, have no date; they sit at the distance that fits how urgent they are.</p>
          <button type="button" className="btn sm" onClick={() => setScan(scan + 1)}><Radar size={15} aria-hidden /> Scan again</button>
        </div>
      </section>
      <section className="card rr-list" aria-labelledby={`${uid}-h`}>
        <div className="spread"><h2 id={`${uid}-h`}>{signals.length ? `${act} to act on, ${watch} to watch` : "Nothing is at risk"}</h2></div>
        {!signals.length && <p className="muted" style={{ margin: 0 }}>No late inputs, close deadlines, waiting approvals, long revision rounds or extra scope right now.</p>}
        <ol>
          {signals.map((s) => {
            const on = picked === s.id, Icon = ICON[s.kind];
            return (
              <li key={s.id} id={`${uid}-${s.id}`} data-level={s.level} data-on={on || undefined} onPointerEnter={() => setHot(s.id)} onPointerLeave={() => setHot(null)}>
                <button type="button" aria-expanded={on} onClick={() => setPicked(on ? null : s.id)}>
                  <span className="rr-dot"><Icon size={14} strokeWidth={2} aria-hidden /></span>
                  <span><b>{s.title}</b><small>{KIND_LABEL[s.kind]} · {s.timing}</small></span>
                  <em className={`badge ${s.level === "act" ? "red" : "warn"}`}>{s.level === "act" ? "Act now" : "Watch"}</em>
                </button>
                <div className="rr-more" inert={!on}>
                  <div>
                    <ul>{s.evidence.map((e) => <li key={e}>{e}</li>)}</ul>
                    <p><strong>{s.owner === "client" ? "Client" : "Agency"}:</strong> {s.action} {s.href && <Link href={s.href}>Open <ArrowRight size={13} aria-hidden /></Link>}</p>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
