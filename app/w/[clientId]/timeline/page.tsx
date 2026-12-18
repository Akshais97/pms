"use client";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, errMsg } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { BlockersPanel, DatesPanel } from "@/components/TimelineActions";
import { Empty, ErrorState, Loading, PageHead, SideBadge, STAGE_LABEL, When } from "@/components/ui";

type TL = { asOf: string; problem: string | null; timezone: string; tasks: { id: string; project: string; title: string; side: string; stage: string; owner: string | null; original: string | null; agreed: string | null; actual: string | null; forecast: string | null; provisional: boolean; atRisk: boolean }[]; blockers: { id: string; side: string; cause: string; next_action: string; due_at: string; opened_at: string; resolved_at: string | null; resolution: string | null }[] };
type Sim = { changed: { id: string; title: string; before: string; after: string }[]; unchanged: { id: string; title: string }[]; note: string };

export default function TimelinePage() {
  const acct = useAccount();
  const sp = useSearchParams();
  const project = sp.get("project");
  const q = useQuery({ queryKey: ["timeline", acct.accountId, project], queryFn: () => api<TL>(`/api/portal/clients/${acct.accountId}/timeline${project ? `?project=${project}` : ""}`) });
  const [taskId, setTaskId] = useState("");
  const [days, setDays] = useState(1);
  const sim = useMutation({ mutationFn: () => api<Sim>(`/api/portal/clients/${acct.accountId}/timeline/simulate`, { method: "POST", json: { taskId, delayDays: days } }) });
  const range = useMemo(() => {
    const ts = (q.data?.tasks ?? []).flatMap((t) => [t.original, t.agreed, t.forecast, t.actual]).filter(Boolean).map((x) => new Date(x!).getTime());
    if (!ts.length) return null;
    const min = Math.min(...ts) - 2 * 86400000, max = Math.max(...ts) + 2 * 86400000;
    return { min, max, pos: (d: string) => ((new Date(d).getTime() - min) / (max - min)) * 100 };
  }, [q.data]);
  const simChanged = new Map((sim.data?.changed ?? []).map((c) => [c.id, c]));
  return (
    <>
      <PageHead eyebrow="Projects" title="Timeline & Blockers">{q.data && <span className="small muted">Forecast as of <When at={q.data.asOf} tz={acct.timezone} /></span>}</PageHead>
      {q.isLoading && <Loading lines={6} />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (
        <div className="grid" style={{ gap: 20 }}>
          {q.data.problem && <div className="alert warn" role="status">{q.data.problem}</div>}
          <div className="row small"><span className="legend l-orig" /> Original (dashed) <span className="legend l-fc" /> Forecast <span className="legend l-agr" /> Agreed revision <span className="legend l-act" /> Actual {sim.data && <><span className="legend l-sim" /> What-if</>}</div>
          {q.data.tasks.length === 0 ? <Empty>No shared tasks with dates yet.</Empty> : (
            <div className="card table-wrap">
              <table className="table">
                <thead><tr><th style={{ width: "28%" }}>Task</th><th>Original</th><th>Forecast</th><th>Agreed</th><th>Actual</th><th style={{ width: "28%" }}>Schedule</th></tr></thead>
                <tbody>
                  {q.data.tasks.map((t) => {
                    const s = simChanged.get(t.id);
                    return (
                      <tr key={t.id}>
                        <td><strong>{t.title}</strong><div className="row small" style={{ marginTop: 4 }}><SideBadge side={t.side} /><span className="muted">{STAGE_LABEL[t.stage]} · {t.project}</span>{t.atRisk && <span className="badge red">At risk</span>}</div></td>
                        <td><When at={t.original} tz={acct.timezone} /></td>
                        <td>{t.forecast ? <><When at={t.forecast} tz={acct.timezone} />{t.provisional && <div className="badge warn">Provisional</div>}</> : <span className="muted">—</span>}</td>
                        <td><When at={t.agreed} tz={acct.timezone} /></td>
                        <td><When at={t.actual} tz={acct.timezone} /></td>
                        <td>
                          {range && (
                            <div className="track" aria-hidden>
                              {t.original && <span className="mk orig" style={{ left: `${range.pos(t.original)}%` }} />}
                              {t.forecast && <span className="mk fc" style={{ left: `${range.pos(t.forecast)}%` }} />}
                              {t.agreed && <span className="mk agr" style={{ left: `${range.pos(t.agreed)}%` }} />}
                              {t.actual && <span className="mk act" style={{ left: `${range.pos(t.actual)}%` }} />}
                              {s && <span className="mk sim" style={{ left: `${range.pos(s.after)}%` }} />}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <section className="card stack" aria-labelledby="wi">
            <h2 id="wi">What-if</h2>
            <p className="small muted" style={{ margin: 0 }}>Delay an input or task and see what would move. This changes nothing for real, and nothing is saved.</p>
            <form className="row" onSubmit={(e) => { e.preventDefault(); if (taskId) sim.mutate(); }} style={{ alignItems: "end" }}>
              <label className="field" style={{ flex: 1, minWidth: 220 }}><span className="label">Task or input</span><select className="input" required value={taskId} onChange={(e) => setTaskId(e.target.value)}><option value="">Choose</option>{q.data.tasks.filter((t) => !t.actual).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
              <label className="field" style={{ width: 160 }}><span className="label">Delay (working days)</span><input className="input" type="number" min={0} max={60} step={0.5} value={days} onChange={(e) => setDays(Number(e.target.value))} /></label>
              <button className="btn primary" disabled={sim.isPending || !!q.data.problem}>Preview</button>
              {sim.data && <button type="button" className="btn ghost" onClick={() => sim.reset()}>Reset</button>}
            </form>
            {sim.isError && <div className="err" role="alert">{errMsg(sim.error)}</div>}
            {sim.data && (
              <div className="grid cols-2 small">
                <div><h3>Would move</h3>{sim.data.changed.length ? <ul className="list">{sim.data.changed.map((c) => <li key={c.id}><strong>{c.title}</strong>: <When at={c.before} tz={acct.timezone} /> → <When at={c.after} tz={acct.timezone} /></li>)}</ul> : <p className="muted">Nothing else moves.</p>}</div>
                <div><h3>Unaffected</h3><ul className="list">{sim.data.unchanged.map((c) => <li key={c.id}>{c.title}</li>)}</ul></div>
              </div>
            )}
          </section>
          <DatesPanel tasks={q.data.tasks} />
          <BlockersPanel blockers={q.data.blockers} tasks={q.data.tasks} />
        </div>
      )}
      <style>{`
        .track{position:relative;height:22px;background:var(--surface-2);border-radius:6px}
        .mk{position:absolute;top:3px;width:4px;height:16px;border-radius:2px;transform:translateX(-50%)}
        .mk.orig{width:0;border-left:2px dashed var(--ink);background:none}
        .mk.fc{background:var(--agency)}.mk.agr{background:var(--client)}.mk.act{background:var(--green)}.mk.sim{background:var(--pink);height:22px;top:0}
        .legend{display:inline-block;width:14px;height:10px;border-radius:2px;margin-left:8px}
        .l-orig{border:2px dashed var(--ink)}.l-fc{background:var(--agency)}.l-agr{background:var(--client)}.l-act{background:var(--green)}.l-sim{background:var(--pink)}
      `}</style>
    </>
  );
}
