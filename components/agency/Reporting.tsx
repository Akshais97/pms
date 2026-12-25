"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, FileText, Plus, Sparkles, X } from "lucide-react";
import { api, errMsg, uploadFile } from "@/lib/client/api";
import { agencyData } from "@/lib/client/agency-data";
import type { Reply } from "@/lib/shared/json";
import type { Highlight, reporting } from "@/lib/server/services/agency/reporting";
import { DELAY_LABEL, type DelayKind } from "@/lib/shared/delays";
import { ErrorState, Loading, When } from "@/components/ui";
import { useAgency } from "./AgencyShell";
import { DelayBars, ReportGrid } from "./pictures";
import { AgencyHead, Field, monthName, NoClients, Problem, Seg, Sure, thisMonth, useClient, useDraft, useParams, useSave } from "./ui";

type Data = Reply<typeof reporting>;
type Draft = Data["drafts"][number];
const SIDES = [["client", "Client"], ["agency", "Agency"], ["external", "Someone else"]] as const;
const KEPT = [["briefs", "Briefs sent on time", "client"], ["reviews", "Creative decisions on time", "client"], ["intake", "Briefs reviewed on time", "agency"], ["fixes", "Revisions sent the same day", "agency"]] as const;
const hours = (m: number) => `${Math.round(m / 60)} h`;

export function Reporting() {
  const { clients } = useAgency();
  const { client } = useClient();
  const [sp, set] = useParams();
  const period = /^\d{4}-\d{2}$/.test(sp.get("period") ?? "") ? sp.get("period")! : thisMonth();
  const view = sp.get("view") === "delays" ? "delays" : "reports";
  const from = agencyData.reporting(period, client?.accountId);
  const q = useQuery({ queryKey: from.queryKey, queryFn: () => api<Data>(from.url) });
  const d = q.data;
  const pm = clients.filter((c) => c.isPM);
  const draft = sp.get("draft");
  /** The client whose empty month was pressed in the grid. */
  const wanted = pm.find((c) => c.accountId === sp.get("for"));
  if (draft && d) {
    const at = d.drafts.find((x) => x.id === draft);
    if (at || draft === "new") return <Editor key={at?.id ?? "new"} d={d} draft={at} seed={wanted ? `${wanted.accountId}:${period}` : ""} clientId={at?.account_id ?? wanted?.accountId ?? client?.accountId ?? (pm.length === 1 ? pm[0].accountId : "")} period={period} close={() => set({ draft: null, for: null, period: null })} opened={(id) => set({ draft: id, for: null })} />;
  }
  return (
    <>
      <AgencyHead title={view === "delays" ? "Delays by Side" : "Prepare reports"} eyebrow="Insights">{client && <Link href={`/w/${client.accountId}/reports`} className="btn">View reports</Link>}{view === "reports" && (client ? client.isPM : pm.length > 0) && <button className="btn primary" onClick={() => set({ draft: "new" }, true)}><Plus size={16} aria-hidden /> New report</button>}</AgencyHead>
      {!clients.length ? <NoClients /> : (
        <div className="ag-stack">
          <div className="ag-bar"><Seg label="View" value={view} onChange={(v) => set({ view: v === "delays" ? v : null })} options={[{ id: "reports", label: "Reports" }, { id: "delays", label: "Delays by side" }]} />{view === "delays" && <label className="ag-filter"><span>Month</span><input type="month" value={period} onChange={(e) => set({ period: e.target.value === thisMonth() ? null : e.target.value || null })} /></label>}</div>
          {q.isLoading && <Loading lines={5} />}
          {q.isError && !d && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {d && view === "delays" && <DelaysBySide d={d} />}
          {d && view === "reports" && (
            <>
            <section className="ag-panel" aria-labelledby="mo"><h2 id="mo">Last six months</h2>
              <ReportGrid clients={d.clients.filter((c) => !client || c.id === client.accountId)} drafts={d.drafts} published={d.published} today={d.today} open={(id) => set({ draft: id }, true)} start={(c, p) => set({ draft: "new", for: c, period: p }, true)} />
            </section>
            <div className="ag-lanes">
              <section className="ag-panel" aria-labelledby="dr"><h2 id="dr">Drafts<span className="ag-n">{d.drafts.length}</span></h2>
                {d.drafts.length ? <ul className="ag-rows">{d.drafts.map((x) => <li key={x.id}><span className="ag-icon"><FileText size={17} aria-hidden /></span><div className="ag-row-main"><strong><button className="ag-link" onClick={() => set({ draft: x.id }, true)}>{x.title || "Untitled report"}</button></strong><span className="ag-meta">{!client && <b>{d.clients.find((c) => c.id === x.account_id)?.name}</b>}<span>{monthName(x.period)}</span><span>Saved by {x.updated_by}, <When at={x.updated_at} /></span></span></div></li>)}</ul> : <p className="ag-meta">No drafts. The client sees a report only after you publish it.</p>}
              </section>
              <section className="ag-panel" aria-labelledby="pb"><h2 id="pb">Published<span className="ag-n">{d.published.length}</span></h2>
                {d.published.length ? <ul className="ag-rows">{d.published.map((x) => <li key={x.id}><span className="ag-icon"><FileText size={17} aria-hidden /></span><div className="ag-row-main"><strong><Link href={`/w/${x.account_id}/reports#published`}>{x.title}</Link></strong><span className="ag-meta">{!client && <b>{d.clients.find((c) => c.id === x.account_id)?.name}</b>}<span>{monthName(x.period)}</span><span>{x.by}, <When at={x.published_at} dateOnly /></span></span></div></li>)}</ul> : <p className="ag-meta">Nothing published yet.</p>}
              </section>
              <section className="ag-panel" aria-labelledby="so"><h2 id="so">Social media reports</h2>
                <ul className="ag-people">{d.clients.filter((c) => !client || c.id === client.accountId).map((c) => { const n = d.social.filter((s) => s.account_id === c.id).reduce((t, s) => t + s.n, 0); return <li key={c.id}><Link href={`/w/${c.id}/social-report`}>{c.name}</Link><small>{n ? `${n} to finish` : "Nothing waiting"}</small></li>; })}</ul>
              </section>
            </div>
            </>
          )}
        </div>
      )}
    </>
  );
}

function DelaysBySide({ d }: { d: Data }) {
  return (
    <>
      <section className="ag-panel" aria-labelledby="ds">
        <h2 id="ds">Working time lost in {monthName(d.period)}</h2>
        <p className="ag-meta">Counted in working hours. Delays that overlap on one side count once.</p>
        <DelayBars rows={d.delays} />
        <details className="ag-more"><summary>Show as a table</summary>
          <div className="table-wrap"><table className="table"><thead><tr><th>Client</th><th>Side</th><th>Time lost</th><th>Delays</th></tr></thead><tbody>{d.delays.flatMap((c) => SIDES.map(([s, label]) => <tr key={c.id + s}><td>{c.name}</td><td>{label}</td><td className="num">{c.minutes ? hours(c.minutes[s]) : "Not measured"}</td><td className="num">{c.delays[s]}</td></tr>))}</tbody></table></div>
        </details>
      </section>
      <section className="ag-panel" aria-labelledby="kp">
        <h2 id="kp">Deadlines each side kept</h2>
        <div className="table-wrap"><table className="table"><thead><tr><th>Client</th>{KEPT.map(([k, label, side]) => <th key={k}>{label}<br /><span className="muted">{side}</span></th>)}<th>What caused delays</th></tr></thead>
          <tbody>{d.delays.map((c) => <tr key={c.id}><td><strong>{c.name}</strong>{c.disputed > 0 && <span className="ag-meta">{c.disputed} questioned</span>}</td>{KEPT.map(([k]) => { const [ok, all] = c.kept[k]; return <td key={k} className="num">{all ? `${ok} of ${all}` : <span className="muted">None due</span>}</td>; })}<td>{Object.entries(c.kinds).map(([k, n]) => `${DELAY_LABEL[k as DelayKind]} (${n})`).join(", ") || <span className="muted">No delays</span>}</td></tr>)}</tbody>
        </table></div>
      </section>
    </>
  );
}

function Editor({ d, draft, seed, clientId, period, close, opened }: { d: Data; draft?: Draft; seed: string; clientId: string; period: string; close: () => void; opened: (id: string) => void }) {
  const { clients } = useAgency();
  const { save, busy, error, fields } = useSave();
  const from = { client: clientId, period: draft?.period ?? period, title: draft?.title ?? "", summary: draft?.summary ?? "", highlights: draft?.highlights ?? [], asOf: draft?.data_as_of ?? "", file: draft?.file_id ?? null as string | null, filename: draft?.filename ?? "" };
  const [f, setF, reset] = useDraft(`report:${draft?.id ?? `new${seed}`}:${draft?.revision ?? 0}`, from);
  const [note, setNote] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const dirty = JSON.stringify(f) !== JSON.stringify(from);
  const may = clients.find((c) => c.accountId === f.client)?.isPM ?? false;
  const name = clients.find((c) => c.accountId === f.client)?.accountName;
  const line = (n: number, patch: Partial<Highlight>) => setF({ ...f, highlights: f.highlights.map((h, i) => (i === n ? { ...h, ...patch } : h)) });
  async function store() {
    const r = await save<{ id: string }>("/api/portal/agency/reporting/drafts", "POST", { clientId: f.client, id: draft?.id, expectedRevision: draft?.revision, period: f.period, title: f.title, summary: f.summary, highlights: f.highlights.filter((h) => h.label.trim() && h.value.trim()), dataAsOf: f.asOf || null, fileId: f.file }, "Draft saved.");
    if (r) { reset(f); opened(r.id); }
  }
  async function facts() {
    setNote(null); setWorking("Reading the month’s figures…");
    try {
      const { items } = await api<{ items: Highlight[] }>(`/api/portal/agency/reporting/facts?client=${f.client}&period=${f.period}`);
      const add = items.filter((x) => !f.highlights.some((h) => h.label === x.label));
      if (!add.length) setNote(items.length ? "Those figures are already in the report." : "The portal has no figures for this month yet.");
      setF({ ...f, highlights: [...f.highlights.filter((h) => h.label || h.value), ...add].slice(0, 8), asOf: f.asOf || (d.today < `${f.period}-28` ? d.today : f.asOf) });
    } catch (e) { setNote(errMsg(e)); } finally { setWorking(null); }
  }
  async function attach(file?: File) {
    if (!file) return;
    setNote(null); setWorking("Uploading…");
    try { const id = await uploadFile(f.client, file, "reference"); setF({ ...f, file: id, filename: file.name }); } catch (e) { setNote(errMsg(e)); } finally { setWorking(null); }
  }
  return (
    <>
      <AgencyHead title={draft ? "Edit report" : "New report"} eyebrow={name ?? "Reporting"} />
      <div className="ag-stack">
        <div className="ag-bar"><button className="btn sm ghost" onClick={close}><ArrowLeft size={15} aria-hidden /> All reports</button><span className={`badge ${dirty || !draft ? "warn" : "green"}`} role="status">{dirty || !draft ? "Not saved" : "Draft saved"}</span></div>
        <div className="ag-editor">
          <form className="ag-panel ag-form" onSubmit={(e) => { e.preventDefault(); void store(); }}>
            <div className="ag-cols">
              <Field label="Client"><select className="input" required disabled={!!draft} value={f.client} onChange={(e) => setF({ ...f, client: e.target.value, file: null, filename: "" })}><option value="">Choose a client</option>{clients.filter((c) => c.isPM).map((c) => <option key={c.accountId} value={c.accountId}>{c.accountName}</option>)}</select></Field>
              <Field label="Month" error={fields.period}><input className="input" type="month" required value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })} /></Field>
            </div>
            <Field label="Title" error={fields.title}><input className="input" required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder={`${monthName(f.period)} report`} /></Field>
            <Field label="Summary"><textarea className="input" rows={8} maxLength={8000} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></Field>
            <fieldset className="ag-highlights"><legend className="label">Key figures</legend>
              {f.highlights.map((h, n) => <div key={n}><input className="input" aria-label={`Figure ${n + 1} name`} maxLength={120} placeholder="Name" value={h.label} onChange={(e) => line(n, { label: e.target.value })} /><input className="input" aria-label={`Figure ${n + 1} value`} maxLength={120} placeholder="Value" value={h.value} onChange={(e) => line(n, { value: e.target.value })} /><button type="button" className="ag-x" aria-label={`Remove figure ${n + 1}`} onClick={() => setF({ ...f, highlights: f.highlights.filter((_, i) => i !== n) })}><X size={16} aria-hidden /></button></div>)}
              <div className="ag-actions"><button type="button" className="btn sm" disabled={!f.client || !f.period || !!working} onClick={() => void facts()}><Sparkles size={14} aria-hidden /> Add this month’s figures</button><button type="button" className="btn sm" disabled={f.highlights.length >= 8} onClick={() => setF({ ...f, highlights: [...f.highlights, { label: "", value: "" }] })}><Plus size={14} aria-hidden /> Add a figure</button></div>
            </fieldset>
            <div className="ag-cols">
              <Field label="Figures go up to" hint="Needed before publishing" error={fields.dataAsOf}><input className="input" type="date" max={d.today} value={f.asOf} onChange={(e) => setF({ ...f, asOf: e.target.value })} /></Field>
              <Field label="Attachment (optional)" error={fields.fileId} hint={f.filename ? <>{f.filename} <button type="button" className="ag-link" onClick={() => setF({ ...f, file: null, filename: "" })}>Remove</button></> : "PDF or image"}><input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" disabled={!f.client || !!working} onChange={(e) => void attach(e.target.files?.[0])} /></Field>
            </div>
            {(note || working) && <p className="ag-meta" role="status">{working ?? note}</p>}
            <Problem text={error} />
            <div className="ag-actions">
              <button className={`btn ${dirty || !draft ? "primary" : ""}`} disabled={busy || !!working || !may || (!dirty && !!draft)}>Save draft</button>
              {draft && <Sure className={`btn ${dirty ? "" : "primary"}`} ask={`${name} will see this and get an email.`} yes="Publish" busy={busy || dirty || !may} onYes={async () => { if (await save(`/api/portal/agency/reporting/drafts/${draft.id}`, "POST", { expectedRevision: draft.revision }, "Published to the client.")) close(); }}>Publish to client</Sure>}
              {draft && <Sure className="btn danger" ask="Discard this draft?" yes="Discard" busy={busy} onYes={async () => { if (await save(`/api/portal/agency/reporting/drafts/${draft.id}`, "DELETE", {}, "Draft discarded.")) close(); }}>Discard</Sure>}
              {dirty && draft && <span className="ag-meta">Save before publishing.</span>}
            </div>
          </form>
          <aside className="ag-panel ag-preview" aria-label="Preview"><div className="eyebrow">What the client will read</div><h2>{f.title || "Untitled report"}</h2><p className="ag-meta">{monthName(f.period)}{f.asOf && <> · figures up to <When at={f.asOf} tz="UTC" dateOnly /></>}</p>{f.highlights.some((h) => h.label && h.value) && <dl>{f.highlights.filter((h) => h.label && h.value).map((h, n) => <div key={n}><dt>{h.label}</dt><dd>{h.value}</dd></div>)}</dl>}<p className="ag-terms">{f.summary || <span className="muted">The summary appears here.</span>}</p>{f.filename && <p className="ag-meta"><FileText size={14} aria-hidden /> {f.filename}</p>}</aside>
        </div>
      </div>
    </>
  );
}
