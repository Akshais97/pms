"use client";
// Copied from components/risk/RiskRadar.tsx (Client_Portal_Agent_Kit/workshop/components/risk) and adapted for the
// agency: one slice per client instead of one per kind of risk. Warnings start two working days ahead, so the rings
// run from "two days left" at the edge, over today, to the latest work in the centre. The look comes from components/risk/risk.css, unchanged. There is deliberately no score.
import { useId, useState, type CSSProperties } from "react";
import { CalendarClock, Flag, Gauge, Inbox, PackagePlus, Radar, RefreshCcwDot, Stamp, type LucideIcon } from "lucide-react";
import { KIND_LABEL, type Kind, type Signal } from "@/components/risk/risk";
import "@/components/risk/risk.css";

export const RISK_ICON: Record<Kind, LucideIcon> = { input: Inbox, target: Flag, deadline: CalendarClock, approval: Stamp, rounds: RefreshCcwDot, scope: PackagePlus, capacity: Gauge };
const NOW = 64, EDGE = 88;
const RINGS = [{ r: 33, label: "5d late" }, { r: NOW, label: "Today" }, { r: 76, label: "1 day" }, { r: EDGE, label: "2 days" }];
const SLICES = 8, BLIPS = 6;
export type RadarClient = { id: string; name: string; signals: Signal[] };

/** The clients worth drawing: the most urgent ones, kept in name order so a slice doesn't jump on a refresh. */
export function onRadar(clients: RadarClient[]) {
  const act = (c: RadarClient) => c.signals.filter((s) => s.level === "act").length;
  return [...clients].sort((a, b) => act(b) - act(a) || b.signals.length - a.signals.length || a.name.localeCompare(b.name)).slice(0, SLICES).sort((a, b) => a.name.localeCompare(b.name));
}

function reach({ days, level, late }: Signal) {
  // A count, such as revision rounds, has no date. It sits where a date of the same urgency would.
  const d = days ?? (level === "act" ? -2 : 1);
  if (late || d < 0) return Math.max(16, NOW - 5 + (d * (NOW - 33)) / 5);
  return Math.min(EDGE, NOW + d * 12);
}
const at = (angle: number, r: number) => { const a = ((angle - 90) * Math.PI) / 180; return { x: Math.cos(a) * r, y: Math.sin(a) * r }; };

type Blip = { s: Signal; client: string; angle: number; x: number; y: number };
/** Keeps blips apart inside their own slice. They move sideways first; late ones may also move a little in or out. */
function place(clients: RadarClient[]) {
  const slice = 360 / clients.length, GAP = 13;
  const placed: Blip[] = [];
  clients.forEach((c, n) => {
    for (const s of c.signals.slice(0, BLIPS)) {
      const own = reach(s), mid = (n + 0.5) * slice, inside = own < NOW;
      let best = { room: -1, angle: mid, ...at(mid, own) };
      for (const r of inside ? [own, own - 7, own + 7, own - 14, own + 14, 56, 44, 30, 18].filter((x) => x >= 14 && x < NOW - 4) : [own])
        for (let off = 0; off < slice / 2 - 5 && best.room < GAP; off += 3)
          for (const angle of [mid + off, mid - off]) {
            const p = at(angle, r), room = Math.min(GAP, ...placed.map((o) => Math.hypot(o.x - p.x, o.y - p.y)));
            if (room > best.room) best = { room, angle, ...p };
          }
      placed.push({ s, client: c.id, angle: best.angle, x: best.x, y: best.y });
    }
  });
  return placed;
}

export function ClientRadar({ clients, hot, onHot, picked, onPick, more }: {
  clients: RadarClient[]; hot: string | null; onHot: (client: string | null) => void;
  picked: string | null; onPick: (client: string, signal?: string) => void;
  /** Clients that are only in the list. */ more: number;
}) {
  const [scan, setScan] = useState(0);
  const uid = useId();
  const slice = 360 / clients.length, blips = place(clients);
  const short = (name: string) => { const most = Math.max(9, Math.round(150 / clients.length)); return name.length > most ? `${name.slice(0, most - 1).trimEnd()}…` : name; };
  return (
    <section className="ag-panel rr-screen at-radar" aria-label="Client radar">
      <div className="rr-face">
        <svg viewBox="-118 -118 236 236" aria-hidden>
          {clients.map((c, i) => {
            const a = at(i * slice, 98), b = at((i + 1) * slice, 98);
            return <path key={c.id} className="at-slice" data-on={hot === c.id || picked === c.id || undefined} d={`M0 0 L${a.x} ${a.y} A98 98 0 ${slice > 180 ? 1 : 0} 1 ${b.x} ${b.y} Z`} onPointerEnter={() => onHot(c.id)} onPointerLeave={() => onHot(null)} onClick={() => onPick(c.id)} />;
          })}
          {RINGS.map((r) => <circle key={r.r} r={r.r} />)}
          <circle r={NOW} className="rr-now" />
          {clients.map((c, i) => { const a = at(i * slice, 12), b = at(i * slice, 98); return <line key={c.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />; })}
          {clients.map((c, i) => {
            const mid = i * slice + slice / 2, low = mid > 90 && mid < 270, r = low ? 108 : 102, from = at(i * slice + (low ? slice : 0), r), to = at(i * slice + (low ? 0 : slice), r);
            return <g key={c.id} className="at-name" data-on={hot === c.id || picked === c.id || undefined}><path id={`${uid}-${c.id}`} className="rr-arc" d={`M${from.x} ${from.y} A${r} ${r} 0 0 ${low ? 0 : 1} ${to.x} ${to.y}`} /><text><textPath href={`#${uid}-${c.id}`} startOffset="50%">{short(c.name)}</textPath></text></g>;
          })}
          {RINGS.map((r) => <text key={r.label} className="rr-ring" y={1.7 - r.r}>{r.label}</text>)}
        </svg>
        <span className="rr-beam" key={scan} aria-hidden />
        {blips.map(({ s, client, angle, x, y }) => {
          const Icon = RISK_ICON[s.kind], name = clients.find((c) => c.id === client)!.name;
          return (
            <button
              key={`${scan}${client}${s.id}`} type="button" className="rr-blip" data-level={s.level} data-hot={hot === client || undefined}
              style={{ left: `${50 + (x / 236) * 100}%`, top: `${50 + (y / 236) * 100}%`, "--hit": `${((angle / 360) * 2.6).toFixed(2)}s` } as CSSProperties}
              aria-label={`${name}: ${s.title}, ${KIND_LABEL[s.kind]}, ${s.timing}. Show the evidence`} title={`${name}\n${s.title}: ${s.timing}`}
              onClick={() => onPick(client, s.id)} onPointerEnter={() => onHot(client)} onPointerLeave={() => onHot(null)} onFocus={() => onHot(client)} onBlur={() => onHot(null)}
            ><Icon strokeWidth={2} aria-hidden /></button>
          );
        })}
      </div>
      <div className="rr-foot">
        <p className="ag-meta">The pink ring is today. A blip moves inwards as its date gets closer, and further in the later it is. Red is late or past a limit.{more > 0 && ` ${more} calmer ${more === 1 ? "client is" : "clients are"} only in the list.`}</p>
        <button type="button" className="btn sm" onClick={() => setScan(scan + 1)}><Radar size={15} aria-hidden /> Scan again</button>
      </div>
    </section>
  );
}
