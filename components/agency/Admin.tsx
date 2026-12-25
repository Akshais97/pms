"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, ShieldCheck, X } from "lucide-react";
import { api } from "@/lib/client/api";
import type { Reply } from "@/lib/shared/json";
import { DEFAULT_POLICY } from "@/lib/shared/agency";
import type { CampaignRules } from "@/lib/shared/campaign-plan";
import type { adminView } from "@/lib/server/services/agency/admin";
import { ErrorState, Loading, When } from "@/components/ui";
import { useAgency } from "./AgencyShell";
import { Week } from "./pictures";
import { AgencyHead, Drawer, Field, Problem, Seg, Sure, useParams, useSave, Who } from "./ui";

type Data = Reply<typeof adminView>;
type Client = Data["clients"][number];
type Setup = Client["setup"];
type Member = Client["people"][number];
const URL_ = "/api/portal/agency/admin";
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const ROLE: Record<string, string> = { agency_pm: "Project manager", agency_member: "Team member", client_approver: "Approver", client_contributor: "Contributor" };
const CAPS: Record<string, string> = { brand_manager: "Brand manager: does the brand review", approve_creative: "Approves creatives", approve_commercial: "Approves prices", client_admin: "Can invite colleagues" };
const zones = () => { try { return Intl.supportedValuesOf("timeZone"); } catch { return ["Asia/Kolkata", "UTC"]; } };

export function Admin() {
  const { isManager } = useAgency();
  const [sp, set] = useParams();
  const view = (["people", "template", "log"].includes(sp.get("view") ?? "") ? sp.get("view") : "clients") as "clients" | "people" | "template" | "log";
  const q = useQuery({ queryKey: ["agency", "admin"], enabled: isManager, queryFn: () => api<Data>(URL_) });
  const d = q.data;
  const { save, busy, error } = useSave();
  const router = useRouter();
  const picked = d?.clients.find((c) => c.id === sp.get("client"));
  if (!isManager) return <><AgencyHead title="Admin" /><div className="empty">Admin is for project managers and agency admins.</div></>;
  return (
    <>
      <AgencyHead title="Admin" eyebrow="Agency">{d?.isAdmin && <button className="btn primary" onClick={() => set({ new: "1" }, true)}><Plus size={16} aria-hidden /> Add a client</button>}</AgencyHead>
      <div className="ag-stack">
        {q.isLoading && <Loading lines={6} />}
        {q.isError && !d && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {d?.canClaim && <div className="ag-panel ag-claim"><ShieldCheck size={26} aria-hidden /><div><h2>Your agency has no admin yet</h2><p className="ag-meta">An admin adds clients, changes the monthly template and makes other people admins.</p><Problem text={error} /></div><Sure className="btn primary" ask="Become the admin?" yes="Yes" busy={busy} onYes={async () => { if (await save(URL_, "POST", { action: "claim" }, "You’re the agency admin.")) router.refresh(); }}>Become the admin</Sure></div>}
        {d && <Seg label="Admin area" value={view} onChange={(v) => set({ view: v === "clients" ? null : v })} options={[{ id: "clients", label: "Clients", count: d.clients.length }, { id: "people", label: "People and roles" }, { id: "template", label: "Monthly template" }, ...(d.isAdmin ? [{ id: "log" as const, label: "Changes" }] : [])]} />}
        {d && view === "clients" && (picked ? <Settings key={`${picked.id}-${picked.revision}`} c={picked} d={d} /> : <ClientTable d={d} open={(id) => set({ client: id }, true)} />)}
        {d && view === "clients" && picked && <div><button className="btn sm ghost" onClick={() => set({ client: null })}>Show all clients</button></div>}
        {d && view === "people" && <People d={d} only={picked?.id} />}
        {d && view === "template" && <Template key={d.template.revision} d={d} />}
        {d && view === "log" && <section className="ag-panel"><h2>Setup changes</h2>{d.log.length ? <ul className="ag-log">{d.log.map((l) => <li key={l.id}><span>{l.summary}</span><When at={l.created_at} /><p>{l.by}</p></li>)}</ul> : <p className="ag-meta">No changes yet.</p>}</section>}
      </div>
      {d && sp.get("new") && <NewClient d={d} onClose={(id) => { set({ new: null, client: id ?? sp.get("client") }); if (id) router.refresh(); }} />}
    </>
  );
}

function ClientTable({ d, open }: { d: Data; open: (id: string) => void }) {
  if (!d.clients.length) return <div className="empty">No clients yet.</div>;
  return (
    <section className="ag-panel"><div className="table-wrap"><table className="table ag-setup"><thead><tr><th>Client</th><th>Portal</th><th>Working hours</th><th>Brand review</th><th>Brief review limit</th><th /></tr></thead>
      <tbody>{d.clients.map((c) => <tr key={c.id}><td><button className="ag-link" onClick={() => open(c.id)}>{c.name}</button><span className="ag-meta">{c.timezone}</span></td><td data-label="Portal"><span className={`badge ${c.setup.portalEnabled ? "green" : ""}`}>{c.setup.portalEnabled ? "Open" : "Closed"}</span></td><td data-label="Working hours"><Week days={c.setup.workDays} open={c.setup.open} close={c.setup.close} /></td><td data-label="Brand review">{c.setup.internalReview ? "Required" : "Off"}</td><td data-label="Brief review limit">{c.setup.briefReviewMinutes / 60} h</td><td><button className="btn sm" onClick={() => open(c.id)}>Set up<span className="sr-only"> {c.name}</span></button></td></tr>)}</tbody></table></div></section>
  );
}

function SetupFields({ s, set, fields }: { s: Setup; set: (s: Setup) => void; fields: Record<string, string> }) {
  const [day, setDay] = useState("");
  return (
    <>
      <fieldset className="ag-days"><legend className="label">Working days</legend>{DAYS.map((n, i) => <label key={n} data-on={s.workDays.includes(i + 1) || undefined}><input type="checkbox" className="sr-only" checked={s.workDays.includes(i + 1)} onChange={() => set({ ...s, workDays: s.workDays.includes(i + 1) ? s.workDays.filter((x) => x !== i + 1) : [...s.workDays, i + 1].sort() })} />{n}</label>)}{fields.workDays && <span className="err">{fields.workDays}</span>}</fieldset>
      <div className="ag-cols"><Field label="Opens"><input className="input" type="time" required value={s.open} onChange={(e) => set({ ...s, open: e.target.value })} /></Field><Field label="Closes" error={fields.close}><input className="input" type="time" required value={s.close} onChange={(e) => set({ ...s, close: e.target.value })} /></Field></div>
      <div className="field"><span className="label" id="hol">Holidays</span>
        {s.holidays.length > 0 && <ul className="ag-chips">{s.holidays.map((h) => <li key={h}><When at={h} tz="UTC" dateOnly /><button type="button" aria-label={`Remove ${h}`} onClick={() => set({ ...s, holidays: s.holidays.filter((x) => x !== h) })}><X size={13} aria-hidden /></button></li>)}</ul>}
        <div className="row"><input className="input" style={{ width: 180 }} type="date" aria-labelledby="hol" value={day} onChange={(e) => setDay(e.target.value)} /><button type="button" className="btn sm" disabled={!day} onClick={() => { set({ ...s, holidays: [...new Set([...s.holidays, day])].sort() }); setDay(""); }}>Add holiday</button></div>{fields.holidays && <span className="err">{fields.holidays}</span>}</div>
      <Field label="Time to review a complete brief, in working hours" hint="After this the delay counts on the agency’s side." error={fields.briefReviewMinutes}><input className="input" type="number" required min={0.5} max={80} step={0.5} value={s.briefReviewMinutes / 60} onChange={(e) => set({ ...s, briefReviewMinutes: Math.round(Number(e.target.value) * 60) })} /></Field>
      <div className="ag-switches">
        <label className="ag-check"><input type="checkbox" checked={s.portalEnabled} onChange={(e) => set({ ...s, portalEnabled: e.target.checked })} /><span>Client can sign in<small>Turning this off closes the portal for everyone at this client.</small></span></label>
        <label className="ag-check"><input type="checkbox" checked={s.anyApproverCanDecide} onChange={(e) => set({ ...s, anyApproverCanDecide: e.target.checked })} /><span>Any approver can decide<small>Otherwise only the person a creative was sent to.</small></span></label>
        <label className="ag-check"><input type="checkbox" checked={s.internalReview} onChange={(e) => set({ ...s, internalReview: e.target.checked })} /><span>Brand review before the quality check<small>A brand manager checks each version first, never one they made. Only the client approves it.</small></span></label>
      </div>
    </>
  );
}
const Zone = ({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) => <Field label="Time zone" error={error}><select className="input" value={value} onChange={(e) => onChange(e.target.value)}>{[...new Set([value, ...zones()])].map((z) => <option key={z}>{z}</option>)}</select></Field>;

function Settings({ c, d }: { c: Client; d: Data }) {
  const { save, busy, error, fields } = useSave();
  const router = useRouter();
  const [f, setF] = useState({ name: c.name, timezone: c.timezone, setup: c.setup });
  const changed = JSON.stringify(f) !== JSON.stringify({ name: c.name, timezone: c.timezone, setup: c.setup });
  return (
    <div className="ag-two">
      <form className="ag-panel ag-form" onSubmit={async (e) => { e.preventDefault(); if (await save(URL_, "POST", { action: "save_client", clientId: c.id, expectedRevision: c.revision, ...f }, "Setup saved.")) router.refresh(); }}>
        <h2>Setup for {c.name}</h2>
        <div className="ag-cols"><Field label="Name" error={fields.name}><input className="input" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Zone value={f.timezone} error={fields.timezone} onChange={(timezone) => setF({ ...f, timezone })} /></div>
        <SetupFields s={f.setup} set={(setup) => setF({ ...f, setup })} fields={fields} />
        <Problem text={error} />
        <div className="ag-actions"><button className="btn primary" disabled={busy || !changed}>{busy ? "Saving…" : "Save setup"}</button></div>
      </form>
      <People d={d} only={c.id} />
    </div>
  );
}

function NewClient({ d, onClose }: { d: Data; onClose: (id?: string) => void }) {
  const { save, busy, error, fields } = useSave();
  const like = d.clients[0]?.setup;
  const [f, setF] = useState({ name: "", timezone: d.clients[0]?.timezone ?? "Asia/Kolkata", pm: d.me, setup: { workDays: like?.workDays.length ? like.workDays : [1, 2, 3, 4, 5], open: like?.open || "10:00", close: like?.close || "19:00", holidays: like?.holidays ?? [], anyApproverCanDecide: false, portalEnabled: true, ...DEFAULT_POLICY } as Setup });
  return (
    <Drawer wide title="Add a client" eyebrow={like ? `Hours and holidays start as ${d.clients[0].name}’s` : undefined} onClose={() => onClose()}>
      <form className="ag-form" onSubmit={async (e) => { e.preventDefault(); const r = await save<{ id: string }>(URL_, "POST", { action: "create_client", name: f.name, timezone: f.timezone, pmUserId: f.pm, setup: f.setup }, `${f.name} added.`); if (r) onClose(r.id); }}>
        <Field label="Client name" error={fields.name}><input className="input" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="ag-cols"><Field label="Project manager" error={fields.pmUserId}><select className="input" value={f.pm} onChange={(e) => setF({ ...f, pm: e.target.value })}>{d.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field><Zone value={f.timezone} error={fields.timezone} onChange={(timezone) => setF({ ...f, timezone })} /></div>
        <SetupFields s={f.setup} set={(setup) => setF({ ...f, setup })} fields={fields} />
        <Problem text={error} />
        <div className="ag-actions"><button className="btn primary" disabled={busy}>{busy ? "Adding…" : "Add client"}</button><button type="button" className="btn" onClick={() => onClose()}>Cancel</button></div>
      </form>
    </Drawer>
  );
}

function People({ d, only }: { d: Data; only?: string }) {
  const [edit, setEdit] = useState<{ c: Client; m: Member } | null>(null);
  const [invite, setInvite] = useState<Client | null>(null);
  const { save, busy, error } = useSave();
  const router = useRouter();
  return (
    <div className="ag-stack">
      {!only && (
        <section className="ag-panel" aria-labelledby="st"><h2 id="st">Agency<span className="ag-n">{d.staff.length}</span></h2><Problem text={error} />
          <ul className="ag-members">{d.staff.map((s) => <li key={s.id}><Who name={s.name} /><small>{s.title ?? s.email}</small>{s.admin && <span className="badge agency">Admin</span>}{d.isAdmin && <Sure ask={s.admin ? "Remove admin rights?" : "Give admin rights?"} yes="Yes" busy={busy} onYes={async () => { if (await save(`/api/portal/agency/people/${s.id}`, "PUT", { admin: !s.admin }, s.admin ? `${s.name} is no longer an admin.` : `${s.name} is now an admin.`)) router.refresh(); }}>{s.admin ? "Remove admin" : "Make admin"}</Sure>}</li>)}</ul>
        </section>
      )}
      {d.clients.filter((c) => !only || c.id === only).map((c) => {
        const active = c.people.filter((m) => m.active);
        return (
          <section key={c.id} className="ag-panel" aria-labelledby={`m-${c.id}`}>
            <h2 id={`m-${c.id}`}>{only ? "People on this client" : c.name}<span className="ag-n">{active.length}</span>{c.member ? <button className="btn sm" onClick={() => setInvite(c)}><Plus size={14} aria-hidden /> Add someone</button> : <button className="btn sm" disabled={busy} onClick={async () => { if (await save(URL_, "POST", { action: "save_member", clientId: c.id, userId: d.me, role: "agency_member", capabilities: [], active: true }, `You’re on ${c.name}.`)) router.refresh(); }}>Join this client</button>}</h2>
            {only && <Problem text={error} />}
            {active.length ? <ul className="ag-members">{active.map((m) => <li key={m.user_id}><Who name={m.name} /><small>{ROLE[m.role]}{m.capabilities.map((k) => k === "brand_manager" ? ", brand manager" : k === "approve_creative" ? ", approves creatives" : k === "approve_commercial" ? ", approves prices" : k === "client_admin" ? ", can invite" : "").join("")}</small><span className={`badge ${m.side}`}>{m.side}</span><button className="btn sm ghost" onClick={() => setEdit({ c, m })}>Change<span className="sr-only"> {m.name}</span></button></li>)}</ul> : <p className="ag-meta">Nobody yet.</p>}
          </section>
        );
      })}
      {edit && <Role c={edit.c} m={edit.m} onClose={() => setEdit(null)} />}
      {invite && <AddPerson c={invite} d={d} onClose={() => setInvite(null)} />}
    </div>
  );
}

function Rights({ side, role, caps, setRole, setCaps }: { side: string; role: string; caps: string[]; setRole: (r: string) => void; setCaps: (c: string[]) => void }) {
  const can = side === "client" ? ["approve_creative", "approve_commercial", "client_admin"] : role === "agency_member" ? ["brand_manager"] : [];
  return (
    <>
      <Field label="Role"><select className="input" value={role} onChange={(e) => setRole(e.target.value)}>{Object.entries(ROLE).filter(([k]) => k.startsWith(side)).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      {role === "agency_pm" && <p className="ag-meta">Project managers can review, sign off, price and correct delays.</p>}
      {can.map((k) => <label key={k} className="ag-check"><input type="checkbox" checked={caps.includes(k) || (k === "approve_creative" && role === "client_approver")} disabled={k === "approve_creative" && role === "client_approver"} onChange={(e) => setCaps(e.target.checked ? [...caps, k] : caps.filter((x) => x !== k))} /> {CAPS[k]}</label>)}
    </>
  );
}

function Role({ c, m, onClose }: { c: Client; m: Member; onClose: () => void }) {
  const { save, busy, error, fields } = useSave();
  const router = useRouter();
  const [role, setRole] = useState(m.role);
  const [caps, setCaps] = useState(m.capabilities);
  const put = async (active: boolean, done: string) => { if (await save(URL_, "POST", { action: "save_member", clientId: c.id, userId: m.user_id, role, capabilities: caps, active }, done)) { router.refresh(); onClose(); } };
  return (
    <Drawer title={m.name} eyebrow={`${c.name} · ${m.email}`} onClose={onClose}>
      <form className="ag-form" onSubmit={(e) => { e.preventDefault(); void put(true, "Access updated."); }}>
        <Rights side={m.side} role={role} caps={caps} setRole={setRole} setCaps={setCaps} />
        {fields.role && <span className="err">{fields.role}</span>}
        <Problem text={error} />
        <div className="ag-actions"><button className="btn primary" disabled={busy}>Save access</button><Sure className="btn danger" ask={`Remove from ${c.name}?`} yes="Remove" busy={busy} onYes={() => void put(false, `${m.name} no longer has access.`)}>Remove</Sure></div>
      </form>
    </Drawer>
  );
}

function AddPerson({ c, d, onClose }: { c: Client; d: Data; onClose: () => void }) {
  const { save, busy, error, fields } = useSave();
  const router = useRouter();
  const spare = d.staff.filter((s) => !c.people.some((m) => m.active && m.user_id === s.id));
  const [mode, setMode] = useState<"client" | "colleague" | "new">("client");
  const side = mode === "client" ? "client" : "agency";
  const [f, setF] = useState({ name: "", email: "", user: "", role: "client_approver", caps: [] as string[] });
  async function add() {
    const r = mode === "colleague"
      ? await save(URL_, "POST", { action: "save_member", clientId: c.id, userId: f.user, role: f.role, capabilities: f.caps, active: true }, "Added.")
      : await save(`/api/portal/clients/${c.id}/members`, "POST", { name: f.name, email: f.email, role: f.role, capabilities: f.caps }, `Invitation sent to ${f.email}.`);
    if (r) { router.refresh(); onClose(); }
  }
  return (
    <Drawer title="Add someone" eyebrow={c.name} onClose={onClose}>
      <form className="ag-form" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <Seg label="Who" value={mode} onChange={(m) => { setMode(m); setF({ ...f, role: m === "client" ? "client_approver" : "agency_member", caps: [] }); }} options={[{ id: "client", label: "From the client" }, { id: "colleague", label: "A colleague" }, { id: "new", label: "New to the agency" }]} />
        {mode === "colleague" ? <Field label="Colleague" hint={spare.length ? undefined : "Everyone is already on this client."}><select className="input" required value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })}><option value="">Choose someone</option>{spare.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          : <><Field label="Name" error={fields.name}><input className="input" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Email" hint="They get a link to set a password." error={fields.email}><input className="input" type="email" required maxLength={200} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field></>}
        <Rights side={side} role={f.role} caps={f.caps} setRole={(role) => setF({ ...f, role, caps: [] })} setCaps={(caps) => setF({ ...f, caps })} />
        <Problem text={error} />
        <div className="ag-actions"><button className="btn primary" disabled={busy}>{busy ? "Adding…" : mode === "colleague" ? "Add to client" : "Send invitation"}</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Drawer>
  );
}

/** Each date in the order it happens. "M-2" and "M-1" are the months before the campaign. */
const RULES: { k: keyof CampaignRules; label: string; unit: string }[] = [
  { k: "briefDay", label: "Brief due", unit: "day of the month, two months before" }, { k: "conceptsDay", label: "Concepts and media plan shared", unit: "day of the month before" },
  { k: "feedbackDays", label: "Client confirms concepts within", unit: "days" }, { k: "productionDays", label: "Creative production takes", unit: "working days" }, { k: "productionDay", label: "Production finishes by", unit: "day of the month before" },
  { k: "reviewDay", label: "Client reviews creatives", unit: "day of the month before" }, { k: "revisionDays", label: "Revisions take", unit: "working days (1 = same day)" }, { k: "finalDay", label: "Final assets shared", unit: "day of the month before" }, { k: "approvalDay", label: "Client approves final assets", unit: "day of the month before" },
];
function Template({ d }: { d: Data }) {
  const { save, busy, error, fields } = useSave();
  const [r, setR] = useState(d.template.rules);
  const changed = RULES.some(({ k }) => r[k] !== d.template.rules[k]), standard = RULES.every(({ k }) => r[k] === d.template.defaults[k]);
  return (
    <form className="ag-panel ag-form" onSubmit={(e) => { e.preventDefault(); void save(URL_, "POST", { action: "save_template", expectedRevision: d.template.revision, rules: r }, "Template saved. New campaigns use it."); }}>
      <h2>Monthly campaign template</h2>
      <p className="ag-meta">New campaigns start with these dates, moved to working days. Campaigns already created keep theirs.</p>
      <ol className="ag-rules">{RULES.map(({ k, label, unit }) => <li key={k}><label htmlFor={`r-${k}`}>{label}</label><span><input id={`r-${k}`} className="input" type="number" required disabled={!d.isAdmin} min={d.template.limits[k][0]} max={d.template.limits[k][1]} value={Number.isNaN(r[k]) ? "" : r[k]} onChange={(e) => setR({ ...r, [k]: e.target.valueAsNumber })} aria-describedby={`u-${k}`} /><small id={`u-${k}`}>{unit}</small></span>{fields[k] && <span className="err">{fields[k]}</span>}</li>)}</ol>
      <Problem text={error} />
      {d.isAdmin ? <div className="ag-actions"><button className="btn primary" disabled={busy || !changed}>Save template</button>{!standard && <button type="button" className="btn" onClick={() => setR(d.template.defaults)}>Use the standard dates</button>}</div> : <p className="ag-meta">Only an agency admin can change the template.</p>}
    </form>
  );
}
