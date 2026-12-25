"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CircleAlert, Plus } from "lucide-react";
import { api } from "@/lib/client/api";
import type { Reply } from "@/lib/shared/json";
import { zonedToIso } from "@/lib/shared/zoned";
import type { lateInput, scheduleView } from "@/lib/server/services/agency/schedule";
import { ErrorState, Loading, SideBadge, STAGE_LABEL, When } from "@/components/ui";
import { useAgency } from "./AgencyShell";
import { DelayList } from "./Delays";
import { SchedulePlan } from "./SchedulePlan";
import { differs, GhostDate, RealisticMath, useRealistic } from "./Realistic";
import { AgencyHead, DateTime, Drawer, Field, local, NoClients, Problem, Seg, Sure, toHours, toMinutes, useClient, useDraft, useParams, useSave, Who } from "./ui";

type View = Reply<typeof scheduleView>;
type Task = View["tasks"][number];
const done = (t: Task) => ["complete", "cancelled"].includes(t.stage);

export function Schedule() {
  const { clients } = useAgency();
  const { client } = useClient(true);
  const [sp, set] = useParams();
  const view = (["plan", "late", "delays"].includes(sp.get("view") ?? "") ? sp.get("view") : "dates") as "dates" | "plan" | "late" | "delays";
  const id = client?.accountId;
  const q = useQuery({ queryKey: ["agency", "schedule", id], enabled: !!id, queryFn: () => api<View>(`/api/portal/agency/schedule?client=${id}`), refetchInterval: 60_000 });
  const d = q.data;
  const [raising, setRaising] = useState(false);
  /** The day a bar was moved to, carried into that task's own form. */
  const [asked, setAsked] = useState<{ task: string; day: string } | null>(null);
  const task = d?.tasks.find((t) => t.id === sp.get("task"));
  const learned = useRealistic(id).data;
  /** Realistic finishes that fall on another day than the official one. */
  const real = useMemo(() => Object.fromEntries((learned?.tasks ?? []).filter((r) => { const t = d?.tasks.find((x) => x.id === r.id); return t && !done(t) && differs(r.finish, t.client, d!.timezone); }).map((r) => [r.id, r.finish])), [learned, d]);
  const [why, setWhy] = useState<string | null>(null);
  const openDelays = d?.delays.filter((x) => !x.resolved_at && !x.voided_at).length;
  return (
    <>
      <AgencyHead title="Schedule & delays" eyebrow="Calendar" all={false}>{id && <>
        <Link className="btn" href={`/agency/calendar?client=${id}`}>Calendar</Link>
      </>}</AgencyHead>
      {!clients.length ? <NoClients /> : (
        <div className="ag-stack">
          <div className="ag-bar">
            <Seg label="View" value={view} onChange={(v) => set({ view: v === "dates" ? null : v, delay: null })} options={[{ id: "dates", label: "Dates" }, { id: "plan", label: "Plan" }, { id: "late", label: "If a brief is late" }, { id: "delays", label: "Delays", count: openDelays }]} />
            {view === "delays" && d && d.projects.length > 0 && <button className="btn sm" onClick={() => setRaising(true)}><Plus size={14} aria-hidden /> Record a delay</button>}
          </div>
          {q.isLoading && <Loading lines={6} />}
          {q.isError && !d && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {d?.problem && <div className="alert warn"><CircleAlert size={18} aria-hidden /><div>{d.problem} {d.isPM && <Link href={`/agency/admin?client=${id}`}>Set the working calendar</Link>}</div></div>}
          {d && view === "dates" && <Dates d={d} real={real} why={setWhy} open={(t) => set({ task: t }, true)} />}
          {d && view === "plan" && <SchedulePlan key={id} d={d} real={real} project={sp.get("project")} pick={(project) => set({ project })} setDate={(t, day) => { setAsked({ task: t, day }); set({ task: t }, true); }} />}
          {d && view === "late" && <Late key={id} d={d} />}
          {d && view === "delays" && <DelayList delays={d.delays} tz={d.timezone} now={d.asOf} isPM={d.isPM} marked={sp.get("delay")} />}
        </div>
      )}
      {d && task && <TaskPanel key={task.id} t={task} d={d} real={real[task.id]} why={() => setWhy(task.id)} day={asked?.task === task.id ? asked.day : undefined} onClose={() => { setAsked(null); set({ task: null }); }} />}
      {d && why && <RealisticMath key={why} client={d.client} taskId={why} tasks={d.tasks} tz={d.timezone} onClose={() => setWhy(null)} />}
      {d && raising && <RaiseDelay d={d} onClose={() => setRaising(false)} />}
    </>
  );
}

function Dates({ d, open, real, why }: { d: View; open: (id: string) => void; real: Record<string, string>; why: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const groups = d.projects.map((p) => ({ p, tasks: d.tasks.filter((t) => t.projectId === p.id && (all || !done(t))) })).filter((g) => g.tasks.length);
  return (
    <>
      <div className="ag-legend"><span><i data-mark="internal" /> Internal date</span><span><i data-mark="client" /> Date the client has</span><span><i data-mark="forecast" /> Forecast</span>{Object.keys(real).length > 0 && <span><i data-mark="ghost" /> Realistic finish</span>}<label className="ag-check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show finished work</label></div>
      {groups.length === 0 && <div className="empty">{d.tasks.length ? "Everything on the plan is finished." : <>No tasks yet. <Link href={`/w/${d.client.id}/projects`}>Create a project</Link></>}</div>}
      {groups.map(({ p, tasks }) => {
        const days = tasks.flatMap((t) => [t.internal, t.client, done(t) ? null : t.forecast, real[t.id]]).filter((x): x is string => !!x).map(Date.parse);
        const from = Math.min(...days, Date.parse(d.asOf)), to = Math.max(...days, from + 86400_000), pad = (to - from) * 0.03;
        const x = (iso: string) => ((Date.parse(iso) - from + pad) / (to - from + pad * 2)) * 100;
        return (
          <section key={p.id} className="ag-panel" aria-labelledby={`p-${p.id}`}>
            <h2 id={`p-${p.id}`}>{p.name}{!p.published && <span className="badge warn">Not shared</span>}<Link className="btn sm ghost" href={`/w/${d.client.id}/projects/${p.id}?tab=plan`}>Edit plan</Link></h2>
            <div className="table-wrap"><table className="table ag-dates">
              <thead><tr><th>Task</th><th>Internal</th><th>Client date</th><th>Forecast</th><th className="ag-track-h" aria-hidden><span>{new Date(from).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: d.timezone })}</span><span>{new Date(to).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: d.timezone })}</span></th></tr></thead>
              <tbody>{tasks.map((t) => {
                const waiting = d.proposals.find((k) => k.task_id === t.id && k.status === "proposed");
                return (
                  <tr key={t.id} data-done={done(t) || undefined}>
                    <td><button type="button" className="ag-link" onClick={() => open(t.id)}>{t.title}</button><span className="ag-meta"><SideBadge side={t.side} />{t.owner && <span>{t.owner}</span>}{!t.shared && <span>Private</span>}{waiting && <span className="badge pink">New date sent</span>}</span></td>
                    <td data-label="Internal"><When at={t.internal} tz={d.timezone} dateOnly /></td>
                    <td data-label="Client date"><When at={t.client} tz={d.timezone} dateOnly />{t.agreed && <span className="ag-meta">agreed</span>}{real[t.id] && <GhostDate finish={real[t.id]} tz={d.timezone} name={t.title} onOpen={() => why(t.id)} />}</td>
                    <td data-label="Forecast">{done(t) ? <span className="muted">{STAGE_LABEL[t.stage]}</span> : <span className={t.atRisk ? "ag-late" : ""}><When at={t.forecast} tz={d.timezone} dateOnly />{t.atRisk && <span className="ag-meta">after the client date</span>}</span>}</td>
                    <td className="ag-track-cell" aria-hidden><div className="ag-track"><i data-mark="now" style={{ left: `${x(d.asOf)}%` }} />
                      {!done(t) && t.client && t.forecast && t.atRisk && <u style={{ left: `${x(t.client)}%`, width: `${x(t.forecast) - x(t.client)}%` }} />}
                      {!done(t) && t.forecast && <i data-mark="forecast" style={{ left: `${x(t.forecast)}%` }} />}{real[t.id] && <i data-mark="ghost" style={{ left: `${x(real[t.id])}%` }} />}{t.internal && <i data-mark="internal" style={{ left: `${x(t.internal)}%` }} />}{t.client && <i data-mark="client" style={{ left: `${x(t.client)}%` }} />}</div></td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          </section>
        );
      })}
    </>
  );
}

function TaskPanel({ t, d, day, onClose, real, why }: { real?: string; why: () => void; t: Task; d: View; /** Chosen on the plan, not saved. */ day?: string; onClose: () => void }) {
  const { save, busy, error, fields } = useSave();
  const base = `/api/portal/clients/${d.client.id}/tasks/${t.id}`;
  const project = d.projects.find((p) => p.id === t.projectId)!;
  const pending = d.proposals.find((p) => p.task_id === t.id && p.status === "proposed");
  const clientSees = project.published && t.shared;
  const from = { internal: local(t.internal, d.timezone), hours: toHours(t.estimatedMinutes), due: local(t.original, d.timezone) };
  const dueFree = !t.agreed && !(t.original && clientSees);
  // Keep the time of day the task already has.
  const chosen = day ? `${day}T${local(t.internal ?? t.client, d.timezone).slice(11) || d.calendar?.close || "18:00"}` : "";
  const [f, setF] = useState({ ...from, ...(chosen && (t.side === "agency" ? { internal: chosen } : dueFree ? { due: chosen } : {})) });
  const [ask, setAsk, clear] = useDraft(`propose:${t.id}:${day ?? ""}`, { due: chosen, reason: "" });
  const changed = JSON.stringify(f) !== JSON.stringify(from);
  const past = [...d.history.filter((h) => h.task_id === t.id).map((h) => ({ id: h.id, at: h.changed_at, text: `${h.by} moved the ${h.field === "internal" ? "internal" : h.field === "agreed" ? "agreed" : "client"} date`, from: h.before_at, to: h.after_at, note: h.reason })),
    ...d.proposals.filter((p) => p.task_id === t.id).map((p) => ({ id: p.id, at: p.created_at, text: `${p.proposer} asked the client for a new date: ${{ proposed: "waiting", accepted: "accepted", declined: "declined", withdrawn: "withdrawn" }[p.status] ?? p.status}`, from: p.previous_due, to: p.proposed_due, note: [p.reason, p.decision_note].filter(Boolean).join(" · Client: ") }))].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <Drawer title={t.title} eyebrow={t.project} badge={<span className="row"><SideBadge side={t.side} /><span className="badge">{STAGE_LABEL[t.stage]}</span></span>} onClose={onClose}>
      <div className="ag-stack">
        <dl className="ag-facts">
          <div><dt>First date given</dt><dd><When at={t.original} tz={d.timezone} /></dd></div>
          <div><dt>Agreed with client</dt><dd>{t.agreed ? <When at={t.agreed} tz={d.timezone} /> : "No change agreed"}</dd></div>
          <div><dt>Forecast</dt><dd>{done(t) ? <>Finished <When at={t.actual} tz={d.timezone} /></> : <><When at={t.forecast} tz={d.timezone} />{t.atRisk && <span className="ag-late"> late</span>}</>}</dd></div>
          {real && <div><dt>Realistic</dt><dd><GhostDate finish={real} tz={d.timezone} name={t.title} onOpen={why} /></dd></div>}
          <div><dt>Owner</dt><dd><Who name={t.owner} /></dd></div>
        </dl>
        {chosen && !done(t) && <div className="alert small">The day you chose on the plan is filled in below. Nothing has changed yet.</div>}
        <Problem text={error} />
        {!done(t) && (t.side === "agency" || d.isPM) && <div className="ag-actions">{t.stage === "planned" && t.side === "agency" && <button className="btn" disabled={busy} onClick={() => void save(base, "PATCH", { expectedRevision: t.revision, stage: "in_progress" }, "Started.")}>Start</button>}<button className="btn primary" disabled={busy} onClick={() => void save(base, "PATCH", { expectedRevision: t.revision, stage: "complete" }, "Marked as done.")}>Mark as done</button></div>}
        {t.briefId && <Link className="btn sm" href={`/agency/intake?client=${d.client.id}&brief=${t.briefId}`}>Open the brief</Link>}
        {d.isPM && !done(t) && (
          <form className="ag-block" onSubmit={(e) => { e.preventDefault(); void save(base, "PATCH", { expectedRevision: t.revision, internalDue: f.internal ? zonedToIso(f.internal, d.timezone) : null, estimatedMinutes: toMinutes(f.hours), ...(dueFree && f.due !== from.due ? { due: f.due ? zonedToIso(f.due, d.timezone) : null } : {}) }, "Dates saved."); }}>
            <h3>Agency dates</h3>
            <Field label="Internal date" hint="Never shown to the client. Set it earlier than theirs to leave room for review." error={fields.internalDue}><DateTime tz={d.timezone} value={f.internal} onChange={(internal) => setF({ ...f, internal })} /></Field>
            {dueFree && <Field label="Client date" hint={clientSees ? undefined : "You can change this freely until the client sees it."} error={fields.due}><DateTime tz={d.timezone} value={f.due} onChange={(due) => setF({ ...f, due })} /></Field>}
            <Field label="Estimated hours"><input className="input" type="number" min={0} step={0.25} value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></Field>
            {changed && <div className="ag-actions"><button className="btn primary" disabled={busy}>Save</button><button type="button" className="btn" onClick={() => setF(from)}>Undo</button></div>}
          </form>
        )}
        {!done(t) && clientSees && t.client && (pending ? (
          <div className="ag-block ag-key"><h3>Waiting for the client</h3><p>New date: <strong><When at={pending.proposed_due} tz={d.timezone} /></strong></p><p className="ag-meta">{pending.proposer}: {pending.reason}</p>{d.isPM && <Sure className="btn sm" ask="Take back this date?" yes="Withdraw" busy={busy} onYes={() => void save(`/api/portal/agency/proposals/${pending.id}`, "DELETE", {}, "Withdrawn. The current date stays.")}>Withdraw</Sure>}</div>
        ) : (
          <form className="ag-block" onSubmit={async (e) => { e.preventDefault(); if (await save(`${base}/date-proposals`, "POST", { proposedDue: zonedToIso(ask.due, d.timezone) ?? "", reason: ask.reason }, "Sent to the client.")) clear({ due: "", reason: "" }); }}>
            <h3>Ask the client for a new date</h3>
            <p className="ag-meta">Their date moves only when they accept.</p>
            <Field label="New date" error={fields.proposedDue}><DateTime required tz={d.timezone} value={ask.due} onChange={(due) => setAsk({ ...ask, due })} /></Field>
            <Field label="Reason" error={fields.reason}><textarea className="input" required maxLength={1000} value={ask.reason} onChange={(e) => setAsk({ ...ask, reason: e.target.value })} /></Field>
            <div className="ag-actions"><button className="btn primary" disabled={busy}>Send to client</button></div>
          </form>
        ))}
        {past.length > 0 && <details className="ag-more"><summary>Date history ({past.length})</summary><ul className="ag-log">{past.map((h) => <li key={h.id}><span>{h.text}</span><When at={h.at} tz={d.timezone} /><p><When at={h.from} tz={d.timezone} dateOnly /> to <When at={h.to} tz={d.timezone} dateOnly />{h.note && `. ${h.note}`}</p></li>)}</ul></details>}
      </div>
    </Drawer>
  );
}

/** What a late client input would move. It only calculates; nothing changes until a new date is sent and accepted. */
function Late({ d }: { d: View }) {
  const { say } = useAgency();
  const inputs = d.tasks.filter((t) => t.side === "client" && !done(t));
  const [id, setId] = useState((inputs.find((t) => t.step === "brief") ?? inputs[0])?.id ?? "");
  const [days, setDays] = useState(3);
  const q = useQuery({ queryKey: ["agency", "late", id, days], enabled: !!id && days >= 1 && days <= 60, placeholderData: (was) => was, queryFn: () => api<Reply<typeof lateInput>>("/api/portal/agency/schedule", { method: "POST", json: { taskId: id, days } }) });
  const [skip, setSkip] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const { save, busy, error } = useSave();
  if (!inputs.length) return <div className="empty">The client has no unfinished inputs, so nothing can arrive late.</div>;
  const task = inputs.find((t) => t.id === id);
  const moved = (q.data?.changed ?? []).filter((c) => c.id !== id);
  const breaks = moved.filter((c) => c.breaks);
  const canAsk = (tid: string) => { const t = d.tasks.find((x) => x.id === tid); return !!t && t.shared && !!d.projects.find((p) => p.id === t.projectId)?.published && !d.proposals.some((p) => p.task_id === tid && p.status === "proposed"); };
  const ask = breaks.filter((c) => canAsk(c.id) && !skip.includes(c.id));
  async function send() {
    let sent = 0;
    for (const c of ask) { if (!(await save(`/api/portal/clients/${d.client.id}/tasks/${c.id}/date-proposals`, "POST", { proposedDue: c.after, reason }))) break; sent++; }
    if (sent) say(`${sent} new ${sent === 1 ? "date" : "dates"} sent to the client.`);
    if (sent === ask.length) setReason("");
  }
  return (
    <div className="ag-late-view">
      <section className="ag-panel ag-form" aria-label="What if">
        <Field label="If this arrives late"><select className="input" value={id} onChange={(e) => { setId(e.target.value); setSkip([]); }}>{inputs.map((t) => <option key={t.id} value={t.id}>{t.title} ({t.project})</option>)}</select></Field>
        <Field label={`By ${days} working ${days === 1 ? "day" : "days"}`}><input type="range" min={1} max={15} value={days} onChange={(e) => setDays(Number(e.target.value))} /></Field>
        <p className="ag-meta">Due <When at={task?.client} tz={d.timezone} />. This only calculates. No date changes here.</p>
      </section>
      <section className="ag-panel" aria-live="polite" aria-busy={q.isFetching}>
        {q.isLoading && <Loading />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data && (
          <>
            <h2>{moved.length === 0 ? "Nothing else moves" : `${moved.length} later ${moved.length === 1 ? "task moves" : "tasks move"}${breaks.length ? `, ${breaks.length} past the client’s date` : ", all still inside the client’s dates"}`}</h2>
            <ul className="ag-moves">{moved.map((c) => (
              <li key={c.id} data-breaks={c.breaks || undefined}>
                {c.breaks && canAsk(c.id) && d.isPM ? <input type="checkbox" aria-label={`Ask for a new date for ${c.title}`} checked={!skip.includes(c.id)} onChange={() => setSkip(skip.includes(c.id) ? skip.filter((s) => s !== c.id) : [...skip, c.id])} /> : <span />}
                <span><strong>{c.title}</strong><span className="ag-meta"><SideBadge side={c.side} />{c.breaks && <span className="ag-late">Client expects <When at={c.client} tz={d.timezone} dateOnly /></span>}</span></span>
                <span className="ag-shift"><When at={c.before} tz={d.timezone} dateOnly /><ArrowRight size={14} aria-label="moves to" /><b><When at={c.after} tz={d.timezone} dateOnly /></b></span>
              </li>))}</ul>
            {d.isPM && ask.length > 0 && (
              <form className="ag-form ag-rule" onSubmit={(e) => { e.preventDefault(); void send(); }}>
                <Field label="Ask the client to accept the later dates" hint="Each date moves only if they accept it."><input className="input" required maxLength={1000} placeholder="Why the dates need to move" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
                <Problem text={error} />
                <div className="ag-actions"><button className="btn primary" disabled={busy}>Send {ask.length} new {ask.length === 1 ? "date" : "dates"}</button></div>
              </form>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function RaiseDelay({ d, onClose }: { d: View; onClose: () => void }) {
  const { save, busy, error, fields } = useSave();
  const [f, setF, reset] = useDraft(`raise:${d.client.id}`, { project: d.projects[0]?.id ?? "", task: "", side: "agency", cause: "", next: "", due: "" });
  const task = d.tasks.find((t) => t.id === f.task);
  const seen = d.projects.find((p) => p.id === f.project)?.published && (!task || task.shared);
  return (
    <Drawer title="Record a delay" eyebrow={d.client.name} onClose={onClose}>
      <form className="ag-form" onSubmit={async (e) => { e.preventDefault(); if (await save(`/api/portal/clients/${d.client.id}/blockers`, "POST", { projectId: f.project, taskId: f.task || null, side: f.side, cause: f.cause, nextAction: f.next, dueAt: zonedToIso(f.due, d.timezone) ?? "" }, "Delay recorded.")) { reset({ ...f, cause: "", next: "", due: "", task: "" }); onClose(); } }}>
        <Field label="Project"><select className="input" required value={f.project} onChange={(e) => setF({ ...f, project: e.target.value, task: "" })}>{d.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Task (optional)"><select className="input" value={f.task} onChange={(e) => setF({ ...f, task: e.target.value })}><option value="">The whole project</option>{d.tasks.filter((t) => t.projectId === f.project && !done(t)).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>
        <Field label="Whose side"><select className="input" value={f.side} onChange={(e) => setF({ ...f, side: e.target.value })}><option value="agency">Agency</option><option value="client">Client</option><option value="external">Someone else</option></select></Field>
        <Field label="What is stuck, and why" error={fields.cause}><textarea className="input" required maxLength={1000} value={f.cause} onChange={(e) => setF({ ...f, cause: e.target.value })} /></Field>
        <Field label="What would unblock it" error={fields.nextAction}><input className="input" required maxLength={500} value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} /></Field>
        <Field label="Needed by" hint={d.timezone} error={fields.dueAt}><DateTime required tz={d.timezone} value={f.due} onChange={(due) => setF({ ...f, due })} /></Field>
        <p className="ag-meta">{seen ? "The client can see this and gets an email." : "The client can’t see this work, so they won’t be told."}</p>
        <Problem text={error} />
        <div className="ag-actions"><button className="btn primary" disabled={busy}>Record delay</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Drawer>
  );
}
