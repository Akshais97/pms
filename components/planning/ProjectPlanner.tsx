"use client";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { api, ApiClientError, errMsg, newRequestId } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { Empty, ErrorState, Loading, STAGE_LABEL, Success } from "@/components/ui";
import { isoToZoned, zonedToIso } from "@/lib/shared/zoned";
import { TASK_STAGES } from "@/lib/shared/planning-input";

type PlanTask = { id: string; title: string; side: string; stage: string; shared: boolean; workstream: string; owner_user_id: string | null; depends_on: string[];
  duration_minutes: number | null; planned_start: string | null; original_due: string | null; agreed_due: string | null; actual_at: string | null; revision: number; template_step: string | null };
type Plan = { project: { id: string; name: string; revision: number }; tasks: PlanTask[]; people: { id: string; display_name: string; role: string }[]; dayMinutes: number };
type Form = { title: string; side: string; ownerUserId: string; plannedStart: string; due: string; days: string; dependsOn: string[]; shared: boolean; stage: string };

const toForm = (t: PlanTask, tz: string, dayMinutes: number): Form => ({
  title: t.title, side: t.side, ownerUserId: t.owner_user_id ?? "", plannedStart: isoToZoned(t.planned_start, tz), due: isoToZoned(t.original_due, tz),
  days: t.duration_minutes == null ? "" : String(Math.round((t.duration_minutes / dayMinutes) * 10) / 10), dependsOn: t.depends_on, shared: t.shared, stage: t.stage,
});
const blank: Form = { title: "", side: "agency", ownerUserId: "", plannedStart: "", due: "", days: "", dependsOn: [], shared: true, stage: "planned" };

/** Agency-only planning: owners, dates, dependencies, completion and order. Every save is server-validated. */
export function ProjectPlanner({ projectId }: { projectId: string }) {
  const acct = useAccount();
  const qc = useQueryClient();
  const key = ["plan", acct.accountId, projectId];
  const base = `/api/portal/clients/${acct.accountId}`;
  const q = useQuery({ queryKey: key, queryFn: () => api<Plan>(`${base}/projects/${projectId}/plan`) });
  const [editing, setEditing] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; fields?: Record<string, string> } | null>(null);
  const refresh = () => {
    for (const k of [key, ["project", acct.accountId, projectId], ["gantt", acct.accountId], ["timeline", acct.accountId], ["inbox", acct.accountId], ["projects", acct.accountId]]) qc.invalidateQueries({ queryKey: k });
  };
  const fail = (e: unknown) => {
    setMsg({ ok: false, text: errMsg(e), fields: e instanceof ApiClientError ? e.fieldErrors : undefined });
    if (e instanceof ApiClientError && e.status === 409) qc.invalidateQueries({ queryKey: key });
  };
  const order = useMutation({
    mutationFn: (ids: string[]) => api(`${base}/projects/${projectId}/order`, { method: "POST", json: { requestId: newRequestId(), expectedRevision: q.data!.project.revision, order: ids } }),
    onSuccess: () => { setMsg(null); refresh(); }, onError: fail,
  });
  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { tasks, people } = q.data;
  const move = (i: number, by: -1 | 1) => {
    const ids = tasks.map((t) => t.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    order.mutate(ids);
  };
  return (
    <section className="card stack" aria-labelledby="plan-h">
      <div className="spread"><h2 id="plan-h" style={{ margin: 0 }}>Plan tasks</h2><span className="small muted">Times are in {acct.timezone}. Order changes the list only, never dependencies.</span></div>
      {msg && (msg.ok ? <Success>{msg.text}</Success> : <div className="alert error" role="alert">{msg.text}{msg.fields && Object.values(msg.fields).filter(Boolean).length > 0 && <ul style={{ margin: "6px 0 0" }}>{Object.values(msg.fields).filter(Boolean).map((f) => <li key={f}>{f}</li>)}</ul>}</div>)}
      {tasks.length === 0 && <Empty>No tasks yet. Add the first one below.</Empty>}
      <ol className="list plan-list">
        {tasks.map((t, i) => (
          <li key={t.id} className="stack" style={{ gap: 8 }}>
            <div className="spread">
              <div><strong>{i + 1}. {t.title}</strong> <span className="small muted">{t.side} · {STAGE_LABEL[t.stage]}{t.shared ? "" : " · private"}{t.depends_on.length ? ` · after ${t.depends_on.map((d) => tasks.find((x) => x.id === d)?.title).filter(Boolean).join(", ")}` : ""}</span></div>
              <div className="row">
                <button className="btn sm ghost" aria-label={`Move ${t.title} up`} disabled={i === 0 || order.isPending} onClick={() => move(i, -1)}><ArrowUp size={14} aria-hidden /></button>
                <button className="btn sm ghost" aria-label={`Move ${t.title} down`} disabled={i === tasks.length - 1 || order.isPending} onClick={() => move(i, 1)}><ArrowDown size={14} aria-hidden /></button>
                <button className="btn sm" aria-expanded={editing === t.id} onClick={() => { setMsg(null); setEditing(editing === t.id ? null : t.id); }}>{editing === t.id ? "Close" : "Edit"}</button>
              </div>
            </div>
            {editing === t.id && <TaskForm key={`${t.id}:${t.revision}`} initial={toForm(t, acct.timezone, q.data.dayMinutes)} dayMinutes={q.data.dayMinutes} task={t} tasks={tasks} people={people}
              onSaved={(text) => { setMsg({ ok: true, text }); refresh(); }} onError={fail} />}
          </li>
        ))}
      </ol>
      <details>
        <summary className="btn sm"><Plus size={14} aria-hidden /> Add a task</summary>
        <TaskForm initial={blank} dayMinutes={q.data.dayMinutes} tasks={tasks} people={people} projectId={projectId} onSaved={(text) => { setMsg({ ok: true, text }); refresh(); }} onError={fail} />
      </details>
    </section>
  );
}

function TaskForm({ initial, task, tasks, people, projectId, onSaved, onError, dayMinutes }: {
  initial: Form; dayMinutes: number; task?: PlanTask; tasks: PlanTask[]; people: Plan["people"]; projectId?: string; onSaved: (msg: string) => void; onError: (e: unknown) => void;
}) {
  const acct = useAccount();
  const [f, setF] = useState(initial);
  const rid = useRef(newRequestId());
  const base = `/api/portal/clients/${acct.accountId}`;
  const m = useMutation({
    mutationFn: async () => {
      const iso = (v: string) => (v ? zonedToIso(v, acct.timezone) : null);
      const days = f.days.trim() === "" ? null : Math.round(Number(f.days) * dayMinutes);
      const fields = { title: f.title, side: f.side, ownerUserId: f.ownerUserId || null, plannedStart: iso(f.plannedStart), due: iso(f.due), durationMinutes: f.side === "client" ? null : days, dependsOn: f.dependsOn, shared: f.shared };
      if (!task) return api(`${base}/projects/${projectId}/tasks`, { method: "POST", json: { requestId: rid.current, ...fields } });
      // Send only what changed, so an agreed date or untouched field is never rewritten.
      const changed: Record<string, unknown> = {};
      const was = { title: initial.title, side: initial.side, ownerUserId: initial.ownerUserId || null, plannedStart: iso(initial.plannedStart), due: iso(initial.due), durationMinutes: initial.side === "client" ? null : initial.days.trim() === "" ? null : Math.round(Number(initial.days) * dayMinutes), dependsOn: initial.dependsOn, shared: initial.shared };
      for (const [k, v] of Object.entries(fields)) if (JSON.stringify(v) !== JSON.stringify(was[k as keyof typeof was])) changed[k] = v;
      if (f.stage !== initial.stage) changed.stage = f.stage;
      return api(`${base}/tasks/${task.id}`, { method: "PATCH", json: { requestId: rid.current, expectedRevision: task.revision, ...changed } });
    },
    onSuccess: () => { rid.current = newRequestId(); onSaved(task ? (f.stage === "complete" && initial.stage !== "complete" ? `Completed: ${f.title}` : `Saved: ${f.title}`) : `Added: ${f.title}`); if (!task) setF(blank); },
    onError,
  });
  const owners = people.filter((p) => (f.side === "client" ? p.role.startsWith("client_") : p.role.startsWith("agency_")));
  const others = tasks.filter((t) => t.id !== task?.id && t.stage !== "cancelled");
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF({ ...f, [k]: v });
  return (
    <form className="stack card flat" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <div className="grid cols-3">
        <label className="field"><span className="label">Task</span><input className="input" required maxLength={200} value={f.title} onChange={(e) => set("title", e.target.value)} /></label>
        <label className="field"><span className="label">Side</span><select className="input" value={f.side} onChange={(e) => setF({ ...f, side: e.target.value, ownerUserId: "" })}><option value="agency">Agency</option><option value="client">Client</option><option value="external">External</option></select></label>
        <label className="field"><span className="label">Owner</span><select className="input" value={f.ownerUserId} onChange={(e) => set("ownerUserId", e.target.value)}><option value="">Unassigned</option>{owners.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}</select></label>
        <label className="field"><span className="label">Start</span><input className="input" type="datetime-local" value={f.plannedStart} onChange={(e) => set("plannedStart", e.target.value)} /></label>
        <label className="field"><span className="label">Due</span><input className="input" type="datetime-local" disabled={!!task?.agreed_due} value={f.due} onChange={(e) => set("due", e.target.value)} />{task?.agreed_due && <span className="small muted">Agreed with the client. Propose a change from the timeline.</span>}</label>
        {f.side !== "client" && <label className="field"><span className="label">Working days</span><input className="input" inputMode="decimal" value={f.days} onChange={(e) => set("days", e.target.value)} /></label>}
        {task && <label className="field"><span className="label">Status</span><select className="input" value={f.stage} onChange={(e) => set("stage", e.target.value)}>{TASK_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select></label>}
      </div>
      {others.length > 0 && <fieldset className="radio-row" style={{ border: 0, padding: 0 }}><legend className="label">Starts after</legend>
        {others.map((t) => <label key={t.id}><input type="checkbox" checked={f.dependsOn.includes(t.id)} onChange={(e) => set("dependsOn", e.target.checked ? [...f.dependsOn, t.id] : f.dependsOn.filter((x) => x !== t.id))} /> {t.title}</label>)}
      </fieldset>}
      <label><input type="checkbox" checked={f.shared} onChange={(e) => set("shared", e.target.checked)} /> Visible to the client</label>
      <div><button className="btn primary" disabled={m.isPending}>{m.isPending ? "Saving…" : task ? "Save task" : "Add task"}</button></div>
    </form>
  );
}
