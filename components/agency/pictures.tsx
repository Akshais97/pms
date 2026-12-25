"use client";
// Small pictures the agency screens share: the brief review ring and input marks, the two-week deadline line, the
// report grid, delay bars and the working week. Each one repeats its figures in words.
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Check, FilePenLine, Image as ImageIcon, Plus } from "lucide-react";
import { duration } from "@/lib/shared/agency";
import { FIELD_LABELS, MONTHLY_REQUIRED, ONE_OFF_REQUIRED } from "@/lib/shared/brief";
import { short, toDay, toIso, weekday } from "@/components/gantt/schedule";
import { localDay } from "@/lib/shared/campaign-plan";
import { monthName } from "./ui";
import "./tools.css";

/** Working time left of the agency's own review limit. */
export function ReviewRing({ left, limit }: { left: number; limit: number }) {
  const R = 9, round = 2 * Math.PI * R, share = Math.max(0, Math.min(1, left / limit));
  return (
    <span className="at-ring" data-over={left <= 0 || undefined}>
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden><circle cx="12" cy="12" r={R} /><circle cx="12" cy="12" r={R} transform="rotate(-90 12 12)" strokeDasharray={`${(left <= 0 ? 1 : share) * round} ${round}`} /></svg>
      {left > 0 ? <span><b>{duration(left)}</b> of {duration(limit)} left</span> : <span><b>{left < 0 ? `${duration(-left)} over` : "No working time left"}</b></span>}
    </span>
  );
}

/** Which required inputs have arrived. `missing` is null until the client sends something. */
export function Inputs({ kind, missing }: { kind: string; missing: string[] | null }) {
  const all: readonly string[] = kind === "monthly" ? MONTHLY_REQUIRED : ONE_OFF_REQUIRED;
  if (!missing) return <span className="ag-meta">Nothing sent yet</span>;
  const gone = all.filter((k) => missing.includes(k)), other = missing.filter((k) => !all.includes(k));
  const names = [...gone, ...other].map((k) => FIELD_LABELS[k] ?? k);
  return (
    <span className="at-inputs">
      <span aria-hidden>{all.map((k) => <i key={k} data-got={!gone.includes(k) || undefined} />)}</span>
      <span className="ag-meta">{names.length ? `Missing: ${names.join(", ")}` : `All ${all.length} inputs are in`}</span>
    </span>
  );
}

/** A creative's preview, shown whole. If the picture can't load, the card keeps its shape and still opens. */
export function Cover({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="at-cover" data-empty><ImageIcon size={20} strokeWidth={1.6} aria-hidden /></span>;
  // The client's own artwork, served through the access-checked download route.
  // eslint-disable-next-line @next/next/no-img-element
  return <span className="at-cover"><img src={src} alt="" loading="lazy" onError={() => setFailed(true)} /></span>;
}

const LONG_DAY = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
/** Deadlines over two weeks. Pressing a day filters the list below it; pressing it again shows everything. */
export function DayLine({ due, today, picked, pick }: { due: number[]; today: number; picked: string | null; pick: (day: string | null) => void }) {
  const late = due.filter((d) => d < today).length;
  const days = [{ id: "late", n: late, top: "Late", label: "" }, ...Array.from({ length: 14 }, (_, i) => today + i).map((d) => ({ id: toIso(d), n: due.filter((x) => x === d).length, top: d === today ? "Today" : "SMTWTFS"[weekday(d)], label: String(new Date(d * 864e5).getUTCDate()) }))];
  const most = Math.max(1, ...days.map((d) => d.n));
  return (
    <div className="at-days" role="group" aria-label="Deadlines in the next two weeks">
      {days.map((d) => (
        <button key={d.id} type="button" disabled={!d.n && picked !== d.id} aria-pressed={picked === d.id} data-late={d.id === "late" || undefined} data-off={d.id !== "late" && [0, 6].includes(weekday(toDay(d.id))) || undefined}
          aria-label={`${d.id === "late" ? "Overdue" : LONG_DAY.format(toDay(d.id) * 864e5)}: ${d.n} due`} onClick={() => pick(picked === d.id ? null : d.id)}>
          <span className="at-bar">{d.n > 0 && <><b>{d.n}</b><i style={{ height: Math.max(4, (d.n / most) * 44) }} /></>}</span>
          <span className="at-day"><small>{d.top}</small>{d.label}</span>
        </button>
      ))}
    </div>
  );
}
export const dayOf = (iso: string, tz: string) => localDay(new Date(iso).toISOString(), tz);
export const dayName = (id: string) => (id === "late" ? "Overdue" : short(toDay(id)));

type Row = { id: string; name: string; isPM: boolean };
type Report = { id: string; account_id: string; period: string; title: string };
/** Clients by the last six months. A missing month starts that client's report. */
export function ReportGrid({ clients, drafts, published, today, open, start }: { clients: Row[]; drafts: Report[]; published: Report[]; today: string; open: (draft: string) => void; start: (client: string, period: string) => void }) {
  const [y, m] = today.split("-").map(Number);
  const months = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(y, m - 6 + i, 1)).toISOString().slice(0, 7));
  const wrap = useRef<HTMLDivElement>(null);
  // On a phone the newest month matters most, so the grid starts scrolled to it.
  useEffect(() => { const el = wrap.current; if (el) el.scrollLeft = el.scrollWidth; }, []);
  return (
    <div className="at-grid-wrap" ref={wrap}><table className="at-grid">
      <thead><tr><th scope="col">Client</th>{months.map((p) => <th key={p} scope="col">{monthName(p).split(" ").map((w, i) => (i ? <small key={w}>{w}</small> : w.slice(0, 3)))}</th>)}</tr></thead>
      <tbody>{clients.map((c) => (
        <tr key={c.id}><th scope="row">{c.name}</th>{months.map((p) => {
          const out = published.find((r) => r.account_id === c.id && r.period === p), draft = drafts.find((r) => r.account_id === c.id && r.period === p), what = `${c.name}, ${monthName(p)}`;
          return <td key={p}>{draft && c.isPM ? <button type="button" data-state="draft" aria-label={`${what}: draft. Open`} onClick={() => open(draft.id)}><FilePenLine size={16} aria-hidden /><span>Draft</span></button>
            : out ? <Link href={`/w/${c.id}/reports#published`} data-state="out" aria-label={`${what}: published. Open`}><Check size={16} aria-hidden /><span>Published</span></Link>
              : c.isPM ? <button type="button" data-state="none" aria-label={`${what}: nothing yet. Start the report`} onClick={() => start(c.id, p)}><Plus size={16} aria-hidden /><span>Start</span></button>
                : <span data-state="none">{draft ? "Draft" : "None"}</span>}</td>;
        })}</tr>
      ))}</tbody>
    </table></div>
  );
}

const lost = (m: number) => (m > 0 && m < 30 ? "under 1 h" : `${Math.round(m / 60)} h`);
type Side = "client" | "agency" | "external";
/** Working time lost, the client's to the left of the line and the agency's to the right. */
export function DelayBars({ rows }: { rows: { id: string; name: string; minutes: Record<Side, number> | null; delays: Record<Side, number> }[] }) {
  const top = Math.max(1, ...rows.flatMap((r) => (r.minutes ? [r.minutes.client, r.minutes.agency] : [])));
  const bar = (r: (typeof rows)[number], side: "client" | "agency") => {
    const m = r.minutes![side], n = r.delays[side];
    return <span className="at-half" data-half={side}>{m > 0 && <i data-side={side} style={{ "--share": m / top } as CSSProperties} />}<b className="num">{m > 0 ? lost(m) : "None"}<span className="sr-only"> lost by the {side}, {n} {n === 1 ? "delay" : "delays"}</span></b></span>;
  };
  return (
    <div className="at-butterfly">
      <p className="at-bf-head" aria-hidden><span /><span><i data-side="client" /> Client</span><span>Agency <i data-side="agency" /></span></p>
      <ul>{rows.map((r) => (
        <li key={r.id}>
          <span className="at-bf-name">{r.minutes ? <Link href={`/agency/schedule?client=${r.id}&view=delays`}>{r.name}</Link> : <strong>{r.name}</strong>}{r.minutes && r.minutes.external > 0 && <small>Someone else: {lost(r.minutes.external)}</small>}</span>
          {r.minutes ? <>{bar(r, "client")}{bar(r, "agency")}</> : <span className="at-bf-none ag-meta">No working calendar, so lost time can’t be measured. <Link href={`/agency/admin?client=${r.id}`}>Set it</Link></span>}
        </li>
      ))}</ul>
    </div>
  );
}

const NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export function Week({ days, open, close }: { days: number[]; open?: string; close?: string }) {
  if (!days.length || !open) return <span className="ag-late">Not set</span>;
  return <span className="at-weekdays"><span aria-hidden>{NAMES.map((n, i) => <i key={n} data-on={days.includes(i + 1) || undefined}>{n[0]}</i>)}</span><span className="sr-only">{days.map((n) => NAMES[n - 1]).join(", ")}, </span><small>{open} to {close}</small></span>;
}
