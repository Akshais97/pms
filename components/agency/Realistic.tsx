"use client";
// Realistic finish (PMS_FEATURES_PLAN.md, F5): a hollow marker beside the official date, and the sum behind it. Each
// past item is a switch. Leaving one out replays the sum on the server and the date moves; nothing is saved.
import Link from "next/link";
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRight, CornerDownRight, Ghost, RotateCcw } from "lucide-react";
import { api } from "@/lib/client/api";
import type { Reply } from "@/lib/shared/json";
import type { realisticView, revisionOutlook } from "@/lib/server/services/agency/realistic";
import { ErrorState, Loading, When } from "@/components/ui";
import { Drawer, Field, Problem, useSave } from "./ui";
import "./realistic.css";

export type RealisticData = Reply<typeof realisticView>;
type Rate = RealisticData["rates"][number];
const load = (client: string, skip?: string[]) => api<RealisticData>(`/api/portal/agency/realistic?client=${client}${skip ? `&skip=${skip.join(",")}` : ""}`);
export const useRealistic = (client?: string) => useQuery({ queryKey: ["agency", "realistic", client], enabled: !!client, staleTime: 60_000, queryFn: () => load(client!) });

const one = (n: number) => String(Math.round(n * 10) / 10);
const span = (m: number, day: number) => (m < day * 0.75 ? `${one(m / 60)} h` : `${one(m / day)} ${one(m / day) === "1" ? "day" : "days"}`);
const local = (iso: string, tz: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: tz });
/** Worth showing only when history lands on another day than the date people have. */
export const differs = (finish: string | undefined, official: string | null, tz: string) => !!finish && (!official || local(finish, tz) !== local(official, tz));

/** "Realistic 14 Jan", opening the sum. */
export function GhostDate({ finish, tz, onOpen, name }: { finish: string; tz: string; onOpen: () => void; name: string }) {
  return <button type="button" className="rl-ghost" onClick={onOpen} aria-label={`Realistic finish for ${name}: ${new Date(finish).toLocaleDateString("en-GB", { timeZone: tz, day: "numeric", month: "long" })}. Show the history`}><Ghost size={13} aria-hidden /><When at={finish} tz={tz} dateOnly /></button>;
}

const said = (r: Rate, client: string, day: number) => {
  const used = r.samples.filter((s) => s.used).length, from = r.basis === "client" || r.kind !== "ratio" ? `the last ${used} for ${client}` : `the last ${used} across clients, because ${client} has fewer than three`;
  return r.average === null ? "Everything is left out, so there is nothing to learn from." : r.kind === "ratio" ? `They take ${one(r.average)} times as long as planned, from ${from}.` : r.kind === "late" ? (r.average < 15 ? `Usually on time, from ${from}.` : `Usually ${span(r.average, day)} late, from ${from}.`) : `Usually after ${span(r.average, day)}, from ${from}.`;
};

export function RealisticMath({ client, taskId, tasks, tz, onClose }: { client: { id: string; name: string }; taskId: string; /** Every open task's name and official date. */ tasks: { id: string; title: string; client: string | null }[]; tz: string; onClose: () => void }) {
  const [id, setId] = useState(taskId), [skip, setSkip] = useState<string[] | undefined>(undefined);
  const q = useQuery({ queryKey: ["agency", "realistic", client.id, ...(skip ? [skip.join()] : [])], placeholderData: keepPreviousData, staleTime: 60_000, queryFn: () => load(client.id, skip) });
  const base = useRealistic(client.id), d = q.data, day = d?.day ?? 480, task = tasks.find((t) => t.id === id);
  const now = d?.tasks.find((t) => t.id === id), was = base.data?.tasks.find((t) => t.id === id);
  // Left out down to nothing, the rule still shows, so items can be put back.
  const rate = d?.rates.find((r) => r.key === (now?.rate ?? was?.rate));
  const toggle = (s: string) => setSkip(rate!.samples.filter((x) => (x.id === s ? x.used : !x.used)).map((x) => x.id));
  const top = rate ? Math.max(...rate.samples.map((s) => Math.min(s.value, (rate.average ?? s.value) * 3)), rate.kind === "ratio" ? 1.2 : 1) : 1, pct = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  const finish = now?.finish ?? task?.client;
  return (
    <Drawer title="Why this date?" eyebrow={task?.title ?? "Realistic finish"} onClose={onClose}>
      {q.isLoading ? <Loading lines={5} /> : q.isError && !d ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="rl" aria-busy={q.isFetching}>
          <div className="rl-dates">
            <div><small>Official</small><strong>{task?.client ? <When at={task.client} tz={tz} dateOnly /> : "No date"}</strong></div>
            <ArrowRight size={18} aria-hidden />
            <div data-real aria-live="polite"><small><Ghost size={13} aria-hidden /> Realistic</small><strong key={finish ?? ""}>{finish ? <When at={finish} tz={tz} dateOnly /> : "No date"}</strong></div>
          </div>
          {now?.after && (() => { const prior = tasks.find((t) => t.title === now.after), knows = prior && d?.tasks.some((t) => t.id === prior.id); return (
            <p className="rl-after"><CornerDownRight size={15} aria-hidden /><span>Starts when <b>{now.after}</b> ends, <When at={now.start} tz={tz} dateOnly />.</span>{knows && <button type="button" className="ag-link" onClick={() => { setId(prior.id); setSkip(undefined); }}>Why then?</button>}</p>
          ); })()}
          {rate && now && now.minutes !== null && now.planned !== null && (
            <div className="rl-sum" data-who={rate.kind === "ratio" ? "agency" : "client"}>
              {rate.kind === "late" ? <><span><small>Asked for</small><b>{task?.client ? <When at={task.client} tz={tz} dateOnly /> : "no date"}</b></span><i>+</i><span data-hot><small>Usually late by</small><b>{span(now.minutes, day)}</b></span></>
                : rate.kind === "response" ? <><span><small>Planned wait</small><b>{span(now.planned, day)}</b></span><i>→</i><span data-hot><small>Usual wait</small><b>{span(now.minutes, day)}</b></span></>
                : <><span><small>Planned</small><b>{span(now.planned, day)}</b></span><i>×</i><span data-hot><small>Usually</small><b>{one(rate.average ?? 1)}</b></span><i>=</i><span><small>Likely</small><b>{span(now.minutes, day)}</b></span></>}
            </div>
          )}
          {rate ? (
            <section aria-labelledby="rl-h">
              <h3 id="rl-h">{rate.label}</h3>
              <p className="ag-meta">{said(rate, client.name, day)} Press one to leave it out.</p>
              <ul className="rl-past" data-who={rate.kind === "ratio" ? "agency" : "client"} style={{ "--avg": pct(rate.average ?? 0) } as React.CSSProperties}>
                {rate.samples.map((s) => (
                  <li key={s.id}><button type="button" role="switch" aria-checked={s.used} onClick={() => toggle(s.id)}>
                    <span className="rl-name"><b>{s.title}</b><small>{[s.client, new Date(s.at).toLocaleDateString("en-GB", { timeZone: tz, day: "numeric", month: "short" })].filter(Boolean).join(" · ")}</small></span>
                    <span className="rl-bar" aria-hidden><i style={{ width: pct(s.value) }} />{rate.kind === "ratio" && <u style={{ left: pct(1) }} />}{rate.average !== null && <em />}</span>
                    <span className="rl-value">{rate.kind === "ratio" ? <>{one(s.value)}×<small>{span(s.took, day)} of {span(s.planned ?? 0, day)}</small></> : s.value < 1 ? (rate.kind === "late" ? "on time" : "at once") : span(s.value, day)}</span>
                  </button></li>
                ))}
              </ul>
              <div className="ag-legend">{rate.kind === "ratio" && <span><i className="rl-k" data-k="plan" /> As planned</span>}{rate.average !== null && <span><i className="rl-k" data-k="avg" /> Average</span>}</div>
              {skip && <button type="button" className="btn sm" onClick={() => setSkip(undefined)}><RotateCcw size={14} aria-hidden /> Start again</button>}
            </section>
          ) : <p className="ag-meta">{now ? "Only the work before this one changes its date." : "There isn’t enough finished work yet to correct this date."}</p>}
          <p className="ag-meta">{rate ? "Days are working days, so weekends and holidays are skipped. " : ""}Only the agency sees this. The official date stays as it is.</p>
        </div>
      )}
    </Drawer>
  );
}

/** Revision rounds against the ones the price covers, three weeks ahead (F10). */
export function RevisionOutlook({ client }: { client?: string }) {
  const q = useQuery({ queryKey: ["agency", "revisions", client ?? "all"], queryFn: () => api<Reply<typeof revisionOutlook>>(`/api/portal/agency/revisions${client ? `?client=${client}` : ""}`), refetchInterval: 300_000 });
  const [picked, setPicked] = useState<string | null>(null);
  const rows = [...(q.data?.clients ?? [])].sort((a, b) => (b.minutes ?? -1) - (a.minutes ?? -1)), c = rows.find((x) => x.id === picked) ?? rows[0];
  if (q.isError) return <section className="ag-panel"><h2>Revisions ahead</h2><ErrorState error={q.error} onRetry={() => q.refetch()} /></section>;
  if (!c) return null;
  const top = Math.max(60, ...c.weeks.map((w) => w.minutes ?? 0)), most = Math.max(1, ...c.past.map((p) => p.rounds));
  return (
    <section className="ag-panel rl-out" aria-labelledby="rl-o">
      <h2 id="rl-o">Revisions ahead{rows.length > 1 && <label className="ag-filter"><span>Client</span><select value={c.id} onChange={(e) => setPicked(e.target.value)}>{rows.map((r) => <option key={r.id} value={r.id}>{r.name}{r.minutes ? ` (${one(r.minutes / 60)} h over)` : ""}</option>)}</select></label>}</h2>
      <div className="rl-grid">
        <div>
          <p className="rl-big">{c.minutes === null ? <>Not known yet</> : c.minutes ? <><b>{one(c.minutes / 60)} h</b> over the price</> : <>Within the price</>}</p>
          <p className="ag-meta">{c.minutes === null
            ? c.average === null ? `Needs three approved creatives from ${c.name}. There ${c.past.length === 1 ? "is" : "are"} ${c.past.length || "none"} so far.` : c.included === null ? "Set how many rounds the price covers to see the time at risk." : "Needs three finished revisions to know how long one takes."
            : `${c.upcoming} ${c.upcoming === 1 ? "creative is" : "creatives are"} due in the next three weeks${c.minutes && c.planned ? `, so revisions could add ${Math.round((c.minutes / c.planned) * 100)}% to their planned time` : ""}.`}</p>
          <dl className="ag-facts"><div><dt>Rounds they usually take</dt><dd>{c.average === null ? "Not known yet" : one(c.average)}</dd></div><div><dt>One round takes</dt><dd>{c.perRound === null ? "Not known yet" : `${one(c.perRound / 60)} h`}</dd></div></dl>
          <Covered key={c.id} id={c.id} value={c.included} />
        </div>
        <div>
          {c.minutes !== null && <ol className="rl-weeks" aria-label="Hours over the price by week">{c.weeks.map((w) => <li key={w.n}><b>{one((w.minutes ?? 0) / 60)} h</b><span aria-hidden><i style={{ height: `${((w.minutes ?? 0) / top) * 100}%` }} /></span><small>{["Next 7 days", "Week 2", "Week 3"][w.n]}<br />{w.items} {w.items === 1 ? "creative" : "creatives"}</small></li>)}</ol>}
          {c.past.length > 0 && <details className="ag-more"><summary>Past creatives ({c.past.length})</summary><ul className="rl-past" data-flat>{c.past.map((p) => <li key={p.id}><div><Link className="rl-name" href={`/agency/production?client=${c.id}&creative=${p.id}`}><b>{p.title}</b></Link><span className="rl-bar" aria-hidden><i style={{ width: `${(p.rounds / most) * 100}%` }} /></span><span className="rl-value">{p.rounds} {p.rounds === 1 ? "round" : "rounds"}</span></div></li>)}</ul></details>}
        </div>
      </div>
    </section>
  );
}

function Covered({ id, value }: { id: string; value: number | null }) {
  const { save, busy, error, fields } = useSave(), from = value === null ? "" : String(value), [v, setV] = useState(from);
  return (
    <form className="rl-cover" onSubmit={(e) => { e.preventDefault(); void save("/api/portal/agency/revisions", "PUT", { client: id, rounds: v === "" ? null : Number(v) }, "Saved."); }}>
      <Field label="Rounds the price covers" error={fields.rounds}><input className="input" type="number" min={0} max={20} step={1} value={v} onChange={(e) => setV(e.target.value)} /></Field>
      {v !== from && <button className="btn sm primary" disabled={busy}>Save</button>}
      <Problem text={error} />
    </form>
  );
}
