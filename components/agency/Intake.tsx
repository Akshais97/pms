"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BellRing, CalendarPlus, ChevronRight, FileText, Plus } from "lucide-react";
import { api } from "@/lib/client/api";
import { agencyData } from "@/lib/client/agency-data";
import type { Reply } from "@/lib/shared/json";
import type { intakeDetail, intakeList } from "@/lib/server/services/agency/intake";
import { FIELD_LABELS, MONTHLY_REQUIRED, ONE_OFF_REQUIRED } from "@/lib/shared/brief";
import { zonedToIso } from "@/lib/shared/zoned";
import { ErrorState, Loading, When } from "@/components/ui";
import { useAgency } from "./AgencyShell";
import { Inputs, ReviewRing } from "./pictures";
import { AgencyHead, DateTime, Drawer, Due, Field, local, money, monthName, NoClients, PersonSelect, Problem, Seg, Sure, toHours, toMinutes, useClient, useDraft, useParams, useSave, Who } from "./ui";

type List = Reply<typeof intakeList>;
type Item = List["items"][number];
type Detail = Reply<typeof intakeDetail>;
export const BRIEF_STATE: Record<string, { label: string; tone: string }> = {
  draft: { label: "Waiting for client", tone: "client" }, shared_partial: { label: "Partly sent", tone: "warn" }, submitted: { label: "To review", tone: "pink" }, clarification_requested: { label: "Back with client", tone: "client" },
  accepted: { label: "Accepted", tone: "green" }, declined: { label: "Declined", tone: "" }, cancelled: { label: "Cancelled", tone: "" },
};
const State = ({ s }: { s: string }) => <span className={`badge ${BRIEF_STATE[s]?.tone ?? ""}`}>{BRIEF_STATE[s]?.label ?? s}</span>;
const laneOf = (b: Item) => (b.amend_requested_at || ["submitted", "shared_partial"].includes(b.status) ? "review" : ["draft", "clarification_requested"].includes(b.status) ? "client" : b.status === "accepted" ? "accepted" : "closed");
const LANES = [{ id: "review", title: "To review", hint: "Accept, ask for clarification or decline" }, { id: "client", title: "With the client", hint: "Waiting for inputs" }, { id: "accepted", title: "Accepted", hint: "Assign the work" }] as const;

export function Intake() {
  const { clients } = useAgency();
  const { client } = useClient();
  const [sp, set] = useParams();
  const view = sp.get("view") === "closed" ? "closed" : "open";
  const from = agencyData.intake(client?.accountId);
  const q = useQuery({ queryKey: from.queryKey, queryFn: () => api<List>(from.url), refetchInterval: 30_000 });
  const [asking, setAsking] = useState<{ projectId?: string } | null>(null);
  const items = q.data?.items ?? [];
  const pm = q.data?.clients.some((c) => c.isPM && (!client || c.id === client.accountId));
  const closed = items.filter((b) => laneOf(b) === "closed");
  const brief = sp.get("brief");
  return (
    <>
      <AgencyHead title="Brief intake" eyebrow="Approvals">{pm && <button className="btn primary" onClick={() => setAsking({})}><Plus size={16} aria-hidden /> Request a brief</button>}</AgencyHead>
      {!clients.length ? <NoClients /> : (
        <div className="ag-stack">
          {q.isLoading && <Loading lines={5} />}
          {q.isError && !q.data && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {q.data && pm && q.data.unasked.length > 0 && (
            <details className="ag-panel ag-strip ag-more"><summary>
              <h2 id="unasked"><CalendarPlus size={18} aria-hidden /> Campaigns without a brief request<span className="ag-n">{q.data.unasked.length}</span></h2></summary>
              <ul>{q.data.unasked.map((p) => <li key={p.id}><span><strong>{p.name}</strong><small>{!client && `${p.client} · `}{monthName(p.period)}</small></span><button className="btn sm" onClick={() => setAsking({ projectId: p.id })}>Request brief</button></li>)}</ul>
            </details>
          )}
          {q.data && (
            <>
              <Seg label="Show" value={view} onChange={(v) => set({ view: v === "closed" ? v : null })} options={[{ id: "open", label: "Open and accepted", count: items.length - closed.length }, { id: "closed", label: "Declined or cancelled", count: closed.length }]} />
              {view === "closed" ? (closed.length ? <ul className="ag-cards ag-cards-wide">{closed.map((b) => <Card key={b.id} b={b} data={q.data!} many={!client} open={() => set({ brief: b.id }, true)} />)}</ul> : <div className="empty">Nothing has been declined or cancelled.</div>) : (
                <div className="ag-lanes" data-n="3">
                  {LANES.map((l) => {
                    const rows = items.filter((b) => laneOf(b) === l.id);
                    if (l.id === "accepted") rows.sort((a, b) => (b.accepted_at ?? "").localeCompare(a.accepted_at ?? ""));
                    return (
                      <section key={l.id} className="ag-lane" aria-label={l.title}>
                        <header><h2>{l.title}<span className="ag-n">{rows.length}</span></h2><p>{l.hint}</p></header>
                        {rows.length ? <ul className="ag-cards">{rows.map((b) => <Card key={b.id} b={b} data={q.data!} many={!client && clients.length > 1} open={() => set({ brief: b.id }, true)} />)}</ul> : <p className="ag-none">{l.id === "review" ? "Nothing to review." : l.id === "client" ? "The client owes nothing." : "No accepted briefs yet."}</p>}
                      </section>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}
      {brief && <BriefPanel key={brief} id={brief} list={q.data} onClose={() => set({ brief: null })} />}
      {asking && q.data && <AskBrief data={q.data} clientId={client?.accountId} projectId={asking.projectId} onClose={() => setAsking(null)} />}
    </>
  );
}

function Card({ b, data, many, open }: { b: Item; data: List; many: boolean; open: () => void }) {
  const tz = data.clients.find((c) => c.id === b.account_id)?.timezone;
  const reviewing = b.status === "submitted";
  return (
    <li>
      <button type="button" className="ag-card" data-hand-link onClick={open}>
        <span className="ag-card-top"><State s={b.status} />{b.amend_requested_at && <span className="badge pink">Change asked</span>}{b.kind === "one_off" && <span className="badge">Request</span>}</span>
        <strong>{b.title}</strong>
        <span className="ag-meta">{many && <b>{b.client}</b>}<span>{b.project ?? "No project yet"}</span></span>
        {["draft", "shared_partial", "submitted", "clarification_requested"].includes(b.status) && <Inputs kind={b.kind} missing={b.missing} />}
        {b.review && <ReviewRing {...b.review} />}
        {b.closed_reason && <span className="ag-meta ag-clip2">{b.closed_reason}</span>}
        <span className="ag-card-foot">
          {b.status === "accepted" ? <span>Accepted <When at={b.accepted_at} tz={tz} dateOnly /></span> : ["declined", "cancelled"].includes(b.status) ? null : <span>{reviewing ? "Review by " : "Due "}<Due at={reviewing ? b.review_due_at : b.due_at} now={data.asOf} tz={tz} /></span>}
          {b.assignee ? <Who name={b.assignee} quiet /> : null}
          {b.published === false && <span className="badge warn">Not shared</span>}
        </span>
      </button>
    </li>
  );
}

function AskBrief({ data, clientId, projectId, onClose }: { data: List; clientId?: string; projectId?: string; onClose: () => void }) {
  const { say } = useAgency();
  const { save, busy, error, fields } = useSave();
  const pm = data.clients.filter((c) => c.isPM);
  const from = data.unasked.find((p) => p.id === projectId);
  /** The template's brief day, two months before the campaign. A date already past is left for the PM to choose. */
  const dueFor = (period: string | null | undefined) => {
    if (!period) return "";
    const [y, m] = period.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 3, data.briefDay));
    return d.getTime() > Date.parse(data.asOf) ? `${d.toISOString().slice(0, 10)}T18:00` : "";
  };
  const [f, setF] = useState({ client: from?.account_id ?? clientId ?? (pm.length === 1 ? pm[0].id : ""), project: projectId ?? "", title: from ? `${monthName(from.period)} brief` : "", due: dueFor(from?.period), owner: "" });
  const c = data.clients.find((x) => x.id === f.client);
  const contacts = data.contacts.filter((x) => x.account_id === f.client);
  const projects = data.projects.filter((p) => p.account_id === f.client);
  const pick = (id: string) => {
    const u = data.unasked.find((p) => p.id === id);
    setF({ ...f, project: id, title: f.title || (u ? `${monthName(u.period)} brief` : ""), due: f.due || dueFor(u?.period) });
  };
  return (
    <Drawer title="Request a brief" eyebrow="The client gets an email and a task" onClose={onClose}>
      <form className="ag-form" onSubmit={async (e) => {
        e.preventDefault();
        if (await save(`/api/portal/clients/${f.client}/briefs`, "POST", { projectId: f.project, kind: "monthly", title: f.title, dueAt: f.due ? zonedToIso(f.due, c!.timezone) ?? undefined : undefined, ownerUserId: f.owner || undefined })) { say("Brief requested."); onClose(); }
      }}>
        <Field label="Client"><select className="input" required value={f.client} onChange={(e) => setF({ ...f, client: e.target.value, project: "", owner: "" })}><option value="">Choose a client</option>{pm.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="Project" hint={f.client && !projects.length ? <>No projects yet. <Link href={`/w/${f.client}/projects`}>Create the monthly campaign first.</Link></> : undefined} error={fields.projectId}><select className="input" required disabled={!f.client} value={f.project} onChange={(e) => pick(e.target.value)}><option value="">Choose a project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Title" error={fields.title}><input className="input" required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Due" hint={`Monthly briefs are due on the ${data.briefDay}${data.briefDay === 22 ? "nd" : "th"}, two months before the campaign.${c ? ` Time zone: ${c.timezone}.` : ""}`} error={fields.dueAt}><DateTime required tz={c?.timezone ?? ""} value={f.due} onChange={(due) => setF({ ...f, due })} /></Field>
        <Field label="Who fills it in" hint={f.client && !contacts.length ? "Nobody from this client can sign in yet. Invite them in Admin." : "Leave open and anyone on the client’s side can fill it in."}><PersonSelect people={contacts} value={f.owner} none="Anyone from the client" onChange={(owner) => setF({ ...f, owner })} disabled={!f.client} /></Field>
        <Problem text={error} />
        <div className="ag-actions"><button className="btn primary" disabled={busy}>{busy ? "Sending…" : "Send request"}</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Drawer>
  );
}

function BriefPanel({ id, list, onClose }: { id: string; list?: List; onClose: () => void }) {
  const q = useQuery({ queryKey: ["agency", "brief", id], queryFn: () => api<Detail>(`/api/portal/agency/intake/${id}`) });
  const b = q.data;
  return (
    <Drawer wide title={b?.title ?? "Brief"} eyebrow={b?.client} badge={b && <State s={b.status} />} onClose={onClose}>
      {q.isLoading && <Loading />}
      {q.isError && !b && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {b && <BriefBody key={`${b.id}-${b.status}`} b={b} people={list?.people[b.clientId] ?? []} contacts={list?.contacts.filter((c) => c.account_id === b.clientId) ?? []} projects={list?.projects.filter((p) => p.account_id === b.clientId) ?? []} />}
    </Drawer>
  );
}

type Body = { b: Detail; people: List["people"][string]; contacts: List["contacts"]; projects: List["projects"] };
function BriefBody({ b, people, contacts, projects }: Body) {
  const { save, busy, error } = useSave();
  const act = (payload: Record<string, unknown>, done: string) => save(`/api/portal/agency/intake/${b.id}`, "POST", payload, done);
  const sub = b.submissions.at(-1) as { seq: number; fields: Record<string, unknown>; missing: string[]; submitted_at: string; submitted_by: string } | undefined;
  const waiting = ["draft", "shared_partial", "clarification_requested"].includes(b.status);
  const closed = !!b.closed_at;
  return (
    <div className="ag-stack">
      <dl className="ag-facts">
        <div><dt>Project</dt><dd>{b.project_id ? <Link href={`/w/${b.clientId}/projects/${b.project_id}`}>{b.project_name ?? "Open project"}</Link> : "None yet"}</dd></div>
        {!closed && b.status !== "accepted" && <div><dt>{b.status === "submitted" ? "Review by" : "Client due"}</dt><dd><Due at={b.status === "submitted" ? b.review_due_at : b.clarification_due_at ?? b.due_at} now={b.asOf} tz={b.timezone} /></dd></div>}
        {b.accepted_at && <div><dt>Accepted</dt><dd><When at={b.accepted_at} tz={b.timezone} /></dd></div>}
        <div><dt>Looked after by</dt><dd>{b.isPM && !closed ? <PersonSelect aria-label="Who looks after this brief" people={people} disabled={busy} value={b.assignee_user_id ?? ""} none="Project manager" onChange={(v) => void act({ action: "assign", userId: v || null }, v ? "Assigned." : "Back with the project manager.")} /> : <Who name={people.find((p) => p.id === b.assignee_user_id)?.name ?? "Project manager"} />}</dd></div>
      </dl>
      <Problem text={error} />
      {closed && <div className="alert"><div><strong>{BRIEF_STATE[b.status]?.label}</strong> <When at={b.closed_at} tz={b.timezone} />{b.closed_reason && <p>{b.closed_reason}</p>}{b.isPM && <button className="btn sm" disabled={busy} onClick={() => void act({ action: "reopen", expectedRevision: b.revision }, "Brief reopened.")}>Reopen</button>}</div></div>}
      {!closed && b.amend_requested_at && <Amend b={b} asked />}
      {!closed && ["submitted", "shared_partial"].includes(b.status) && sub && (b.isPM ? <Review b={b} sub={sub} projects={projects} /> : <div className="alert small">A project manager reviews this brief.</div>)}
      {!closed && waiting && <Chase b={b} contacts={contacts} />}
      {b.plan && !closed && <Assign b={b} people={people} />}
      {sub && <Submission b={b} sub={sub} />}
      {!sub && !closed && <div className="empty">The client hasn’t sent anything yet. Their private draft stays with them until they share it.</div>}
      <History b={b} />
      {!closed && b.isPM && (b.status === "accepted" ? !b.amend_requested_at && <details className="ag-more"><summary>Open this brief for changes</summary><Amend b={b} /></details> : <details className="ag-more"><summary>{b.kind === "one_off" ? "Decline this request" : "Cancel this brief"}</summary><Close b={b} /></details>)}
    </div>
  );
}

const say = (k: string, v: unknown) => {
  if (typeof v === "string") return v || "Not given";
  if (!v || typeof v !== "object") return "Not given";
  const o = v as { mode?: string; text?: string; amountMinor?: number; currency?: string };
  if (k === "budget") return o.mode === "paid" ? (o.amountMinor ? money(o.amountMinor, o.currency ?? "INR") : "Paid, amount not given") : o.mode === "none" ? "No paid spend" : "Not known yet";
  return o.mode === "none" ? (k === "offers" ? "No offer" : "No relevant dates") : o.text || "Not given";
};
function Submission({ b, sub }: { b: Detail; sub: { seq: number; fields: Record<string, unknown>; missing: string[]; submitted_at: string; submitted_by: string } }) {
  const files = b.files as { id: string; filename: string }[];
  return (
    <section className="ag-block" aria-labelledby="sub-h">
      <h3 id="sub-h">What the client sent</h3>
      <p className="ag-meta">{sub.submitted_by} · <When at={sub.submitted_at} tz={b.timezone} />{sub.seq > 1 && ` · version ${sub.seq}`}</p>
      <dl className="ag-answers">{Object.entries(sub.fields).map(([k, v]) => <div key={k}><dt>{FIELD_LABELS[k] ?? k}</dt><dd>{say(k, v)}</dd></div>)}</dl>
      {sub.missing.length > 0 && <div className="alert warn small">Still missing: {sub.missing.map((m) => FIELD_LABELS[m] ?? m).join(", ")}</div>}
      {files.length > 0 && <ul className="ag-files">{files.map((f) => <li key={f.id}><a href={`/api/portal/clients/${b.clientId}/files/${f.id}/download`}><FileText size={15} aria-hidden />{f.filename}</a></li>)}</ul>}
    </section>
  );
}

function Review({ b, sub, projects }: { b: Detail; sub: { missing: string[] }; projects: List["projects"] }) {
  const { save, busy, error, fields } = useSave();
  const all: readonly string[] = b.kind === "one_off" ? ONE_OFF_REQUIRED : MONTHLY_REQUIRED;
  const supplied = all.filter((k) => !sub.missing.includes(k));
  const partial = b.status === "shared_partial";
  const [f, setF, reset] = useDraft(`review:${b.id}`, { outcome: "accepted" as "accepted" | "clarification_requested", ok: supplied, ask: sub.missing.filter((m) => all.includes(m)), reason: "", due: "", mode: "create" as "create" | "link", project: "", template: "blank" as "blank" | "campaign", name: "", period: "" });
  const flip = (list: string[], k: string) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
  const place = f.outcome === "accepted" && !b.project_id && !partial;
  return (
    <form className="ag-block ag-key" aria-label="Review this brief" onSubmit={async (e) => {
      e.preventDefault();
      const accept = f.outcome === "accepted";
      const r = await save(`/api/portal/clients/${b.clientId}/briefs/${b.id}/reviews`, "POST", {
        expectedRevision: b.revision, outcome: f.outcome, acceptedFields: accept ? (partial ? f.ok : [...supplied]) : [], requestedFields: accept ? [] : f.ask, reason: f.reason || undefined,
        inputDueAt: !accept && f.due ? zonedToIso(f.due, b.timezone) ?? undefined : undefined,
        project: place ? (f.mode === "link" ? { mode: "link", projectId: f.project } : { mode: "create", template: f.template, name: f.name || undefined, period: f.period || undefined }) : undefined,
      }, accept ? (partial ? "Inputs accepted." : "Brief accepted. Assign the work next.") : "Sent back to the client.");
      if (r) reset({ ...f, reason: "", due: "" });
    }}>
      <h3>Your review</h3>
      <Seg label="Decision" value={f.outcome} onChange={(outcome) => setF({ ...f, outcome })} options={[{ id: "accepted", label: partial ? "Accept some inputs" : "Accept" }, { id: "clarification_requested", label: "Ask for clarification" }]} />
      {f.outcome === "accepted" && partial && <Checks legend="Accept these inputs, so work on them can start" options={supplied} value={f.ok} onChange={(k) => setF({ ...f, ok: flip(f.ok, k) })} error={fields.acceptedFields} />}
      {place && (
        <div className="ag-form">
          <Seg label="Where the work goes" value={f.mode} onChange={(mode) => setF({ ...f, mode })} options={[{ id: "create", label: "Create a project" }, { id: "link", label: "Add to a project" }]} />
          {f.mode === "link" ? <Field label="Project" error={fields.project}><select className="input" required value={f.project} onChange={(e) => setF({ ...f, project: e.target.value })}><option value="">Choose a project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field> : (
            <div className="ag-cols">
              <Field label="Name"><input className="input" maxLength={200} placeholder={b.title} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
              <Field label="Start from"><select className="input" value={f.template} onChange={(e) => setF({ ...f, template: e.target.value as "blank" | "campaign" })}><option value="blank">Empty project</option><option value="campaign">Monthly campaign steps</option></select></Field>
              <Field label={f.template === "campaign" ? "Campaign month" : "Month (optional)"} error={fields.period}><input className="input" type="month" required={f.template === "campaign"} value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })} /></Field>
            </div>
          )}
        </div>
      )}
      {f.outcome === "clarification_requested" && (
        <>
          <Checks legend="Which inputs need work" options={[...all]} value={f.ask} onChange={(k) => setF({ ...f, ask: flip(f.ask, k) })} error={fields.requestedFields} />
          <Field label="What the client should change" error={fields.reason}><textarea className="input" required maxLength={2000} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <Field label="Needed by" hint={b.timezone} error={fields.inputDueAt}><DateTime required tz={b.timezone} value={f.due} onChange={(due) => setF({ ...f, due })} /></Field>
        </>
      )}
      <Problem text={error} />
      <div className="ag-actions"><button className="btn primary" disabled={busy}>{busy ? "Saving…" : f.outcome === "accepted" ? (partial ? "Accept these inputs" : "Accept brief") : "Send back to client"}</button></div>
    </form>
  );
}
function Checks({ legend, options, value, onChange, error }: { legend: string; options: string[]; value: string[]; onChange: (k: string) => void; error?: string }) {
  return <fieldset className="ag-checks"><legend className="label">{legend}</legend>{options.map((k) => <label key={k} data-on={value.includes(k) || undefined}><input type="checkbox" checked={value.includes(k)} onChange={() => onChange(k)} />{FIELD_LABELS[k] ?? k}</label>)}{error && <span className="err">{error}</span>}</fieldset>;
}

function Chase({ b, contacts }: { b: Detail; contacts: List["contacts"] }) {
  const { save, busy, error, fields } = useSave();
  const [note, setNote, clearNote] = useDraft(`chase:${b.id}`, "");
  const [due, setDue] = useState(local(b.due_at, b.timezone));
  const [owner, setOwner] = useState(b.owner_user_id ?? "");
  const url = `/api/portal/agency/intake/${b.id}`;
  const canMove = b.isPM && ["draft", "shared_partial"].includes(b.status);
  const changed = due !== local(b.due_at, b.timezone) || owner !== (b.owner_user_id ?? "");
  return (
    <section className="ag-block" aria-labelledby="chase-h">
      <h3 id="chase-h">Waiting on the client</h3>
      <form className="ag-form" onSubmit={async (e) => { e.preventDefault(); if (await save(url, "POST", { action: "chase", note: note || undefined }, "Reminder sent.")) clearNote(""); }}>
        <Field label="Add a line to the reminder (optional)"><input className="input" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder={`Goes to ${contacts.find((c) => c.id === b.owner_user_id)?.name ?? "everyone on the client’s side"}`} /></Field>
        <div className="ag-actions"><button className="btn primary" disabled={busy}><BellRing size={15} aria-hidden /> Send reminder</button></div>
      </form>
      {canMove && (
        <form className="ag-form ag-rule" onSubmit={(e) => { e.preventDefault(); void save(url, "POST", { action: "reschedule", expectedRevision: b.revision, dueAt: due ? zonedToIso(due, b.timezone) : null, ownerUserId: owner || null }, "Brief updated. The client was told."); }}>
          <div className="ag-cols">
            <Field label="Due" error={fields.dueAt}><DateTime tz={b.timezone} value={due} onChange={setDue} /></Field>
            <Field label="Who fills it in" error={fields.ownerUserId}><PersonSelect people={contacts} value={owner} none="Anyone from the client" onChange={setOwner} /></Field>
          </div>
          {changed && <div className="ag-actions"><button className="btn" disabled={busy}>Save changes</button></div>}
        </form>
      )}
      <Problem text={error} />
    </section>
  );
}

function Amend({ b, asked }: { b: Detail; asked?: boolean }) {
  const { save, busy, error, fields } = useSave();
  const [f, setF, reset] = useDraft(`amend:${b.id}`, { reason: "", due: "" });
  const send = async (allow: boolean) => { if (await save(`/api/portal/agency/intake/${b.id}`, "POST", { action: "amend", expectedRevision: b.revision, allow, reason: f.reason, dueAt: allow && f.due ? zonedToIso(f.due, b.timezone) : null }, allow ? "Opened for changes. The client was told." : "The brief stays as accepted. The client was told.")) reset({ reason: "", due: "" }); };
  if (!b.isPM) return asked ? <div className="alert small">The client asked to change this brief: {b.amend_request}</div> : null;
  return (
    <form className={asked ? "ag-block ag-key" : "ag-form"} onSubmit={(e) => { e.preventDefault(); void send(true); }}>
      {asked && <><h3>The client wants to change this brief</h3><blockquote>{b.amend_request}</blockquote></>}
      <Field label={asked ? "Your reply" : "What the client should change"} error={fields.reason}><textarea className="input" required maxLength={2000} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
      <Field label="Changes needed by (optional)" hint="The accepted version stays in the history." error={fields.dueAt}><DateTime tz={b.timezone} value={f.due} onChange={(due) => setF({ ...f, due })} /></Field>
      <Problem text={error} />
      <div className="ag-actions"><button className="btn primary" disabled={busy}>Open for changes</button>{asked && <button type="button" className="btn" disabled={busy || !f.reason.trim()} onClick={() => void send(false)}>Keep as accepted</button>}</div>
    </form>
  );
}

function Close({ b }: { b: Detail }) {
  const { save, busy, error, fields } = useSave();
  const [reason, setReason, clear] = useDraft(`close:${b.id}`, "");
  const word = b.kind === "one_off" ? "Decline" : "Cancel";
  return (
    <div className="ag-form">
      <Field label="Reason the client will read" error={fields.reason}><textarea className="input" maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <Problem text={error} />
      <div><Sure className="btn danger" ask="The client will be told." yes={`${word} it`} busy={busy || !reason.trim()} onYes={async () => { if (await save(`/api/portal/agency/intake/${b.id}`, "POST", { action: "close", expectedRevision: b.revision, reason }, b.kind === "one_off" ? "Request declined." : "Brief cancelled.")) clear(""); }}>{word} {b.kind === "one_off" ? "request" : "brief"}</Sure></div>
    </div>
  );
}

type PlanTask = { id: string; title: string; owner_user_id: string | null; revision: number; estimated_minutes: number | null; internal_due: string | null; agreed_due: string | null; original_due: string | null };
function Assign({ b, people }: { b: Detail; people: Body["people"] }) {
  const tasks = b.plan!.tasks as unknown as PlanTask[];
  return (
    <section className="ag-block ag-key" aria-labelledby="as-h">
      <h3 id="as-h">Assign the work</h3>
      {tasks.length === 0 ? <p className="ag-meta">No open agency tasks in this project. <Link href={`/w/${b.clientId}/projects/${b.plan!.projectId}?tab=plan`}>Add tasks</Link></p> : <ul className="ag-assign">{tasks.map((t) => <AssignRow key={t.id} t={t} b={b} people={people} />)}</ul>}
      <Link className="btn sm" href={`/agency/production?client=${b.clientId}`}>Open production<ChevronRight size={14} aria-hidden /></Link>
    </section>
  );
}
function AssignRow({ t, b, people }: { t: PlanTask; b: Detail; people: Body["people"] }) {
  const { save, busy, error } = useSave();
  const [hours, setHours] = useState(toHours(t.estimated_minutes));
  const put = (patch: Record<string, unknown>, done: string) => save(`/api/portal/clients/${b.clientId}/tasks/${t.id}`, "PATCH", { expectedRevision: t.revision, ...patch }, done);
  return (
    <li>
      <span><strong>{t.title}</strong><span className="ag-meta">Due <When at={t.internal_due ?? t.agreed_due ?? t.original_due} tz={b.timezone} dateOnly /></span></span>
      <PersonSelect aria-label={`Owner of ${t.title}`} disabled={busy || !b.isPM} people={people} value={t.owner_user_id ?? ""} onChange={(v) => void put({ ownerUserId: v || null }, v ? "Assigned." : "Unassigned.")} />
      <label className="ag-hours"><span className="sr-only">Estimated hours for {t.title}</span><input className="input" type="number" min={0} step={0.25} placeholder="–" disabled={busy || !b.isPM} value={hours} onChange={(e) => setHours(e.target.value)} onBlur={() => { if (toMinutes(hours) !== t.estimated_minutes) void put({ estimatedMinutes: toMinutes(hours) }, "Estimate saved."); }} /> h</label>
      <Problem text={error} />
    </li>
  );
}

function History({ b }: { b: Detail }) {
  const reviews = b.reviews as { id: string; outcome: string; reason: string | null; accepted_fields: string[]; requested_fields: string[]; decided_at: string; reviewer: string }[];
  const subs = b.submissions as { id: string; seq: number; submitted_at: string; submitted_by: string; missing: string[] }[];
  const rows = [...subs.map((s) => ({ id: s.id, at: s.submitted_at, text: `${s.submitted_by} sent version ${s.seq}${s.missing.length ? `, ${s.missing.length} missing` : ""}`, note: "" })),
    ...reviews.map((r) => ({ id: r.id, at: r.decided_at, text: `${r.reviewer} ${r.outcome === "accepted" ? "accepted" : "asked for clarification"}`, note: r.reason ?? "" }))].sort((x, y) => y.at.localeCompare(x.at));
  if (!rows.length) return null;
  return <details className="ag-more"><summary>History ({rows.length})</summary><ul className="ag-log">{rows.map((r) => <li key={r.id}><span>{r.text}</span><When at={r.at} tz={b.timezone} />{r.note && <p>{r.note}</p>}</li>)}</ul></details>;
}
