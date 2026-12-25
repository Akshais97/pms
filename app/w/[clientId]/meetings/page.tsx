"use client";
import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, Check, MapPin, Users } from "lucide-react";
import { api, errMsg, newRequestId, ApiClientError } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { Empty, ErrorState, Loading, PageHead, STAGE_LABEL, When } from "@/components/ui";
import { zonedDayAt, zonedToIso } from "@/lib/shared/zoned";
import { InviteCard, type Invite } from "@/components/calendar/Invite";

type Item = { id: string; kind: string; body: string; owner_user_id: string | null; owner: string | null; due_at: string | null; done_at: string | null; task_id: string | null; task_project_id: string | null; task_stage: string | null };
type Meeting = { id: string; project_id: string | null; project: string | null; title: string; starts_at: string; duration_minutes: number; location: string; agenda: string; notes: string; status: string; attendees: { id: string; name: string }[]; creator: string; revision: number; canEdit: boolean; invitation: Invite; decisions: Item[]; actions: Item[] };
type Data = { asOf: string; people: { id: string; name: string; side: string }[]; meetings: Meeting[] };


export default function MeetingsPage() {
  const acct = useAccount();
  const qc = useQueryClient();
  const key = ["meetings", acct.accountId];
  const q = useQuery({ queryKey: key, queryFn: () => api<Data>(`/api/portal/clients/${acct.accountId}/meetings`) });
  const projects = useQuery({ queryKey: ["projects", acct.accountId], queryFn: () => api<{ items: { id: string; name: string }[] }>(`/api/portal/clients/${acct.accountId}/projects`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ["inbox", acct.accountId] }); qc.invalidateQueries({ queryKey: ["calendar", acct.accountId] }); };
  const [creating, setCreating] = useState(false);
  const [now] = useState(() => Date.now());
  const [form, setForm] = useState(() => {
    return { title: "", startsAt: zonedDayAt(acct.timezone, 1, 11), durationMinutes: 30, location: "", agenda: "", projectId: "", attendeeIds: [] as string[] };
  });
  const [rid, setRid] = useState(newRequestId);
  const create = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/meetings`, { method: "POST", json: { requestId: rid, ...form, startsAt: zonedToIso(form.startsAt, acct.timezone) ?? "", projectId: form.projectId || null } }),
    onSuccess: () => { setRid(newRequestId()); setCreating(false); setForm((f) => ({ ...f, title: "", agenda: "", location: "", attendeeIds: [] })); refresh(); },
  });
  const fe = create.error instanceof ApiClientError ? create.error.fieldErrors ?? {} : {};
  const upcoming = (q.data?.meetings ?? []).filter((m) => m.status === "scheduled" && new Date(m.starts_at).getTime() + m.duration_minutes * 60000 >= now).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const past = (q.data?.meetings ?? []).filter((m) => !upcoming.includes(m));
  const openActions = (q.data?.meetings ?? []).flatMap((m) => m.actions.filter((a) => !a.done_at).map((a) => ({ ...a, meeting: m })));

  return (
    <>
      <PageHead eyebrow="Resources" title="Meetings & Decisions">
        <button className="btn primary" aria-expanded={creating} onClick={() => setCreating((c) => !c)}><CalendarPlus size={16} aria-hidden /> {creating ? "Cancel" : "Schedule a meeting"}</button>
      </PageHead>
      {creating && q.data && (
        <form className="card grid cols-2" style={{ gap: 12, marginBottom: 20 }} onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <label className="field" style={{ gridColumn: "1/-1" }}><span className="label">Title</span><input className="input" required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. February Valentine's edit kickoff" />{fe.title && <span className="err">{fe.title}</span>}</label>
          <label className="field"><span className="label">Starts ({acct.timezone})</span><input className="input" type="datetime-local" required value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />{fe.startsAt && <span className="err">{fe.startsAt}</span>}</label>
          <label className="field"><span className="label">Length</span><select className="input" value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) })}>{[15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select></label>
          <label className="field"><span className="label">Where</span><input className="input" maxLength={300} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Google Meet link, phone or the studio" /></label>
          <label className="field"><span className="label">Project (optional)</span><select className="input" value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}><option value="">Whole account</option>{projects.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <fieldset className="field" style={{ gridColumn: "1/-1", border: 0, padding: 0, margin: 0 }}>
            <legend className="label">Invite</legend>
            <div className="row" style={{ flexWrap: "wrap" }}>
              {q.data.people.filter((p) => p.id !== acct.user.id).map((p) => (
                <label key={p.id} className="chip"><input type="checkbox" checked={form.attendeeIds.includes(p.id)} onChange={(e) => setForm({ ...form, attendeeIds: e.target.checked ? [...form.attendeeIds, p.id] : form.attendeeIds.filter((x) => x !== p.id) })} /> {p.name} <span className="small muted">{p.side === "agency" ? "agency" : "client"}</span></label>
              ))}
            </div>
            {fe.attendeeIds && <span className="err">{fe.attendeeIds}</span>}
          </fieldset>
          <label className="field" style={{ gridColumn: "1/-1" }}><span className="label">Agenda</span><textarea className="input" rows={3} maxLength={4000} value={form.agenda} onChange={(e) => setForm({ ...form, agenda: e.target.value })} placeholder={"1. Review January results\n2. Agree Valentine's offers"} /></label>
          <div className="row"><button className="btn primary" disabled={create.isPending}>{create.isPending ? "Scheduling…" : "Schedule and invite"}</button><span className="small muted">Invites go out by email and in the portal.</span></div>
          {create.isError && !Object.keys(fe).length && <div className="err" role="alert">{errMsg(create.error)}</div>}
        </form>
      )}
      {q.isLoading && <Loading lines={5} />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (
        <div className="grid" style={{ gap: 20 }}>
          {openActions.length > 0 && (
            <section className="card" aria-labelledby="oa">
              <h2 id="oa">Open follow-ups</h2>
              <ul className="list">{openActions.map((a) => <li key={a.id} className="spread"><div><strong>{a.body}</strong><div className="small muted">{a.owner ?? "Unassigned"}{a.due_at && <> · due <When at={a.due_at} tz={acct.timezone} /></>} · from {a.meeting.title}</div></div><a className="btn sm" href={`#m-${a.meeting.id}`}>View meeting</a></li>)}</ul>
            </section>
          )}
          <section aria-labelledby="up" className="stack">
            <h2 id="up">Upcoming</h2>
            {upcoming.length === 0 ? <Empty>No meetings scheduled.</Empty> : upcoming.map((m) => <MeetingCard key={m.id} m={m} people={q.data.people} projects={projects.data?.items ?? []} onChange={refresh} />)}
          </section>
          <section aria-labelledby="pa" className="stack">
            <h2 id="pa">Past meetings and decisions</h2>
            {past.length === 0 ? <Empty>Decisions you record in meetings will be kept here.</Empty> : past.map((m) => <MeetingCard key={m.id} m={m} people={q.data.people} projects={projects.data?.items ?? []} onChange={refresh} />)}
          </section>
        </div>
      )}
      <style>{`.chip{display:inline-flex;gap:6px;align-items:center;padding:6px 10px;border:1px solid var(--line);border-radius:999px;cursor:pointer}.chip:has(input:checked){border-color:var(--pink);background:var(--panel)}`}</style>
    </>
  );
}

function MeetingCard({ m, people, projects, onChange }: { m: Meeting; people: Data["people"]; projects: { id: string; name: string }[]; onChange: () => void }) {
  const acct = useAccount();
  const [notes, setNotes] = useState(m.notes);
  const [item, setItem] = useState({ kind: "decision" as "decision" | "action", body: "", ownerUserId: "", dueAt: "" });
  const save = useMutation({ mutationFn: (status?: string) => api(`/api/portal/clients/${acct.accountId}/meetings/${m.id}`, { method: "PATCH", json: { requestId: newRequestId(), expectedRevision: m.revision, notes, ...(status ? { status } : {}) } }), onSuccess: onChange });
  const add = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/meetings/${m.id}/items`, { method: "POST", json: { requestId: newRequestId(), kind: item.kind, body: item.body, ownerUserId: item.kind === "action" && item.ownerUserId ? item.ownerUserId : null, dueAt: item.kind === "action" && item.dueAt ? zonedToIso(item.dueAt, acct.timezone) ?? "" : null } }),
    onSuccess: () => { setItem({ ...item, body: "" }); onChange(); },
  });
  const done = useMutation({ mutationFn: (v: { id: string; done: boolean }) => api(`/api/portal/clients/${acct.accountId}/meeting-items/${v.id}`, { method: "PATCH", json: { requestId: newRequestId(), done: v.done } }), onSuccess: onChange });
  const [now] = useState(() => Date.now());
  const live = new Date(m.starts_at).getTime() <= now;
  return (
    <article className="card stack" id={`m-${m.id}`} style={{ scrollMarginTop: 120 }}>
      <div className="spread">
        <div>
          <h3 style={{ margin: 0 }}>{m.title} {m.status !== "scheduled" && <span className={`badge ${m.status === "held" ? "green" : ""}`}>{m.status === "held" ? "Held" : "Cancelled"}</span>}</h3>
          <div className="small muted row" style={{ gap: 12, marginTop: 4 }}>
            <span><When at={m.starts_at} tz={acct.timezone} /> · {m.duration_minutes} min</span>
            {m.location && <span className="row" style={{ gap: 4 }}><MapPin size={13} aria-hidden />{/^https?:\/\//.test(m.location) ? <a href={m.location} target="_blank" rel="noreferrer noopener">Join link</a> : m.location}</span>}
            <span className="row" style={{ gap: 4 }}><Users size={13} aria-hidden />{m.attendees.length} {m.attendees.length === 1 ? "person" : "people"}</span>
            {m.project && <span>{m.project}</span>}
          </div>
        </div>
        {m.canEdit && m.status === "scheduled" && (
          <div className="row">
            {live && <button className="btn sm" onClick={() => save.mutate("held")} disabled={save.isPending}>Mark as held</button>}
            <button className="btn ghost sm" onClick={() => save.mutate("cancelled")} disabled={save.isPending}>Cancel meeting</button>
          </div>
        )}
      </div>
      <InviteCard id={m.id} accountId={acct.accountId} timezone={acct.timezone} invite={m.invitation} onChange={onChange} />
      {m.agenda && <div><div className="label">Agenda</div><p style={{ whiteSpace: "pre-wrap", margin: "4px 0 0" }}>{m.agenda}</p></div>}
      {(m.canEdit || m.notes) && (
        <div>
          <label className="label" htmlFor={`n-${m.id}`}>Notes</label>
          {m.canEdit ? (
            <div className="stack" style={{ gap: 6 }}>
              <textarea id={`n-${m.id}`} className="input" rows={3} maxLength={20000} value={notes} onChange={(e) => setNotes(e.target.value)} />
              {notes !== m.notes && <div className="row"><button className="btn sm primary" onClick={() => save.mutate(undefined)} disabled={save.isPending}>Save notes</button><button className="btn ghost sm" onClick={() => setNotes(m.notes)}>Discard</button></div>}
            </div>
          ) : <p style={{ whiteSpace: "pre-wrap", margin: "4px 0 0" }}>{m.notes}</p>}
        </div>
      )}
      {save.isError && <div className="err" role="alert">{errMsg(save.error)}</div>}
      <div className="grid cols-2" style={{ gap: 16 }}>
        <div>
          <div className="label">Decisions</div>
          {m.decisions.length === 0 ? <p className="small muted">None recorded.</p> : <ul className="list">{m.decisions.map((d) => <li key={d.id}>{d.body}</li>)}</ul>}
        </div>
        <div>
          <div className="label">Follow-ups</div>
          {m.actions.length === 0 ? <p className="small muted">None recorded.</p> : (
            <ul className="list">
              {m.actions.map((a) => (
                <li key={a.id} className="spread">
                  <span style={{ textDecoration: a.done_at ? "line-through" : undefined }}>{a.body}<span className="small muted"> · {a.owner ?? "Unassigned"}{a.due_at && <> · <When at={a.due_at} tz={acct.timezone} /></>}</span></span>
                  {a.task_id ? <Link className="btn sm ghost" href={`/w/${acct.accountId}/projects/${a.task_project_id}?task=${a.task_id}`}>Task · {STAGE_LABEL[a.task_stage ?? ""] ?? "Open"}</Link> : <span className="row">
                    {(a.owner_user_id === acct.user.id || !a.owner_user_id || acct.isPM) && <button className="btn sm ghost" aria-pressed={!!a.done_at} onClick={() => done.mutate({ id: a.id, done: !a.done_at })}><Check size={14} aria-hidden /> {a.done_at ? "Done" : "Mark done"}</button>}
                    {acct.isPM && <ToTask item={a} projectId={m.project_id} projects={projects} onDone={onChange} />}
                  </span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {m.status !== "cancelled" && (
        <form className="row" style={{ alignItems: "end", flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <label className="field"><span className="label">Record</span><select className="input" value={item.kind} onChange={(e) => setItem({ ...item, kind: e.target.value as "decision" | "action" })}><option value="decision">Decision</option><option value="action">Follow-up</option></select></label>
          <label className="field" style={{ flex: 1, minWidth: 220 }}><span className="label">{item.kind === "decision" ? "What was decided" : "What needs doing"}</span><input className="input" required maxLength={2000} value={item.body} onChange={(e) => setItem({ ...item, body: e.target.value })} /></label>
          {item.kind === "action" && <>
            <label className="field"><span className="label">Owner</span><select className="input" value={item.ownerUserId} onChange={(e) => setItem({ ...item, ownerUserId: e.target.value })}><option value="">Unassigned</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label className="field"><span className="label">Due ({acct.timezone})</span><input className="input" type="datetime-local" value={item.dueAt} onChange={(e) => setItem({ ...item, dueAt: e.target.value })} /></label>
          </>}
          <button className="btn" disabled={add.isPending}>Add</button>
          {add.isError && <span className="err" role="alert">{errMsg(add.error)}</span>}
          {done.isError && <span className="err" role="alert">{errMsg(done.error)}</span>}
        </form>
      )}
    </article>
  );
}

/** PM: track a follow-up as a project task. The follow-up then shows the task's status. */
function ToTask({ item, projectId, projects, onDone }: { item: Item; projectId: string | null; projects: { id: string; name: string }[]; onDone: () => void }) {
  const acct = useAccount();
  const [open, setOpen] = useState(false);
  const [project, setProject] = useState(projectId ?? "");
  const [rid] = useState(newRequestId);
  const m = useMutation({
    mutationFn: () => api(`/api/portal/clients/${acct.accountId}/meeting-items/${item.id}/task`, { method: "POST", json: { requestId: rid, projectId: project } }),
    onSuccess: () => { setOpen(false); onDone(); },
  });
  if (!open) return <button className="btn sm ghost" onClick={() => setOpen(true)}>Make task</button>;
  return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <label className="sr-only" htmlFor={`tp-${item.id}`}>Project for this task</label>
      <select id={`tp-${item.id}`} className="input" required value={project} onChange={(e) => setProject(e.target.value)}><option value="">Choose a project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <button className="btn sm primary" disabled={m.isPending || !project}>Add task</button>
      <button type="button" className="btn sm ghost" onClick={() => setOpen(false)}>Cancel</button>
      {m.isError && <span className="err" role="alert">{errMsg(m.error)}</span>}
    </form>
  );
}
