"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { inPage } from "@/lib/client/in-page";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errMsg, newRequestId } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { Empty, ErrorState, Loading, PageHead, SideBadge, STAGE_LABEL, VERSION_LABEL, When } from "@/components/ui";
import { ThreadView } from "@/components/ThreadView";
import { ProjectPlanner } from "@/components/planning/ProjectPlanner";

type Task = { id: string; title: string; body: string; workstream: string; side: string; stage: string; shared: boolean; owner_label: string | null; owner_name: string | null; original_due: string | null; agreed_due: string | null; actual_at: string | null; depends_on: string[]; can_finish: boolean };
type Detail = { project: { id: string; name: string }; tasks: Task[]; deliverables: { id: string; title: string; category: string; seq: number | null; status: string | null }[]; briefs: { id: string; title: string; status: string; due_at: string | null }[]; activity: { id: string; summary: string; created_at: string; actor: string | null }[]; threads: { id: string; title: string; anchor_kind: string; unread: number }[] };
const TABS = ["tasks", "plan", "deliverables", "activity", "chat"] as const;
const STAGES = ["planned", "in_progress", "awaiting_client", "in_review", "complete"];

/** A client finishes their own input here. Briefs and approvals finish by themselves, so they never show this. */
function Finish({ t }: { t: Task }) {
  const acct = useAccount();
  const qc = useQueryClient();
  const done = t.stage === "complete";
  const save = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/tasks/${t.id}/done`, { method: "POST", json: { requestId: newRequestId(), done: !done } }),
    onSuccess: () => { for (const k of ["project", "inbox", "overview", "timeline"]) qc.invalidateQueries({ queryKey: [k, acct.accountId] }); },
  });
  return <div className="row" style={{ marginTop: 8 }}><button className={`btn sm ${done ? "" : "primary"}`} disabled={save.isPending} onClick={() => save.mutate()}>{done ? "Reopen" : "Mark as done"}</button>{save.isError && <span className="err" role="alert">{errMsg(save.error)}</span>}</div>;
}

export default function ProjectPage() {
  const acct = useAccount();
  const { workflowId } = useParams<{ workflowId: string }>();
  const sp = useSearchParams();
  const tab = (TABS.find((t) => t === sp.get("tab")) ?? "tasks") as (typeof TABS)[number];
  const view = sp.get("view") === "board" ? "board" : "list";
  const [side, setSide] = useState(sp.get("side") ?? "");
  const [stage, setStage] = useState(sp.get("stage") ?? "");
  const [text, setText] = useState(sp.get("q") ?? "");
  const q = useQuery({ queryKey: ["project", acct.accountId, workflowId], queryFn: () => api<Detail>(`/api/portal/clients/${acct.accountId}/projects/${workflowId}`) });
  const setParam = (k: string, v: string | null) => { const p = new URLSearchParams(sp.toString()); if (v) p.set(k, v); else p.delete(k); inPage.replace(`?${p.toString()}`); };
  const tasks = useMemo(() => (q.data?.tasks ?? []).filter((t) => (!side || t.side === side) && (!stage || t.stage === stage) && (!text || t.title.toLowerCase().includes(text.toLowerCase()))), [q.data, side, stage, text]);
  const openTask = sp.get("task");
  if (q.isLoading) return <Loading lines={6} />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} homeHref={`/w/${acct.accountId}/overview`} />;
  const d = q.data;
  const projectThread = d.threads.find((t) => t.anchor_kind === "project");
  const titleOf = (id: string) => d.tasks.find((t) => t.id === id)?.title;
  return (
    <>
      <PageHead eyebrow="Project" title={d.project.name}><Link className="btn" href={`/w/${acct.accountId}/timeline?project=${d.project.id}`}>Timeline</Link></PageHead>
      <div className="tabs" role="tablist">
        {TABS.filter((t) => t !== "plan" || acct.isAgency).map((t) => <button key={t} role="tab" className="tab" aria-selected={tab === t} onClick={() => setParam("tab", t === "tasks" ? null : t)}>{t[0].toUpperCase() + t.slice(1)}{t === "chat" && d.threads.some((x) => x.unread) ? <span className="count">{d.threads.reduce((s, x) => s + x.unread, 0)}</span> : null}</button>)}
      </div>
      <div style={{ marginTop: 16 }}>
        {tab === "tasks" && (
          <div className="stack">
            <div className="row">
              <label className="sr-only" htmlFor="tq">Search tasks</label><input id="tq" className="input" style={{ maxWidth: 260 }} placeholder="Search tasks" value={text} onChange={(e) => { setText(e.target.value); setParam("q", e.target.value || null); }} />
              <select className="input" style={{ maxWidth: 160 }} aria-label="Side" value={side} onChange={(e) => { setSide(e.target.value); setParam("side", e.target.value || null); }}><option value="">All sides</option><option value="client">Client</option><option value="agency">Agency</option></select>
              <select className="input" style={{ maxWidth: 180 }} aria-label="Status" value={stage} onChange={(e) => { setStage(e.target.value); setParam("stage", e.target.value || null); }}><option value="">All statuses</option>{STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select>
              <div className="row" role="group" aria-label="View"><button className={`btn sm ${view === "list" ? "primary" : ""}`} aria-pressed={view === "list"} onClick={() => setParam("view", null)}>List</button><button className={`btn sm ${view === "board" ? "primary" : ""}`} aria-pressed={view === "board"} onClick={() => setParam("view", "board")}>Board</button></div>
            </div>
            {tasks.length === 0 ? <Empty>No tasks match these filters.</Empty> : view === "list" ? (
              <div className="card table-wrap">
                <table className="table">
                  <thead><tr><th>Task</th><th>Side</th><th>Status</th><th>Original</th><th>Agreed</th><th>Actual</th></tr></thead>
                  <tbody>{tasks.map((t) => (
                    <tr key={t.id} style={openTask === t.id ? { background: "var(--surface-2)" } : undefined}>
                      <td><button className="btn ghost sm" onClick={() => setParam("task", openTask === t.id ? null : t.id)} aria-expanded={openTask === t.id}><strong>{t.title}</strong></button>{acct.isAgency && !t.shared && <span className="badge warn">Private</span>}
                        {openTask === t.id && <div className="small" style={{ padding: "6px 10px" }}>{t.body || "No description."}<div className="muted">Owner: {t.owner_name ?? t.owner_label ?? "—"} · Workstream: {t.workstream}{t.depends_on.length > 0 && <> · Depends on: {t.depends_on.map(titleOf).filter(Boolean).join(", ")}</>}</div>{t.can_finish && <Finish t={t} />}</div>}
                      </td>
                      <td><SideBadge side={t.side} /></td><td>{STAGE_LABEL[t.stage]}</td>
                      <td><When at={t.original_due} tz={acct.timezone} dateOnly /></td><td><When at={t.agreed_due} tz={acct.timezone} dateOnly /></td><td><When at={t.actual_at} tz={acct.timezone} dateOnly /></td>
                    </tr>))}</tbody>
                </table>
              </div>
            ) : (
              <div className="grid" style={{ gridTemplateColumns: `repeat(${STAGES.length}, minmax(200px,1fr))`, overflowX: "auto" }}>
                {STAGES.map((s) => (
                  <section key={s} className="card stack" aria-label={STAGE_LABEL[s]}>
                    <h3>{STAGE_LABEL[s]} <span className="muted">({tasks.filter((t) => t.stage === s).length})</span></h3>
                    {tasks.filter((t) => t.stage === s).map((t) => <div key={t.id} className="card flat small"><strong>{t.title}</strong><div className="row" style={{ marginTop: 6 }}><SideBadge side={t.side} /><When at={t.agreed_due ?? t.original_due} tz={acct.timezone} dateOnly /></div></div>)}
                  </section>
                ))}
              </div>
            )}
            <p className="small muted">Board columns reflect delivery status set by your agency. Moving work between stages happens through briefs, reviews and decisions.{acct.isAgency && " Use the Plan tab to change owners, dates, order and dependencies."}</p>
          </div>
        )}
        {tab === "plan" && acct.isAgency && <ProjectPlanner projectId={d.project.id} />}
        {tab === "deliverables" && (d.deliverables.length === 0 ? <Empty>No shared deliverables yet.</Empty> : (
          <ul className="list card">{d.deliverables.map((x) => <li key={x.id} className="spread"><span><strong>{x.title}</strong> <span className="small muted">{x.category}</span></span><span className="row">{x.seq && <span className="badge">V{x.seq} · {VERSION_LABEL[x.status ?? ""]}</span>}<Link className="btn sm" href={`/w/${acct.accountId}/approvals/${x.id}`}>Open</Link></span></li>)}</ul>
        ))}
        {tab === "activity" && (d.activity.length === 0 ? <Empty>No shared activity yet.</Empty> : (
          <ol className="list card">{d.activity.map((a) => <li key={a.id}><strong>{a.summary}</strong><div className="small muted">{a.actor ?? "System"} · <When at={a.created_at} tz={acct.timezone} /></div></li>)}</ol>
        ))}
        {tab === "chat" && (
          <div className="grid project-conversations">
            <div className="card"><ul className="list">{d.threads.map((t) => <li key={t.id}><button className="btn ghost sm" style={{ width: "100%", justifyContent: "space-between" }} aria-current={(sp.get("thread") ?? projectThread?.id) === t.id} onClick={() => setParam("thread", t.id)}><span>{t.title}</span>{t.unread > 0 && <span className="badge pink">{t.unread}</span>}</button></li>)}</ul></div>
            <div className="card">{(sp.get("thread") ?? projectThread?.id) ? <ThreadView key={sp.get("thread") ?? projectThread?.id} threadId={(sp.get("thread") ?? projectThread!.id)!} /> : <Empty>No conversations yet.</Empty>}</div>
          </div>
        )}
      </div>
    </>
  );
}
