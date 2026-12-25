"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errMsg, newRequestId, ApiClientError } from "@/lib/client/api";
import { Ask } from "./Ask";
import { useAccount } from "./Shell";
import { Empty, SideBadge, When } from "./ui";
import { isoToZoned, zonedToIso } from "@/lib/shared/zoned";

type Blocker = { id: string; side: string; cause: string; next_action: string; due_at: string; opened_at: string; resolved_at: string | null; resolution: string | null; disputed_at: string | null; dispute_note: string | null; dispute_answer: string | null; dispute_closed_at: string | null; corrected_at: string | null };
type Task = { id: string; title: string; project: string; agreed: string | null; original: string | null; actual: string | null };
type Proposal = { id: string; task_id: string; title: string; project: string; proposed_due: string; previous_due: string | null; reason: string; revision: number; proposer: string; created_at: string };


function useRefresh() {
  const qc = useQueryClient();
  const { accountId } = useAccount();
  return () => {
    qc.invalidateQueries({ queryKey: ["timeline", accountId] });
    qc.invalidateQueries({ queryKey: ["dates", accountId] });
    qc.invalidateQueries({ queryKey: ["inbox", accountId] });
    qc.invalidateQueries({ queryKey: ["overview", accountId] });
  };
}

export function BlockersPanel({ blockers, tasks }: { blockers: Blocker[]; tasks: Task[] }) {
  const acct = useAccount();
  const refresh = useRefresh();
  const projects = useQuery({ queryKey: ["projects", acct.accountId], queryFn: () => api<{ items: { id: string; name: string }[] }>(`/api/portal/clients/${acct.accountId}/projects`) });
  const plist = projects.data?.items ?? [];
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(() => ({ projectId: "", taskId: "", side: acct.isAgency ? "agency" : "client", cause: "", nextAction: "", dueAt: isoToZoned(new Date(Date.now() + 2 * 86400000), acct.timezone) }));
  const [rid, setRid] = useState(newRequestId);
  const raise = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/blockers`, { method: "POST", json: { requestId: rid, projectId: form.projectId, taskId: form.taskId || null, side: form.side, cause: form.cause, nextAction: form.nextAction, dueAt: zonedToIso(form.dueAt, acct.timezone) ?? "" } }),
    onSuccess: () => {
      setRid(newRequestId());
      setOpen(false);
      setForm((f) => ({ ...f, cause: "", nextAction: "", taskId: "" }));
      refresh();
    },
  });
  const fe = raise.error instanceof ApiClientError ? raise.error.fieldErrors ?? {} : {};
  const [resolving, setResolving] = useState<string | null>(null);
  const [resolution, setResolution] = useState("");
  const resolve = useMutation({
    mutationFn: (id: string) => api(`/api/portal/clients/${acct.accountId}/blockers/${id}/resolve`, { method: "POST", json: { requestId: newRequestId(), resolution } }),
    onSuccess: () => {
      setResolving(null);
      setResolution("");
      refresh();
    },
  });
  const openOnes = blockers.filter((b) => !b.resolved_at);
  const closed = blockers.filter((b) => b.resolved_at);
  return (
    <section className="card stack" aria-labelledby="bl" id="blockers">
      <div className="spread">
        <h2 id="bl" style={{ margin: 0 }}>Blockers {openOnes.length > 0 && <span className="badge red">{openOnes.length} open</span>}</h2>
        <button className="btn sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "Cancel" : "Raise a blocker"}</button>
      </div>
      {open && (
        <form className="grid cols-2" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); raise.mutate(); }}>
          <label className="field"><span className="label">Project</span>
            <select className="input" required value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value, taskId: "" })}>
              <option value="">Choose</option>{plist.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>{fe.projectId && <span className="err">{fe.projectId}</span>}</label>
          <label className="field"><span className="label">Task (optional)</span>
            <select className="input" value={form.taskId} onChange={(e) => setForm({ ...form, taskId: e.target.value })}>
              <option value="">Whole project</option>{tasks.filter((t) => !t.actual && (!form.projectId || plist.find((p) => p.id === form.projectId)?.name === t.project)).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>{fe.taskId && <span className="err">{fe.taskId}</span>}</label>
          <label className="field" style={{ gridColumn: "1/-1" }}><span className="label">What is blocked, and why?</span>
            <textarea className="input" rows={2} required maxLength={1000} value={form.cause} onChange={(e) => setForm({ ...form, cause: e.target.value })} placeholder="e.g. Product shots for the rose gold watch haven't arrived from the studio" />{fe.cause && <span className="err">{fe.cause}</span>}</label>
          <label className="field"><span className="label">What would unblock it?</span>
            <input className="input" required maxLength={500} value={form.nextAction} onChange={(e) => setForm({ ...form, nextAction: e.target.value })} placeholder="e.g. Studio sends final photos" />{fe.nextAction && <span className="err">{fe.nextAction}</span>}</label>
          <label className="field"><span className="label">Who needs to act?</span>
            <select className="input" value={form.side} onChange={(e) => setForm({ ...form, side: e.target.value })}><option value="client">Client</option><option value="agency">Agency</option><option value="external">Third party</option></select></label>
          <label className="field"><span className="label">Needed by</span>
            <input className="input" type="datetime-local" required value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} />{fe.dueAt && <span className="err">{fe.dueAt}</span>}</label>
          <div className="row" style={{ alignItems: "end" }}>
            <button className="btn primary" disabled={raise.isPending}>{raise.isPending ? "Raising…" : "Raise blocker"}</button>
            <span className="small muted">Everyone on the account is notified by email.</span>
          </div>
          {raise.isError && !Object.keys(fe).length && <div className="err" role="alert" style={{ gridColumn: "1/-1" }}>{errMsg(raise.error)}</div>}
        </form>
      )}
      {blockers.length === 0 ? <Empty>No blockers on record.</Empty> : (
        <ul className="list">
          {[...openOnes, ...closed].map((b) => (
            <li key={b.id} id={`blocker-${b.id}`} tabIndex={-1}>
              <div className="spread">
                <div className="row"><span className={`badge ${b.resolved_at ? "green" : "red"}`}>{b.resolved_at ? "Resolved" : "Open"}</span><SideBadge side={b.side} /><strong>{b.cause}</strong></div>
                {!b.resolved_at && resolving !== b.id && (acct.isAgency || b.side === "client") && <button className="btn sm" onClick={() => { setResolving(b.id); setResolution(""); }}>Mark resolved</button>}
              </div>
              <div className="small muted">Needed by <When at={b.due_at} tz={acct.timezone} /> · opened <When at={b.opened_at} tz={acct.timezone} />{b.resolved_at ? <> · resolved <When at={b.resolved_at} tz={acct.timezone} /> ({b.resolution})</> : <> · next: {b.next_action}</>}{b.corrected_at && <> · corrected by the agency <When at={b.corrected_at} tz={acct.timezone} dateOnly /></>}</div>
              {b.dispute_note && <div className="small" style={{ marginTop: 6 }}><strong>{acct.isAgency ? "The client" : "Your team"} questioned this:</strong> {b.dispute_note}{b.dispute_answer ? <div><strong>Agency:</strong> {b.dispute_answer}</div> : !b.dispute_closed_at && <span className="badge warn" style={{ marginLeft: 6 }}>Waiting for the agency</span>}</div>}
              {!acct.isAgency && !(b.disputed_at && !b.dispute_closed_at) && <div style={{ marginTop: 8 }}><Ask open="This isn’t right" label="What is wrong with this record?" send="Send to agency" path={`/api/portal/clients/${acct.accountId}/blockers/${b.id}/dispute`} body={(note) => ({ note })} refresh={[["timeline", acct.accountId]]} /></div>}
              {resolving === b.id && (
                <form className="row" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); resolve.mutate(b.id); }}>
                  <label className="sr-only" htmlFor={`res-${b.id}`}>How was it resolved?</label>
                  <input id={`res-${b.id}`} className="input" style={{ flex: 1 }} required maxLength={1000} autoFocus placeholder="How was it resolved?" value={resolution} onChange={(e) => setResolution(e.target.value)} />
                  <button className="btn primary sm" disabled={resolve.isPending}>Resolve</button>
                  <button type="button" className="btn ghost sm" onClick={() => setResolving(null)}>Cancel</button>
                  {resolve.isError && <span className="err" role="alert">{errMsg(resolve.error)}</span>}
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function DatesPanel({ tasks }: { tasks: Task[] }) {
  const acct = useAccount();
  const refresh = useRefresh();
  const q = useQuery({ queryKey: ["dates", acct.accountId], queryFn: () => api<{ proposals: Proposal[] }>(`/api/portal/clients/${acct.accountId}/date-proposals`) });
  const [form, setForm] = useState({ taskId: "", proposedDue: "", reason: "" });
  const [rid, setRid] = useState(newRequestId);
  const propose = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/tasks/${form.taskId}/date-proposals`, { method: "POST", json: { requestId: rid, proposedDue: zonedToIso(form.proposedDue, acct.timezone) ?? "", reason: form.reason } }),
    onSuccess: () => { setRid(newRequestId()); setForm({ taskId: "", proposedDue: "", reason: "" }); refresh(); },
  });
  const [note, setNote] = useState<Record<string, string>>({});
  const decide = useMutation({
    mutationFn: (v: { p: Proposal; outcome: "accepted" | "declined" }) => api(`/api/portal/clients/${acct.accountId}/date-proposals/${v.p.id}/decision`, { method: "POST", json: { requestId: newRequestId(), expectedRevision: v.p.revision, outcome: v.outcome, note: note[v.p.id] ?? "" } }),
    onSuccess: refresh,
  });
  const proposals = q.data?.proposals ?? [];
  const fe = propose.error instanceof ApiClientError ? propose.error.fieldErrors ?? {} : {};
  return (
    <section className="card stack" aria-labelledby="dp" id="dates">
      <h2 id="dp" style={{ margin: 0 }}>Date changes</h2>
      <p className="small muted" style={{ margin: 0 }}>The agency proposes a revised date; a client approver agrees it. The original date always stays on record.</p>
      {proposals.length === 0 ? <p className="small muted">No date changes waiting.</p> : (
        <ul className="list">
          {proposals.map((p) => (
            <li key={p.id} className="stack" style={{ gap: 6 }}>
              <div><strong>{p.title}</strong> <span className="small muted">· {p.project}</span></div>
              <div className="small">{p.previous_due ? <><When at={p.previous_due} tz={acct.timezone} /> → </> : null}<strong><When at={p.proposed_due} tz={acct.timezone} /></strong> · proposed by {p.proposer}</div>
              <div className="small muted">“{p.reason}”</div>
              {!acct.isAgency && acct.canApprove ? (
                <div className="row">
                  <label className="sr-only" htmlFor={`dn-${p.id}`}>Note (needed to decline)</label>
                  <input id={`dn-${p.id}`} className="input" style={{ flex: 1, minWidth: 200 }} placeholder="Note (needed to decline)" value={note[p.id] ?? ""} onChange={(e) => setNote({ ...note, [p.id]: e.target.value })} />
                  <button className="btn primary sm" disabled={decide.isPending} onClick={() => decide.mutate({ p, outcome: "accepted" })}>Agree new date</button>
                  <button className="btn sm" disabled={decide.isPending} onClick={() => decide.mutate({ p, outcome: "declined" })}>Decline</button>
                </div>
              ) : <span className="badge warn">Waiting for the client</span>}
            </li>
          ))}
        </ul>
      )}
      {decide.isError && <div className="err" role="alert">{errMsg(decide.error)}</div>}
      {acct.isAgency && (
        <form className="grid cols-2" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); propose.mutate(); }}>
          <label className="field"><span className="label">Task</span>
            <select className="input" required value={form.taskId} onChange={(e) => setForm({ ...form, taskId: e.target.value })}>
              <option value="">Choose</option>{tasks.filter((t) => !t.actual).map((t) => <option key={t.id} value={t.id}>{t.title} · {t.project}</option>)}
            </select>{fe.taskId && <span className="err">{fe.taskId}</span>}</label>
          <label className="field"><span className="label">Proposed date</span>
            <input className="input" type="datetime-local" required value={form.proposedDue} onChange={(e) => setForm({ ...form, proposedDue: e.target.value })} />{fe.proposedDue && <span className="err">{fe.proposedDue}</span>}</label>
          <label className="field" style={{ gridColumn: "1/-1" }}><span className="label">Why it needs to move</span>
            <input className="input" required maxLength={1000} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />{fe.reason && <span className="err">{fe.reason}</span>}</label>
          <div className="row"><button className="btn primary" disabled={propose.isPending}>Send to client for approval</button>{propose.isError && !Object.keys(fe).length && <span className="err" role="alert">{errMsg(propose.error)}</span>}</div>
        </form>
      )}
    </section>
  );
}
