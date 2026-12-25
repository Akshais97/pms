"use client";
// The Review & execute card (PMS_FEATURES_PLAN.md, F9 and F11). It shows what the server worked out, line by line, with
// the value before and after. Every line can be left out or changed, one button runs what is left, and one takes it back.
import Link from "next/link";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ArrowRight, BellRing, CalendarClock, CalendarPlus, Check, CircleDashed, ListPlus, MessageSquareText, Minus, RotateCcw, TriangleAlert, UserRound, Zap } from "lucide-react";
import { api, errMsg } from "@/lib/client/api";
import { isoToZoned, zonedToIso } from "@/lib/shared/zoned";
import type { Plan, Step } from "@/lib/server/services/operator/run";
import type { Edit } from "@/lib/server/services/operator/plan";
import "./operator.css";

gsap.registerPlugin(useGSAP);
export type { Plan };
const KIND = { status: ["Status", CircleDashed], assign: ["Hand over", UserRound], date: ["Date", CalendarClock], task: ["New task", ListPlus], note: ["Note", MessageSquareText], nudge: ["Reminder to the client", BellRing], reminder: ["Reminder for you", BellRing], meeting: ["Call", CalendarPlus] } as const;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const CALM = "(prefers-reduced-motion: no-preference)";

export function planLine(p: Plan) {
  const done = p.steps.filter((s) => s.status === "done").length, bad = p.steps.filter((s) => s.status === "failed").length, back = p.steps.filter((s) => s.status === "undone").length, stays = p.steps.filter((s) => s.status === "stays").length;
  if (p.status === "undone") return `${count(back, "change")} undone${stays ? `. ${count(stays, "change")} stayed as ${stays === 1 ? "it is" : "they are"}` : ""}.`;
  if (p.status === "proposed") return `Proposed ${p.steps.filter((s) => s.status === "ready").map((s) => `${KIND[s.kind][0].toLowerCase()}: ${s.title}`).join("; ") || "nothing that can be done"}.`;
  return `${count(done, "change")} made${bad ? `. ${count(bad, "change")} didn't go through` : ""}.`;
}

export function PlanCard({ start, onChange, onNavigate }: { start: Plan; onChange?: (p: Plan) => void; onNavigate: () => void }) {
  const qc = useQueryClient(), root = useRef<HTMLElement>(null);
  const [p, setP] = useState(start), [busy, setBusy] = useState<"run" | "undo" | null>(null), [error, setError] = useState<string | null>(null), [open, setOpen] = useState<number | null>(null);
  // An edit made just before pressing Execute has to arrive first.
  const latest = useRef(start), sending = useRef<Promise<unknown>>(Promise.resolve());
  const take = (n: Plan) => { latest.current = n; setP(n); onChange?.(n); };
  const live = p.status === "proposed", ready = p.steps.filter((s) => s.status === "ready"), asks = ready.filter((s) => s.edits.some((e) => e.needed)), ended = !live && p.status !== "running";

  useGSAP(() => {
    const m = gsap.matchMedia();
    m.add(CALM, () => { gsap.from(".op-step", { y: 12, opacity: 0, duration: 0.34, stagger: { each: 0.05, amount: Math.min(0.5, p.steps.length * 0.05) }, ease: "power3.out", clearProps: "transform,opacity" }); });
    return () => m.revert();
  }, { scope: root });
  useGSAP(() => {
    if (!ended) return;
    const m = gsap.matchMedia();
    m.add(CALM, () => {
      const marks = gsap.utils.toArray<HTMLElement>(".op-mark[data-s=done], .op-mark[data-s=undone]", root.current);
      if (marks.length) gsap.from(marks, { scale: 0.3, opacity: 0, duration: 0.32, stagger: { each: 0.07, amount: Math.min(0.6, marks.length * 0.07) }, ease: "back.out(2.4)", clearProps: "transform,opacity" });
    });
    return () => m.revert();
  }, { scope: root, dependencies: [p.status] });

  const patch = (json: object) => {
    setError(null);
    const go = sending.current.catch(() => {}).then(async () => { try { take(await api<Plan>(`/api/portal/operator/${p.id}`, { method: "PATCH", json })); } catch (e) { setError(errMsg(e)); throw e; } });
    sending.current = go;
    return go.then(() => true, () => false);
  };
  async function run(what: "run" | "undo") {
    if (busy) return;
    (document.activeElement as HTMLElement | null)?.blur();
    setBusy(what); setError(null); setOpen(null);
    try {
      await sending.current;
      take(await api<Plan>(`/api/portal/operator/${p.id}/${what}`, { method: "POST", json: what === "run" ? { seal: latest.current.seal } : {} }));
      void qc.invalidateQueries();
    } catch (e) { setError(errMsg(e)); await api<Plan>(`/api/portal/operator/${p.id}`).then(take, () => {}); }
    setBusy(null);
    requestAnimationFrame(() => root.current?.focus({ preventScroll: true }));
  }
  const can = p.steps.filter((s) => !s.blocked), cannot = p.steps.filter((s) => s.blocked);
  const line = (s: Step) => <Line key={s.n} s={s} live={live && !busy} running={busy === "run"} open={open === s.n} toggle={() => setOpen(open === s.n ? null : s.n)} patch={patch} onNavigate={onNavigate} />;
  return (
    <section ref={root} className="op" tabIndex={-1} aria-label="Review and execute" aria-busy={!!busy} data-status={p.status}
      onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && live && ready.length && !asks.length) { e.preventDefault(); void run("run"); } }}>
      <header><h3>{live ? "Review & execute" : p.status === "undone" ? "Undone" : p.status === "partly" ? "Partly done" : "Done"}</h3><span role="status">{live ? (ready.length ? count(ready.length, "change") : "Nothing to do") : planLine(p)}</span></header>
      <ol>{can.map(line)}</ol>
      {!!cannot.length && <details className="op-cannot" open={!can.length || cannot.length === 1}><summary>{count(cannot.length, "line")} can&apos;t be done</summary><ol>{cannot.map(line)}</ol></details>}
      {error && <p className="op-error" role="alert"><TriangleAlert size={16} aria-hidden /> {error}</p>}
      {live && <div className="op-go">
        <button type="button" className="op-run" disabled={!!busy || !ready.length || !!asks.length} onClick={() => void run("run")}><Zap size={17} aria-hidden /> {busy === "run" ? "Working…" : `Execute ${ready.length > 1 ? `all ${ready.length}` : ""}`.trim()}</button>
        <span>{asks.length ? <button type="button" className="op-change" onClick={() => { const field = root.current?.querySelector<HTMLElement>("[data-needed]"); field?.scrollIntoView({ block: "center" }); field?.querySelector<HTMLElement>("select, input, textarea, button")?.focus({ preventScroll: true }); }}>{`${count(asks.length, "line needs", "lines need")} an answer first`}</button> : ready.length ? "Nothing has changed yet" : "Ask for something else below"}</span>
      </div>}
      {p.undoable && <div className="op-go"><button type="button" className="op-undo" disabled={!!busy} onClick={() => void run("undo")}><RotateCcw size={16} aria-hidden /> {busy === "undo" ? "Putting it back…" : "Undo"}</button><span>Puts back what nobody has changed since</span></div>}
    </section>
  );
}

function Line({ s, live, running, open, toggle, patch, onNavigate }: { s: Step; live: boolean; running: boolean; open: boolean; toggle: () => void; patch: (json: object) => Promise<boolean>; onNavigate: () => void }) {
  // What still needs an answer is always open. The rest waits behind Change.
  const [keep, setKeep] = useState<boolean | null>(null); // Answers at once, before the server does.
  const [label, Icon] = KIND[s.kind], off = keep === null ? s.status === "skipped" : !keep, id = `op-${s.n}`, needed = s.edits.filter((e) => e.needed), edits = open ? s.edits : needed;
  return (
    <li className="op-step" data-s={off && s.status === "ready" ? "skipped" : s.status} data-child={s.parent !== null || undefined} data-running={(running && s.status === "ready") || undefined}>
      <span className="op-mark" data-s={s.status} aria-hidden>{s.status === "done" ? <Check size={15} strokeWidth={2.6} /> : s.status === "undone" ? <RotateCcw size={14} /> : s.status === "failed" ? <TriangleAlert size={15} /> : off ? <Minus size={15} /> : <Icon size={16} />}</span>
      <div className="op-body">
        <div className="op-top"><span className="op-kind">{label}{s.client && <> · {s.client}</>}</span>{s.tags.map((t) => <span key={t} className="op-tag">{t}</span>)}</div>
        <b>{s.link ? <Link href={s.link} onClick={onNavigate}>{s.title}</Link> : s.title}</b>
        {!s.blocked && <dl>{s.changes.map((c) => <div key={c.label}><dt>{c.label}</dt><dd>{c.before && <><s>{c.before}</s><ArrowRight size={14} aria-label="to" /></>}<span className="op-after" key={c.after}>{c.after}</span></dd></div>)}</dl>}
        {(s.blocked ?? s.why) && <p>{s.blocked ?? s.why}</p>}
        {s.error && <p className="op-error">{s.error}</p>}
        {live && !off && edits.length > 0 && <div className="op-edits" id={id}>{edits.map((e) => <Change key={`${e.field}:${e.value}`} e={e} zone={s.zone} send={(value) => patch({ n: s.n, field: e.field, value })} />)}</div>}
        {live && !off && s.edits.length > needed.length && <button type="button" className="op-change" aria-expanded={open} aria-controls={id} onClick={toggle}>{open ? "Close" : needed.length ? "Change the rest" : "Change"}</button>}
      </div>
      {live && !s.blocked && <label className="op-keep"><input type="checkbox" checked={keep ?? !off} onChange={(e) => { const on = e.target.checked; setKeep(on); void patch({ n: s.n, skip: !on }).finally(() => setKeep(null)); }} aria-label={`Include ${label.toLowerCase()}: ${s.title}`} /></label>}
    </li>
  );
}

function Change({ e, zone, send }: { e: Edit; zone: string; send: (v: string) => Promise<boolean> }) {
  const [v, setV] = useState(e.input === "date" ? isoToZoned(e.value, zone) : e.value), from = useRef(v), note = e.note && <small>{e.note}</small>;
  const commit = async () => { if (v === from.current) return; const value = e.input === "date" ? zonedToIso(v, zone) : v.trim(); if (!value) return; from.current = v; if (!(await send(value))) from.current = ""; };
  if (e.input === "choice" && (e.options?.length ?? 0) <= 3 && e.options!.length > 0 && !["people"].includes(e.field)) return (
    <fieldset className="op-field" data-needed={e.needed || undefined}><legend>{e.label}</legend>{note}<div className="op-picks">{e.options!.map((o) => <button key={o.value} type="button" aria-pressed={e.value === o.value} onClick={() => void send(o.value)}><b>{o.label}</b>{o.detail && <small>{o.detail}</small>}</button>)}</div></fieldset>
  );
  return (
    <label className="op-field" data-needed={e.needed || undefined}><span>{e.label}</span>{note}
      {e.input === "choice" ? <select value={e.value} onChange={(x) => void send(x.target.value)}><option value="" disabled>{e.options?.length ? "Choose" : "Nobody to choose"}</option>{e.options?.map((o) => <option key={o.value} value={o.value}>{o.label}{o.detail ? ` · ${o.detail}` : ""}</option>)}</select>
        : e.input === "date" ? <input type="datetime-local" value={v} onChange={(x) => setV(x.target.value)} onBlur={() => void commit()} onKeyDown={(k) => { if (k.key === "Enter" && !k.ctrlKey && !k.metaKey) { k.preventDefault(); void commit(); } }} />
          : <textarea rows={Math.min(5, Math.max(1, Math.ceil(v.length / 60)))} value={v} maxLength={2000} onChange={(x) => setV(x.target.value)} onBlur={() => void commit()} />}
    </label>
  );
}
