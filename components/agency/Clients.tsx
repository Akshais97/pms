"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, Search, CircleAlert, CircleCheck, Eye, Mail, Phone, Pin, Plus, Star, Trash2 } from "lucide-react";
import { api } from "@/lib/client/api";
import { agencyData } from "@/lib/client/agency-data";
import type { Reply } from "@/lib/shared/json";
import type { clientDetail, clientsView } from "@/lib/server/services/agency/clients";
import type { agencyRadar } from "@/lib/server/services/agency/radar";
import { KIND_LABEL, type Signal } from "@/components/risk/risk";
import { motionOk } from "@/lib/motion";
import { SharingPanel } from "@/components/SharingPanel";
import { ErrorState, Loading, When } from "@/components/ui";
import { AsClient, useAgency } from "./AgencyShell";
import { ClientRadar, onRadar, RISK_ICON } from "./ClientRadar";
import { useReveal } from "./motion";
import "./tools.css";
import { DelayList } from "./Delays";
import { AgencyHead, Drawer, Field, money, monthName, NoClients, Problem, Seg, Sure, useClient, useDraft, useParams, useSave, Who } from "./ui";

type View = Reply<typeof clientsView>;
type Detail = Reply<typeof clientDetail>;
type Signals = Reply<typeof agencyRadar>;
const HEALTH = { risk: { label: "At risk", tone: "red" }, watch: { label: "Watch", tone: "warn" }, good: { label: "On track", tone: "green" } } as const;
export const CLIENT_STATUS: Record<string, string> = { onboarding: "Onboarding", active: "Active", paused: "Paused", ended: "Ended" };
function Health({ level }: { level: keyof typeof HEALTH }) {
  const Icon = level === "good" ? CircleCheck : level === "watch" ? Eye : CircleAlert;
  return <span className={`badge ${HEALTH[level].tone}`}><Icon size={12} aria-hidden /> {HEALTH[level].label}</span>;
}

export function Clients() {
  const { clients } = useAgency();
  const { client } = useClient();
  return clients.length ? client ? <ClientPage key={client.accountId} id={client.accountId} /> : <AllClients /> : <><AgencyHead title="Clients" /><NoClients /></>;
}

function AllClients() {
  const { isAdmin } = useAgency();
  const [sp, set] = useParams();
  const [query, search] = useState("");
  const [hot, setHot] = useState<string | null>(null);
  const [open, setOpen] = useState<{ client: string; signal?: string } | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const status = sp.get("health");
  const health = status === "watch" || status === "good" || status === "risk" ? status : "all";
  const q = useQuery({ queryKey: agencyData.clients.queryKey, queryFn: () => api<View>(agencyData.clients.url), refetchInterval: 60_000 });
  const r = useQuery({ queryKey: agencyData.radar.queryKey, queryFn: () => api<Signals>(agencyData.radar.url), refetchInterval: 120_000 });
  const rank = { risk: 0, watch: 1, good: 2 };
  const matches = (q.data?.clients ?? []).filter(c => c.name.toLowerCase().includes(query.trim().toLowerCase()));
  const rows = matches.filter(c => health === "all" || c.health.level === health).sort((a, b) => rank[a.health.level] - rank[b.health.level] || a.name.localeCompare(b.name));
  const signals = (id: string) => r.data?.clients.find(c => c.id === id)?.signals;
  const drawn = onRadar(rows.map(c => ({ id: c.id, name: c.name, signals: signals(c.id) ?? [] })));
  useReveal(list, !!q.data, health);
  /** A blip or slice opens its client in the list, with the matching line marked. */
  function pick(client: string, signal?: string) {
    setOpen({ client, signal });
    const row = document.getElementById(`cl-${client}`);
    row?.querySelector("button")?.focus({ preventScroll: true });
    requestAnimationFrame(() => row?.scrollIntoView({ block: "nearest", behavior: motionOk() ? "smooth" : "auto" }));
  }
  return (
    <>
      <AgencyHead title="Clients">{isAdmin && <Link className="btn primary" href="/agency/admin?new=1"><Plus size={16} aria-hidden /> Add a client</Link>}</AgencyHead>
      {q.isLoading && <Loading lines={5} />}
      {q.isError && !q.data && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && <div className="ag-bar ag-directory-tools">
        <Seg label="Client health" value={health} onChange={v => set({ health: v === "all" ? null : v })}
          options={[{ id: "all", label: "All", count: matches.length }, ...Object.entries(HEALTH).map(([id, h]) => ({
            id, label: h.label, count: matches.filter(c => c.health.level === id).length,
          }))]} />
        <label className="ag-search"><Search size={16} aria-hidden /><input type="search" value={query} onChange={e => search(e.target.value)} aria-label="Find a client" placeholder="Find a client" /></label>
      </div>}
      {q.data && !rows.length && <div className="empty" role="status">No clients match. <button className="btn sm" onClick={() => { search(""); set({ health: null }); }}>Clear filters</button></div>}
      {!!rows.length && (
        <div className="at-clients" data-radar={rows.length > 1 || undefined}>
          {rows.length > 1 && (r.data ? <ClientRadar clients={drawn} more={rows.length - drawn.length} hot={hot} onHot={setHot} picked={open?.client ?? null} onPick={pick} />
            : <section className="ag-panel" aria-label="Client radar">{r.isError ? <ErrorState error={r.error} onRetry={() => r.refetch()} /> : <Loading lines={6} />}</section>)}
          <ol ref={list} className="at-list">
            {rows.map(c => <ClientRow key={c.id} c={c} signals={signals(c.id)} failed={r.isError} open={open?.client === c.id} marked={open?.client === c.id ? open.signal : undefined} hot={hot === c.id} onHot={setHot}
              toggle={() => setOpen(open?.client === c.id ? null : { client: c.id })} go={() => set({ client: c.id }, true)} />)}
          </ol>
        </div>
      )}
    </>
  );
}

function ClientRow({ c, signals, failed, open, marked, hot, onHot, toggle, go }: { c: View["clients"][number]; signals?: Signal[]; failed: boolean; open: boolean; marked?: string; hot: boolean; onHot: (id: string | null) => void; toggle: () => void; go: () => void }) {
  const [all, setAll] = useState(false);
  const act = signals?.filter(s => s.level === "act").length ?? 0, watch = (signals?.length ?? 0) - act;
  // A blip further down the list is always shown when it was the one pressed.
  const shown = signals?.filter((s, i) => all || i < 4 || s.id === marked) ?? [];
  return (
    <li id={`cl-${c.id}`} data-on={open || undefined} data-hot={hot || undefined} onPointerEnter={() => onHot(c.id)} onPointerLeave={() => onHot(null)}>
      <button type="button" className="at-row" aria-expanded={open} onClick={toggle}>
        <span className="at-row-main"><strong>{c.name}</strong>
          <span className="ag-meta"><span>{signals ? signals.length ? [act && `${act} to act on`, watch && `${watch} to watch`].filter(Boolean).join(", ") : "Nothing close or late" : failed ? "Signals couldn’t load" : "Checking dates…"}</span><span>{c.next_due ? <>next date <When at={c.next_due} tz={c.timezone} dateOnly /></> : "no dates ahead"}</span></span></span>
        <span className="ag-card-top"><Health level={c.health.level} />{c.status !== "active" && <span className="badge">{CLIENT_STATUS[c.status]}</span>}</span>
        <ChevronDown size={17} aria-hidden />
      </button>
      <div className="at-more" inert={!open}><div>
        {c.health.reasons.length > 0 && <p className="ag-meta">{c.health.reasons.join(" · ")}</p>}
        {shown.length > 0 && <ul className="at-signals">{shown.map(s => {
          const Icon = RISK_ICON[s.kind];
          return (
            <li key={s.id} data-level={s.level} data-marked={s.id === marked || undefined}>
              <span className="at-dot"><Icon size={14} strokeWidth={2} aria-hidden /></span>
              <span><b>{s.title}</b><small>{KIND_LABEL[s.kind]} · {s.timing}{s.evidence.length > 0 && ` · ${s.evidence.join(" · ")}`}</small><small><em>{s.owner === "client" ? "Client" : "Agency"}:</em> {s.action}</small></span>
              {s.href && <Link className="btn sm" href={s.href} aria-label={`Open ${s.title}`}>Open</Link>}
            </li>
          );
        })}</ul>}
        {signals && signals.length > shown.length && <button type="button" className="btn sm ghost" onClick={() => setAll(true)}>Show {signals.length - shown.length} more</button>}
        <div className="at-row-foot">
          <span className="ag-team">{c.team.slice(0, 5).map((p) => <Who key={p.id} name={p.name} quiet />)}{c.team.length > 5 && <small>+{c.team.length - 5}</small>}</span>
          <span className="ag-meta">{c.projects} {c.projects === 1 ? "project" : "projects"} · {c.to_review} {c.to_review === 1 ? "brief" : "briefs"} to review · {c.with_client} with the client</span>
          <button type="button" className="btn sm primary" onClick={go}>Open {c.name}</button>
        </div>
      </div></div>
    </li>
  );
}

const TABS = [["overview", "Overview"], ["contacts", "Contacts"], ["notes", "Notes"], ["delays", "Delay history"], ["sharing", "Sharing"]] as const;
function ClientPage({ id }: { id: string }) {
  const [sp, set] = useParams();
  const q = useQuery({ queryKey: ["agency", "client", id], queryFn: () => api<Detail>(`/api/portal/agency/clients/${id}`) });
  const d = q.data;
  const tab = TABS.some(([t]) => t === sp.get("tab")) ? sp.get("tab")! : "overview";
  const counts: Record<string, number | undefined> = { contacts: d?.contacts.length, notes: d?.notes.length, delays: d?.delays.filter((x) => !x.resolved_at && !x.voided_at).length };
  return (
    <>
      <AgencyHead title={d?.name ?? "Client"} eyebrow="Client"><Link className="btn" href={`/w/${id}/overview`}>Open client portal</Link></AgencyHead>
      <div className="ag-stack">
        <div className="ag-bar"><button className="btn sm ghost" onClick={() => set({ client: null, tab: null })}><ArrowLeft size={15} aria-hidden /> All clients</button>{d && <Health level={d.health.level} />}{d && <span className="ag-meta">{d.health.reasons.length ? d.health.reasons.join(" · ") : "Nothing overdue or at risk"}</span>}</div>
        <div className="tabs" role="tablist" aria-label="Client">{TABS.map(([t, label]) => <button key={t} role="tab" aria-selected={tab === t} className="tab" onClick={() => set({ tab: t === "overview" ? null : t })}>{label}{!!counts[t] && <span className="count">{counts[t]}</span>}</button>)}</div>
        {q.isLoading && <Loading lines={5} />}
        {q.isError && !d && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {d && tab === "overview" && <Overview d={d} />}
        {d && tab === "contacts" && <Contacts d={d} />}
        {d && tab === "notes" && <Notes d={d} />}
        {d && tab === "delays" && <DelayList delays={d.delays} tz={d.timezone} now={d.asOf} isPM={d.isPM} />}
        {d && tab === "sharing" && <AsClient id={id}><SharingPanel /></AsClient>}
      </div>
    </>
  );
}

function Overview({ d }: { d: Detail }) {
  const [edit, setEdit] = useState(false);
  const p = d.profile, f = d.facts;
  return (
    <div className="ag-two">
      <section className="ag-panel" aria-labelledby="ct">
        <h2 id="ct">Contract{d.isPM && <button className="btn sm" onClick={() => setEdit(true)}>Edit</button>}</h2>
        <dl className="ag-facts">
          <div><dt>Status</dt><dd>{CLIENT_STATUS[p.status]}</dd></div>
          <div><dt>Starts</dt><dd>{p.contract_start ? <When at={p.contract_start} tz="UTC" dateOnly /> : "Not recorded"}</dd></div>
          <div><dt>Ends</dt><dd>{p.contract_end ? <When at={p.contract_end} tz="UTC" dateOnly /> : "Not recorded"}</dd></div>
          {d.isPM && <div><dt>Monthly retainer</dt><dd>{p.retainerMinor !== null && p.currency ? money(p.retainerMinor, p.currency) : "Not recorded"}</dd></div>}
        </dl>
        {p.terms ? <p className="ag-terms">{p.terms}</p> : <p className="ag-meta">No terms or notes on the contract yet.</p>}
        {p.updated_by && <p className="ag-meta">Changed by {p.updated_by}, <When at={p.updated_at} tz={d.timezone} dateOnly /></p>}
      </section>
      <section className="ag-panel" aria-labelledby="nw">
        <h2 id="nw">Right now</h2>
        <dl className="ag-facts">
          <div><dt>Briefs to review</dt><dd><Link href={`/agency/intake?client=${d.id}`}>{f.to_review}</Link></dd></div>
          <div><dt>With the client</dt><dd><Link href={`/agency/production?client=${d.id}`}>{f.with_client}</Link></dd></div>
          <div><dt>Delivered this month</dt><dd>{f.period ? <Link href={d.isPM ? `/agency/commercial?client=${d.id}` : `/w/${d.id}/scope`}>{f.delivered} of {f.authorised}</Link> : "No contracted units recorded"}</dd></div>
          <div><dt>Next client date</dt><dd>{f.next_due ? <>{f.next_title}, <When at={f.next_due} tz={d.timezone} dateOnly /></> : "None ahead"}</dd></div>
        </dl>
        <h3>Agency team</h3>
        <ul className="ag-people">{d.team.map((t) => <li key={t.id}><Who name={t.name} /><small>{t.title ?? (t.isPM ? "Project manager" : t.reviews ? "Brand manager" : "Team")}</small></li>)}</ul>
      </section>
      <section className="ag-panel ag-span" aria-labelledby="pr">
        <h2 id="pr">Projects<Link className="btn sm" href={`/w/${d.id}/projects`}>All projects</Link></h2>
        {d.projects.length ? <ul className="ag-projects">{d.projects.slice(0, 8).map((x) => <li key={x.id}><Link href={`/w/${d.id}/projects/${x.id}`}><strong>{x.name}</strong><span className="ag-meta">{monthName(x.period) || "No month"}{!x.published && " · not shared"}</span></Link><span className="ag-progress"><span className="pbar" aria-hidden><span style={{ width: `${x.total ? (x.done / x.total) * 100 : 0}%` }} /></span>{x.total ? `${x.done} of ${x.total} done` : "No tasks"}</span></li>)}</ul> : <p className="ag-meta">No projects yet.</p>}
      </section>
      {edit && <Contract d={d} onClose={() => setEdit(false)} />}
    </div>
  );
}

function Contract({ d, onClose }: { d: Detail; onClose: () => void }) {
  const { save, busy, error, fields } = useSave();
  const p = d.profile;
  const [f, setF, reset] = useDraft(`contract:${d.id}:${p.revision}`, { status: p.status, start: p.contract_start ?? "", end: p.contract_end ?? "", amount: p.retainerMinor === null ? "" : String(p.retainerMinor / 100), currency: p.currency ?? "INR", terms: p.terms });
  return (
    <Drawer title="Contract" eyebrow={`${d.name} · only the agency sees this`} onClose={onClose}>
      <form className="ag-form" onSubmit={async (e) => {
        e.preventDefault();
        if (await save(`/api/portal/agency/clients/${d.id}`, "PUT", { expectedRevision: p.revision, status: f.status, contractStart: f.start || null, contractEnd: f.end || null, retainerMinor: f.amount === "" ? null : Math.round(Number(f.amount) * 100), currency: f.amount === "" ? null : f.currency, terms: f.terms }, "Contract saved.")) { reset(f); onClose(); }
      }}>
        <Field label="Status"><select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{Object.entries(CLIENT_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <div className="ag-cols"><Field label="Starts" error={fields.contractStart}><input className="input" type="date" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field><Field label="Ends" error={fields.contractEnd}><input className="input" type="date" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field></div>
        <div className="ag-cols"><Field label="Monthly retainer" hint="Project managers and admins only"><input className="input" type="number" min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field><Field label="Currency" error={fields.currency}><select className="input" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{[...new Set(["INR", "USD", "EUR", "GBP", "AED", f.currency])].map((c) => <option key={c}>{c}</option>)}</select></Field></div>
        <Field label="Terms" hint="What was agreed: revision rounds, notice period, exclusions"><textarea className="input" rows={6} maxLength={4000} value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} /></Field>
        <Problem text={error} />
        <div className="ag-actions"><button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save contract"}</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Drawer>
  );
}

type Contact = Detail["contacts"][number];
function Contacts({ d }: { d: Detail }) {
  const [edit, setEdit] = useState<Contact | "new" | null>(null);
  return (
    <div className="ag-two">
      <section className="ag-panel" aria-labelledby="con">
        <h2 id="con">Contacts<button className="btn sm" onClick={() => setEdit("new")}><Plus size={14} aria-hidden /> Add</button></h2>
        {d.contacts.length ? <ul className="ag-contacts">{d.contacts.map((c) => (
          <li key={c.id}><div><strong>{c.name}{c.is_primary && <Star size={13} aria-label="Main contact" fill="currentColor" />}</strong><span className="ag-meta">{c.role_title || "Role not recorded"}</span>{c.note && <p>{c.note}</p>}</div>
            <div className="row">{c.email && <a className="btn sm" href={`mailto:${c.email}`}><Mail size={14} aria-hidden /> {c.email}</a>}{c.phone && <a className="btn sm" href={`tel:${c.phone}`}><Phone size={14} aria-hidden /> {c.phone}</a>}<button className="btn sm ghost" aria-label={`Edit ${c.name}`} onClick={() => setEdit(c)}>Edit</button></div></li>
        ))}</ul> : <div className="empty">No contacts yet. Add who to call when something is stuck.</div>}
      </section>
      <section className="ag-panel" aria-labelledby="usr">
        <h2 id="usr">Can sign in{d.isPM && <Link className="btn sm" href={`/agency/admin?view=people&client=${d.id}`}>Manage</Link>}</h2>
        {d.users.length ? <ul className="ag-people">{d.users.map((u) => <li key={u.id}><Who name={u.name} /><small>{u.role === "client_approver" || u.capabilities.includes("approve_creative") ? "Approves creatives" : "Contributor"}{u.capabilities.includes("approve_commercial") ? ", approves prices" : ""}</small></li>)}</ul> : <div className="empty">Nobody from this client can sign in yet.</div>}
      </section>
      {edit && <ContactForm d={d} c={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
function ContactForm({ d, c, onClose }: { d: Detail; c: Contact | null; onClose: () => void }) {
  const { save, busy, error, fields } = useSave();
  const [f, setF, reset] = useDraft(`contact:${d.id}:${c?.id ?? "new"}`, { name: c?.name ?? "", roleTitle: c?.role_title ?? "", email: c?.email ?? "", phone: c?.phone ?? "", note: c?.note ?? "", primary: c?.is_primary ?? !d.contacts.length });
  const url = `/api/portal/agency/clients/${d.id}/contacts`;
  return (
    <Drawer title={c ? c.name : "Add a contact"} eyebrow="Only the agency sees this" onClose={onClose}>
      <form className="ag-form" onSubmit={async (e) => { e.preventDefault(); if (await save(url, "POST", { id: c?.id, ...f }, "Contact saved.")) { reset(f); onClose(); } }}>
        <Field label="Name" error={fields.name}><input className="input" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Role"><input className="input" maxLength={120} value={f.roleTitle} onChange={(e) => setF({ ...f, roleTitle: e.target.value })} /></Field>
        <div className="ag-cols"><Field label="Email" error={fields.email}><input className="input" type="email" maxLength={200} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field><Field label="Phone"><input className="input" type="tel" maxLength={40} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field></div>
        <Field label="Note"><textarea className="input" maxLength={1000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <label className="ag-check"><input type="checkbox" checked={f.primary} onChange={(e) => setF({ ...f, primary: e.target.checked })} /> Main contact for this client</label>
        <Problem text={error} />
        <div className="ag-actions"><button className="btn primary" disabled={busy}>Save contact</button>{c && <Sure className="btn danger" ask="Remove this contact?" yes="Remove" busy={busy} onYes={async () => { if (await save(url, "DELETE", { id: c.id }, "Contact removed.")) onClose(); }}>Remove</Sure>}</div>
      </form>
    </Drawer>
  );
}

function Notes({ d }: { d: Detail }) {
  const { save, busy, error } = useSave();
  const [text, setText, clear] = useDraft(`note:${d.id}`, "");
  const url = `/api/portal/agency/clients/${d.id}/notes`;
  return (
    <section className="ag-panel" aria-labelledby="nt">
      <h2 id="nt">Internal notes</h2>
      <form className="ag-form" onSubmit={async (e) => { e.preventDefault(); if (await save(url, "POST", { body: text }, "Note added.")) clear(""); }}>
        <Field label="Add a note" hint="The client never sees these."><textarea className="input" maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <Problem text={error} />
        <div className="ag-actions"><button className="btn primary" disabled={busy || !text.trim()}>Add note</button></div>
      </form>
      {d.notes.length ? <ul className="ag-notes">{d.notes.map((n) => (
        <li key={n.id} data-pinned={n.pinned || undefined}><p>{n.body}</p><div className="spread"><span className="ag-meta">{n.author} · <When at={n.created_at} tz={d.timezone} /></span><span className="row"><button className="btn sm ghost" disabled={busy} aria-pressed={n.pinned} onClick={() => void save(url, "PATCH", { id: n.id, pinned: !n.pinned })}><Pin size={14} aria-hidden /> {n.pinned ? "Unpin" : "Pin"}</button>{(n.created_by === d.me || d.isPM) && <Sure ask="Remove this note?" yes="Remove" busy={busy} onYes={() => void save(url, "PATCH", { id: n.id, remove: true }, "Note removed.")}><Trash2 size={14} aria-hidden /> Remove</Sure>}</span></div></li>
      ))}</ul> : <p className="ag-meta">No notes yet.</p>}
    </section>
  );
}
