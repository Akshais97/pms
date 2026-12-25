"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { api } from "@/lib/client/api";
import { agencyData } from "@/lib/client/agency-data";
import { unit, words } from "@/lib/shared/agency";
import type { Reply } from "@/lib/shared/json";
import { zonedToIso } from "@/lib/shared/zoned";
import type { commercial } from "@/lib/server/services/agency/commercial";
import { ScopeAdmin } from "@/components/scope/ScopeAdmin";
import { ErrorState, Loading, When } from "@/components/ui";
import { AsClient, useAgency } from "./AgencyShell";
import { beyond, ScopeTubes } from "./ScopeTubes";
import "./tools.css";
import { AgencyHead, DateTime, Drawer, Field, money, monthName, NoClients, PersonSelect, Problem, thisMonth, toHours, toMinutes, useClient, useDraft, useParams, useSave } from "./ui";
import { RevisionOutlook } from "./Realistic";

type Data = Reply<typeof commercial>;
type Change = Data["changes"][number];
const STATE: Record<string, { label: string; tone: string }> = { requested: { label: "Needs a price", tone: "pink" }, quoted: { label: "With client", tone: "client" }, approved: { label: "Approved", tone: "green" }, declined: { label: "Declined", tone: "" } };

export function Commercial() {
  const { clients } = useAgency();
  const { client } = useClient();
  const [sp, set] = useParams();
  const period = /^\d{4}-\d{2}$/.test(sp.get("period") ?? "") ? sp.get("period")! : thisMonth();
  const pmOf = clients.filter((c) => c.isPM);
  const from = agencyData.commercial(period, client?.accountId);
  const q = useQuery({ queryKey: from.queryKey, enabled: pmOf.length > 0, queryFn: () => api<Data>(from.url), refetchInterval: 60_000 });
  const d = q.data;
  const [scope, setScope] = useState<string | null>(sp.get("deliver") && client ? client.accountId : null);
  const change = d?.changes.find((c) => c.id === sp.get("change"));
  const shown = (d?.clients ?? []).filter((c) => !client || c.id === client.accountId);
  const waiting = d?.changes.filter((c) => c.status === "requested" || c.status === "quoted" || (c.status === "approved" && !c.task_id)) ?? [];
  const settled = d?.changes.filter((c) => !waiting.includes(c)) ?? [];
  return (
    <>
      <AgencyHead title="Commercial" eyebrow="Agency">{client?.isPM && <Link href={`/w/${client.accountId}/scope?period=${period}`} className="btn">Scope of work</Link>}<label className="ag-filter"><span>Month</span><input type="month" value={period} onChange={(e) => set({ period: e.target.value === thisMonth() ? null : e.target.value || null })} /></label></AgencyHead>
      {!clients.length ? <NoClients /> : !pmOf.length || (client && !client.isPM) ? <div className="empty">Contracts and prices are for project managers{client ? " of this client" : ""}.</div> : (
        <div className="ag-stack">
          {q.isLoading && <Loading lines={5} />}
          {q.isError && !d && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {d && (
            <section className={waiting.length || settled.length ? "ag-panel" : "ag-panel ag-compact"} aria-labelledby="ex">
              <h2 id="ex">Extra work<span className="ag-n">{waiting.length}</span></h2>
              {waiting.length ? <Changes rows={waiting} many={!client} open={(id) => set({ change: id }, true)} /> : <p className="ag-meta">No requests waiting. Clients ask for extras from their Scope page.</p>}
              {settled.length > 0 && <details className="ag-more"><summary>Settled ({settled.length})</summary><Changes rows={settled} many={!client} open={(id) => set({ change: id }, true)} /></details>}
            </section>
          )}
          {d && <RevisionOutlook client={client?.accountId} />}
          {d && shown.length > 0 && <Contracts key={client?.accountId ?? "all"} d={d} shown={shown} period={period} onContract={setScope} />}
        </div>
      )}
      {d && change && <ChangePanel key={`${change.id}-${change.revision}`} c={change} d={d} onClose={() => set({ change: null })} />}
      {d && scope && <Drawer wide title={`${monthName(period)} contract`} eyebrow={d.clients.find((c) => c.id === scope)?.name} onClose={() => { setScope(null); set({ deliver: null }); }}><AsClient id={scope}><ScopeAdmin period={period} lines={d.lines.filter((l) => l.accountId === scope).map((l) => ({ id: l.id, period, category: l.category, original: l.original, delivered: l.delivered, remaining: l.remaining, revision: l.revision }))} /></AsClient></Drawer>}
    </>
  );
}

/** "1 extra reel", "2 extra stories". */
const extras = (n: number, category: string) => `${n} extra ${unit(n, category)}`;

/** Contracted units per client: who is over, and what is still being made. */
function Contracts({ d, shown, period, onContract }: { d: Data; shown: Data["clients"]; period: string; onContract: (client: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const sums = shown.map((c) => {
    const lines = d.lines.filter((l) => l.accountId === c.id), sum = (f: (l: (typeof lines)[number]) => number) => lines.reduce((n, l) => n + f(l), 0);
    return { c, lines, delivered: sum((l) => l.delivered), making: sum((l) => l.making), authorised: sum((l) => l.authorised), over: sum((l) => l.unauthorised), coming: sum(beyond) };
  });
  // Open on the client that needs a decision, then on the first one with a contract.
  const start = [...sums].sort((a, b) => b.over - a.over || b.coming - a.coming || Number(b.lines.length > 0) - Number(a.lines.length > 0))[0];
  const now = sums.find((x) => x.c.id === picked) ?? start;
  const { c, lines } = now, extra = d.unplanned.filter((u) => u.accountId === c.id);
  const panel = (
    <section className="ag-panel" aria-labelledby={`c-${c.id}`}>
      <h2 id={`c-${c.id}`}>{c.name}<span className="ag-meta">{monthName(period)}</span>{!lines.length && <button className="btn sm" onClick={() => onContract(c.id)}>Contract and deliveries</button>}</h2>
      {lines.length === 0 ? <p className="ag-meta">Nothing contracted for {monthName(period)} yet.</p> : <ScopeTubes key={c.id} client={c.id} period={period} lines={lines} onContract={() => onContract(c.id)} />}
      {extra.length > 0 && <div className="alert warn small" style={{ marginTop: 16 }}><CircleAlert size={16} aria-hidden /><div>Being made without a contract line: {extra.map((u) => `${u.making} ${words(u.category)}`).join(", ")}.</div></div>}
      {lines.length > 0 && <details className="ag-more"><summary>Show as a table</summary>
        <div className="table-wrap"><table className="table ag-units">
          <thead><tr><th>Type</th><th>Delivered</th><th>Being made</th><th>Contracted</th><th>Extras</th></tr></thead>
          <tbody>{lines.map((l) => <tr key={l.id}><td><strong>{words(l.category)}</strong>{l.unauthorised > 0 ? <span className="ag-late">{l.unauthorised} over contract</span> : <span className="ag-meta">{l.remaining} left</span>}</td><td data-label="Delivered" className="num">{l.delivered}</td><td data-label="Being made" className="num">{l.making}</td><td data-label="Contracted" className="num">{l.original}</td><td data-label="Extras" className="num">{l.approvedExtras}{l.waiting > 0 && <span className="ag-meta">{l.waiting} asked</span>}</td></tr>)}</tbody>
        </table></div>
      </details>}
    </section>
  );
  if (shown.length === 1) return panel;
  return (
    <div className="at-split">
      <ul className="at-rail" aria-label="Clients">{sums.map((x) => {
        const top = Math.max(1, x.authorised, x.delivered + x.making);
        return (
          <li key={x.c.id}><button type="button" aria-pressed={x.c.id === c.id} onClick={() => setPicked(x.c.id)}>
            <strong>{x.c.name}</strong>
            {x.lines.length > 0 && <span className="ag-units-bar" aria-hidden><span data-bar="done" style={{ width: `${(x.delivered / top) * 100}%` }} /><span data-bar="making" style={{ width: `${(x.making / top) * 100}%` }} /><i style={{ left: `${(x.authorised / top) * 100}%` }} /></span>}
            {x.over > 0 ? <span className="ag-late"><CircleAlert size={13} aria-hidden /> {x.over} over contract</span> : x.coming > 0 ? <span className="ag-meta">{x.coming} too many being made</span> : <span className="ag-meta">{x.lines.length ? `${x.delivered} of ${x.authorised} delivered` : "Nothing contracted"}</span>}
          </button></li>
        );
      })}</ul>
      {panel}
    </div>
  );
}

function Changes({ rows, many, open }: { rows: Change[]; many: boolean; open: (id: string) => void }) {
  return (
    <ul className="ag-rows">{rows.map((c) => (
      <li key={c.id}><span className="ag-icon ag-units-n">{c.units}</span>
        <div className="ag-row-main"><strong><button type="button" className="ag-link" onClick={() => open(c.id)}>{extras(c.units, c.category)}</button></strong><span className="ag-meta">{many && <b>{c.client}</b>}<span>{monthName(c.period)}</span><span className="ag-clip">{c.reason}</span></span></div>
        <div className="ag-row-side">{c.cost_minor !== null && c.currency && <strong className="num">{money(c.cost_minor, c.currency)}</strong>}<span className={`badge ${STATE[c.status]?.tone ?? ""}`}>{c.status === "approved" && !c.task_id ? "Approved, not started" : STATE[c.status]?.label ?? c.status}</span></div>
        <div className="ag-row-do"><button className="btn sm" onClick={() => open(c.id)}>{c.status === "requested" ? "Send a price" : c.status === "approved" && !c.task_id ? "Create the work" : "Open"}</button></div></li>
    ))}</ul>
  );
}

function ChangePanel({ c, d, onClose }: { c: Change; d: Data; onClose: () => void }) {
  const canPrice = ["requested", "quoted"].includes(c.status);
  return (
    <Drawer title={extras(c.units, c.category)} eyebrow={`${c.client} · ${monthName(c.period)}`} badge={<span className={`badge ${STATE[c.status]?.tone ?? ""}`}>{STATE[c.status]?.label ?? c.status}</span>} onClose={onClose}>
      <div className="ag-stack">
        <blockquote><b>{c.requested_by}:</b> {c.reason}</blockquote>
        <dl className="ag-facts"><div><dt>Asked</dt><dd><When at={c.created_at} dateOnly /></dd></div><div><dt>Left in the contract</dt><dd>{c.left > 0 ? `${c.left} ${words(c.category)}` : "None"}</dd></div>{c.decided_at && <div><dt>Decided</dt><dd>{c.decided_by}, <When at={c.decided_at} dateOnly /></dd></div>}</dl>
        {c.decision_note && <blockquote><b>{c.decided_by}:</b> {c.decision_note}</blockquote>}
        {canPrice && c.left >= c.units && <div className="alert small">The contract still has {c.left} {words(c.category)} left this month. This may not need a price.</div>}
        {canPrice && <Price c={c} />}
        {c.status === "approved" && (c.task_id ? <div className="alert ok small">The work is on the plan. <Link href={`/agency/schedule?client=${c.account_id}&task=${c.task_id}`}>Open the task</Link></div> : <Start c={c} d={d} />)}
        {c.quotes.length > 0 && <details className="ag-more" open={c.quotes.length > 1}><summary>Prices sent ({c.quotes.length})</summary><ul className="ag-log">{c.quotes.map((x) => <li key={x.seq}><span><strong>{money(x.cost_minor, x.currency)}</strong>{x.estimated_minutes != null && ` · ${toHours(x.estimated_minutes)} h of work`}</span><When at={x.quoted_at} /><p>{x.by}{x.schedule_impact && `. ${x.schedule_impact}`}</p></li>)}</ul></details>}
      </div>
    </Drawer>
  );
}

function Price({ c }: { c: Change }) {
  const { save, busy, error, fields } = useSave();
  const [f, setF, reset] = useDraft(`price:${c.id}:${c.revision}`, { amount: c.cost_minor === null ? "" : String(c.cost_minor / 100), currency: c.currency ?? "INR", impact: c.schedule_impact ?? "", hours: toHours(c.estimated_minutes) });
  return (
    <form className="ag-block ag-key" onSubmit={async (e) => { e.preventDefault(); if (await save(`/api/portal/clients/${c.account_id}/changes/${c.id}/quotes`, "POST", { expectedRevision: c.revision, costMinor: Math.round(Number(f.amount) * 100), currency: f.currency, scheduleImpact: f.impact, estimatedMinutes: toMinutes(f.hours) }, "Price sent to the client.")) reset(f); }}>
      <h3>{c.status === "quoted" ? "Change the price" : "Send a price"}</h3>
      <div className="ag-cols"><Field label="Price" error={fields.costMinor}><input className="input" type="number" required min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field><Field label="Currency" error={fields.currency}><select className="input" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{[...new Set(["INR", "USD", "EUR", "GBP", "AED", f.currency])].map((x) => <option key={x}>{x}</option>)}</select></Field></div>
      <Field label="Effect on dates" hint="The client reads this with the price."><input className="input" maxLength={1000} placeholder="No effect on current dates" value={f.impact} onChange={(e) => setF({ ...f, impact: e.target.value })} /></Field>
      <Field label="Estimated hours" hint="Only the agency sees this."><input className="input" type="number" min={0} step={0.25} value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></Field>
      <Problem text={error} />
      <div className="ag-actions"><button className="btn primary" disabled={busy}>{busy ? "Sending…" : c.status === "quoted" ? "Send new price" : "Send price"}</button></div>
    </form>
  );
}

function Start({ c, d }: { c: Change; d: Data }) {
  const { save, busy, error, fields } = useSave();
  const tz = d.clients.find((x) => x.id === c.account_id)?.timezone ?? "UTC";
  const projects = d.projects.filter((p) => p.account_id === c.account_id);
  const [f, setF] = useState({ project: projects.length === 1 ? projects[0].id : "", due: "", owner: "", cards: true });
  return (
    <form className="ag-block ag-key" onSubmit={(e) => { e.preventDefault(); void save(`/api/portal/agency/changes/${c.id}/work`, "POST", { projectId: f.project, due: f.due ? zonedToIso(f.due, tz) : null, ownerUserId: f.owner || null, cards: f.cards }, "The work is on the plan."); }}>
      <h3>Create the work</h3>
      <Field label="Project" error={fields.projectId}><select className="input" required value={f.project} onChange={(e) => setF({ ...f, project: e.target.value })}><option value="">Choose a project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      <div className="ag-cols"><Field label="Owner" error={fields.ownerUserId}><PersonSelect people={d.people[c.account_id] ?? []} value={f.owner} onChange={(owner) => setF({ ...f, owner })} /></Field><Field label="Client date" hint={tz}><DateTime tz={tz} value={f.due} onChange={(due) => setF({ ...f, due })} /></Field></div>
      <label className="ag-check"><input type="checkbox" checked={f.cards} onChange={(e) => setF({ ...f, cards: e.target.checked })} /> Add {c.units} {c.units === 1 ? "card" : "cards"} to Production</label>
      <Problem text={error} />
      <div className="ag-actions"><button className="btn primary" disabled={busy}>Create the work</button></div>
    </form>
  );
}
