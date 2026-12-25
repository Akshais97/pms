"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Paperclip } from "lucide-react";
import { api, ApiClientError, errMsg, newRequestId, uploadFile } from "@/lib/client/api";
import { Ask } from "@/components/Ask";
import { useAccount } from "@/components/Shell";
import { ErrorState, Loading, PageHead, Success, When } from "@/components/ui";
import { BRIEF_STATUS_LABEL, FIELD_LABELS, assessBrief, type MonthlyFields, type OneOffFields } from "@/lib/shared/brief";

type Brief = {
  id: string; title: string; kind: "monthly" | "one_off"; status: string; project_name: string | null; due_at: string | null; revision: number;
  draft: Record<string, unknown> | null; draft_file_ids: string[]; first_receipt_at: string | null; complete_receipt_at: string | null; accepted_at: string | null;
  clarification: { fields: string[]; reason: string } | null; clarification_due_at: string | null; closed_at: string | null; closed_reason: string | null; amend_requested_at: string | null; amend_request: string | null;
  submissions: { id: string; seq: number; mode: string; missing: string[]; submitted_at: string; submitted_by: string }[];
  reviews: { id: string; outcome: string; accepted_fields: string[]; requested_fields: string[]; reason: string | null; decided_at: string; reviewer: string }[];
  files: { id: string; filename: string }[];
  blockers: { id: string; cause: string; opened_at: string; resolved_at: string | null }[];
};

/** Flat form model; converted to the API's field snapshot. Budget is entered in major units. */
type FormModel = {
  collections: string; offersMode: "" | "offer" | "none"; offersText: string; budgetMode: "unknown" | "none" | "paid"; budgetAmount: string; budgetCurrency: string;
  festiveMode: "" | "dates" | "none"; festiveText: string; objective: string; website: string; instructions: string;
  title: string; type: string; description: string; deliverables: string; priority: string; requestedDate: string;
};

function toForm(d: Record<string, unknown> | null): FormModel {
  const f = (d ?? {}) as MonthlyFields & OneOffFields;
  return {
    collections: f.collections ?? "", offersMode: f.offers?.mode ?? "", offersText: f.offers?.text ?? "",
    budgetMode: f.budget?.mode ?? "unknown", budgetAmount: f.budget?.amountMinor ? String(f.budget.amountMinor / 100) : "", budgetCurrency: f.budget?.currency ?? "INR",
    festiveMode: f.festiveDates?.mode ?? "", festiveText: f.festiveDates?.text ?? "", objective: f.objective ?? "", website: f.website ?? "", instructions: f.instructions ?? "",
    title: f.title ?? "", type: f.type ?? "", description: f.description ?? "", deliverables: f.deliverables ?? "", priority: f.priority ?? "", requestedDate: f.requestedDate ?? "",
  };
}
function toFields(kind: string, m: FormModel): Record<string, unknown> {
  const t = (s: string) => (s.trim() ? s.trim() : undefined);
  if (kind === "one_off") return Object.fromEntries(Object.entries({ title: t(m.title), type: t(m.type), description: t(m.description), deliverables: t(m.deliverables), priority: t(m.priority), requestedDate: t(m.requestedDate) }).filter(([, v]) => v !== undefined));
  const out: Record<string, unknown> = {};
  if (t(m.collections)) out.collections = t(m.collections);
  if (m.offersMode) out.offers = m.offersMode === "none" ? { mode: "none" } : { mode: "offer", text: t(m.offersText) };
  if (m.budgetMode === "none") out.budget = { mode: "none" };
  else if (m.budgetMode === "paid") {
    const amt = Number(m.budgetAmount);
    out.budget = { mode: "paid", ...(Number.isFinite(amt) && amt > 0 ? { amountMinor: Math.round(amt * 100) } : {}), ...(m.budgetCurrency ? { currency: m.budgetCurrency.toUpperCase() } : {}) };
  }
  if (m.festiveMode) out.festiveDates = m.festiveMode === "none" ? { mode: "none" } : { mode: "dates", text: t(m.festiveText) };
  if (t(m.objective)) out.objective = t(m.objective);
  if (t(m.website)) out.website = t(m.website);
  if (t(m.instructions)) out.instructions = t(m.instructions);
  return out;
}

export default function BriefPage() {
  const acct = useAccount();
  const { id } = useParams<{ id: string }>();
  const key = ["brief", acct.accountId, id];
  const q = useQuery({ queryKey: key, queryFn: () => api<Brief>(`/api/portal/clients/${acct.accountId}/briefs/${id}`) });
  if (q.isLoading) return <Loading lines={8} />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} homeHref={`/w/${acct.accountId}/overview`} />;
  const b = q.data;
  return (
    <>
      <PageHead eyebrow={`${b.project_name ?? "New request"} · ${b.kind === "monthly" ? "Monthly campaign brief" : "One-off request"}`} title={b.title}>
        <span className={`badge ${b.status === "accepted" ? "green" : b.status === "clarification_requested" ? "warn" : ""}`}>{BRIEF_STATUS_LABEL[b.status]}</span>
      </PageHead>
      <div className="grid brief-columns">
        <div className="stack" style={{ minWidth: 0 }}>
          {b.clarification && b.status === "clarification_requested" && (
            <div className="alert warn" role="status"><div><strong>Your agency needs more detail.</strong> {b.clarification.reason} <div className="small">Needed: {b.clarification.fields.map((f) => FIELD_LABELS[f] ?? f).join(", ")}{b.due_at && <> · by <When at={b.clarification_due_at ?? b.due_at} tz={acct.timezone} /></>}</div></div></div>
          )}
          {b.closed_at && <div className="alert" role="status"><div><strong>{b.status === "declined" ? "Your agency declined this request." : "This brief was cancelled."}</strong> {b.closed_reason}<div className="small muted"><When at={b.closed_at} tz={acct.timezone} /></div></div></div>}
          {b.amend_requested_at && <div className="alert" role="status"><div><strong>{acct.isAgency ? "The client asked to change this brief." : "Your agency has your change request."}</strong> {b.amend_request}</div></div>}
          {acct.isAgency ? <AgencyBriefView b={b} /> : <BriefForm b={b} queryKey={key} />}
        </div>
        <aside className="stack">
          <section className="card stack small">
            <h2>Record</h2>
            <div className="spread"><span>Due</span><When at={b.due_at} tz={acct.timezone} /></div>
            {b.clarification_due_at && b.status === "clarification_requested" && <div className="spread"><span>More detail due</span><When at={b.clarification_due_at} tz={acct.timezone} /></div>}
            <div className="spread"><span>First received</span><When at={b.first_receipt_at} tz={acct.timezone} /></div>
            <div className="spread"><span>Complete received</span><When at={b.complete_receipt_at} tz={acct.timezone} /></div>
            <div className="spread"><span>Accepted by agency</span><When at={b.accepted_at} tz={acct.timezone} /></div>
          </section>
          <section className="card">
            <h2>Submissions</h2>
            {b.submissions.length === 0 ? <p className="small muted">Nothing shared yet. Your draft is private until you share it.</p> : (
              <ol className="list small">
                {[...b.submissions].reverse().map((s) => (
                  <li key={s.id}>
                    <strong>#{s.seq} {s.mode === "complete" ? "Complete" : "Partial"}</strong> · {s.submitted_by} · <When at={s.submitted_at} tz={acct.timezone} />
                    {s.missing.length > 0 && <div className="muted">Missing: {s.missing.map((m) => FIELD_LABELS[m] ?? m).join(", ")}</div>}
                  </li>
                ))}
              </ol>
            )}
            {b.reviews.length > 0 && <>
              <h3 style={{ marginTop: 12 }}>Agency review</h3>
              <ol className="list small">
                {b.reviews.map((r) => <li key={r.id}><strong>{r.outcome === "accepted" ? "Accepted" : "Clarification requested"}</strong> · {r.reviewer} · <When at={r.decided_at} tz={acct.timezone} />{r.reason && <div className="muted">{r.reason}</div>}</li>)}
              </ol>
            </>}
          </section>
          {b.blockers.length > 0 && (
            <section className="card small">
              <h2>Delays on record</h2>
              <ul className="list">{b.blockers.map((x) => <li key={x.id}>{x.cause}<div className="muted">Opened <When at={x.opened_at} tz={acct.timezone} />{x.resolved_at ? <> · resolved <When at={x.resolved_at} tz={acct.timezone} /></> : " · open"}</div></li>)}</ul>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}

function AgencyBriefView({ b }: { b: Brief }) {
  const acct = useAccount();
  return (
    <section className="card stack">
      <p style={{ margin: 0 }}>Client drafts stay private until they&apos;re shared. Review what the client sent in Intake.</p>
      <div><Link className="btn primary" href={`/agency/intake?client=${acct.accountId}&brief=${b.id}`}>Open in Intake</Link></div>
    </section>
  );
}

function BriefForm({ b, queryKey }: { b: Brief; queryKey: unknown[] }) {
  const acct = useAccount();
  const qc = useQueryClient();
  const { register, watch, handleSubmit, getValues, reset } = useForm<FormModel>({ defaultValues: toForm(b.draft) });
  const [fileIds, setFileIds] = useState<string[]>(b.draft_file_ids ?? []);
  const [fileNames, setFileNames] = useState<Record<string, string>>(Object.fromEntries(b.files.map((f) => [f.id, f.filename])));
  const [revision, setRevision] = useState(b.revision);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string; receipt?: { receivedAt: string; missing: string[]; complete: boolean } } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const rid = useRef(newRequestId());
  const values = watch();
  const live = useMemo(() => assessBrief(b.kind, toFields(b.kind, values) as MonthlyFields), [b.kind, values]);
  const locked = b.status === "accepted" || !!b.closed_at;
  const mine = `/api/portal/clients/${acct.accountId}/briefs/${b.id}`;
  const refresh = [queryKey, ["inbox", acct.accountId], ["briefs", acct.accountId]];


  const run = async (action: "save" | "partial" | "complete") => {
    setBusy(action);
    setMsg(null);
    setFieldErrors({});
    const fields = toFields(b.kind, getValues());
    try {
      if (action === "save") {
        const r = await api<{ revision: number; missing: string[] }>(`/api/portal/clients/${acct.accountId}/briefs/${b.id}`, { method: "PATCH", json: { requestId: rid.current, expectedRevision: revision, fields, fileIds } });
        setRevision(r.revision);
        setMsg({ kind: "ok", text: "Draft saved. Only your team can see it until you share it." });
      } else {
        const r = await api<{ revision: number; receipt: { receivedAt: string; missing: string[]; complete: boolean } }>(`/api/portal/clients/${acct.accountId}/briefs/${b.id}/submissions`, { method: "POST", json: { requestId: rid.current, expectedRevision: revision, mode: action, fields, fileIds } });
        setRevision(r.revision);
        setMsg({ kind: "ok", text: r.receipt.complete ? "Brief submitted." : "Shared with your agency.", receipt: r.receipt });
      }
      rid.current = newRequestId();
      qc.invalidateQueries({ queryKey });
      qc.invalidateQueries({ queryKey: ["inbox", acct.accountId] });
    } catch (e) {
      if (e instanceof ApiClientError) {
        setFieldErrors(e.fieldErrors ?? {});
        const rev = (e.extra as { revision?: number })?.revision;
        if (typeof rev === "number") setRevision(rev);
        if (e.status === 409 && e.code === "conflict") {
          setMsg({ kind: "error", text: e.message });
        } else setMsg({ kind: "error", text: e.message });
      } else setMsg({ kind: "error", text: errMsg(e) });
      rid.current = newRequestId();
    } finally {
      setBusy(null);
    }
  };

  const reloadLatest = async () => {
    const fresh = await qc.fetchQuery({ queryKey, queryFn: () => api<Brief>(`/api/portal/clients/${acct.accountId}/briefs/${b.id}`) });
    setRevision(fresh.revision);
    setMsg({ kind: "ok", text: "Loaded the latest revision. Your unsaved text is still in the form; save again to keep it." });
    void reset;
  };

  const onFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    setUploading(true);
    try {
      for (const f of Array.from(list)) {
        const id = await uploadFile(acct.accountId, f, "brief");
        setFileIds((x) => [...x, id]);
        setFileNames((n) => ({ ...n, [id]: f.name }));
      }
    } catch (e) {
      setMsg({ kind: "error", text: `${errMsg(e)} The file wasn't attached.` });
    } finally {
      setUploading(false);
    }
  };

  const fe = (k: string) => fieldErrors[k] ?? fieldErrors[`fields.${k}`];
  const txt = (name: keyof FormModel, label: string, opts: { area?: boolean; required?: boolean } = {}) => (
    <label className="field">
      <span className="label">{label}{opts.required && <span className="muted"> (required)</span>}</span>
      {opts.area ? <textarea className="input" disabled={locked} aria-invalid={!!fe(name)} {...register(name)} /> : <input className="input" disabled={locked} aria-invalid={!!fe(name)} {...register(name)} />}
      {fe(name) && <span className="err">{fe(name)}</span>}
    </label>
  );

  return (
    <>
    <form className="card stack" onSubmit={handleSubmit(() => run("complete"))} aria-describedby="brief-status">
      {msg && (msg.kind === "ok" ? (
        <Success>
          {msg.text}
          {msg.receipt && <div className="small">Receipt: received <When at={msg.receipt.receivedAt} tz={acct.timezone} />{msg.receipt.missing.length ? <> · still missing: {msg.receipt.missing.map((m) => FIELD_LABELS[m] ?? m).join(", ")}</> : " · all core inputs supplied"}</div>}
        </Success>
      ) : (
        <div className="alert error" role="alert"><div className="stack" style={{ gap: 6 }}><span>{msg.text}</span>{msg.text.includes("Reload") && <div><button type="button" className="btn sm" onClick={reloadLatest}>Load latest revision</button></div>}</div></div>
      ))}
      <div id="brief-status" className="small muted">{live.missing.length ? `${live.missing.length} required input${live.missing.length > 1 ? "s" : ""} still needed: ${live.missing.map((m) => FIELD_LABELS[m]).join(", ")}.` : "All required inputs are filled in."}</div>

      {b.kind === "monthly" ? (
        <>
          {txt("collections", "Collections", { area: true, required: true })}
          <fieldset className="field" style={{ border: 0, padding: 0 }}>
            <legend className="label">Offers <span className="muted">(required)</span></legend>
            <div className="radio-row"><label><input type="radio" value="offer" disabled={locked} {...register("offersMode")} /> We have offers</label><label><input type="radio" value="none" disabled={locked} {...register("offersMode")} /> No offer</label></div>
            {values.offersMode === "offer" && <textarea className="input" disabled={locked} aria-label="Offer details" {...register("offersText")} />}
            {fe("offers") && <span className="err">{fe("offers")}</span>}
          </fieldset>
          <fieldset className="field" style={{ border: 0, padding: 0 }}>
            <legend className="label">Paid media budget <span className="muted">(required)</span></legend>
            <div className="radio-row"><label><input type="radio" value="unknown" disabled={locked} {...register("budgetMode")} /> Not decided yet</label><label><input type="radio" value="paid" disabled={locked} {...register("budgetMode")} /> Paid budget</label><label><input type="radio" value="none" disabled={locked} {...register("budgetMode")} /> No paid spend</label></div>
            {values.budgetMode === "paid" && (
              <div className="row">
                <label className="field" style={{ width: 120 }}><span className="label">Currency</span><input className="input" maxLength={3} disabled={locked} {...register("budgetCurrency")} /></label>
                <label className="field" style={{ flex: 1 }}><span className="label">Amount</span><input className="input" inputMode="decimal" disabled={locked} {...register("budgetAmount")} /></label>
              </div>
            )}
            {fe("budget") && <span className="err">{fe("budget")}</span>}
          </fieldset>
          <fieldset className="field" style={{ border: 0, padding: 0 }}>
            <legend className="label">Festive or key dates <span className="muted">(required)</span></legend>
            <div className="radio-row"><label><input type="radio" value="dates" disabled={locked} {...register("festiveMode")} /> We have dates</label><label><input type="radio" value="none" disabled={locked} {...register("festiveMode")} /> No relevant dates</label></div>
            {values.festiveMode === "dates" && <textarea className="input" disabled={locked} aria-label="Dates" {...register("festiveText")} />}
            {fe("festiveDates") && <span className="err">{fe("festiveDates")}</span>}
          </fieldset>
          {txt("objective", "Campaign objective", { area: true, required: true })}
          {txt("website", "Website requirements (optional)", { area: true })}
          {txt("instructions", "Special instructions (optional)", { area: true })}
        </>
      ) : (
        <>
          {txt("title", "Title", { required: true })}
          <label className="field"><span className="label">Request type</span><select className="input" disabled={locked} {...register("type")}><option value="">Choose</option><option value="creative">Creative</option><option value="website">Website / development</option><option value="seo_content">SEO / content</option><option value="campaign_media">Campaign / media</option></select>{fe("type") && <span className="err">{fe("type")}</span>}</label>
          {txt("description", "Description", { area: true, required: true })}
          {txt("deliverables", "Deliverables", { area: true, required: true })}
          <label className="field"><span className="label">Priority</span><select className="input" disabled={locked} {...register("priority")}><option value="">Choose</option><option value="normal">Normal</option><option value="high">High</option><option value="critical">Critical</option></select></label>
          <label className="field"><span className="label">Requested date (optional)</span><input type="date" className="input" disabled={locked} {...register("requestedDate")} /><span className="hint">Becomes a commitment only after your agency assesses it.</span></label>
        </>
      )}

      <div className="field">
        <span className="label">Attachments</span>
        <ul className="list small">{fileIds.map((f) => <li key={f} className="spread"><span><Paperclip size={13} aria-hidden /> {fileNames[f] ?? "File"}</span>{!locked && <button type="button" className="btn ghost sm" onClick={() => setFileIds(fileIds.filter((x) => x !== f))}>Remove</button>}</li>)}</ul>
        {!locked && <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" multiple onChange={(e) => onFiles(e.target.files)} aria-label="Add attachments" />}
        {uploading && <span className="hint">Uploading and checking…</span>}
        {fe("fileIds") && <span className="err">{fe("fileIds")}</span>}
      </div>

      {!locked && (
        <div className="row">
          <button type="button" className="btn" disabled={!!busy || uploading} onClick={() => run("save")}>{busy === "save" ? "Saving…" : "Save draft"}</button>
          <button type="button" className="btn" disabled={!!busy || uploading} onClick={() => run("partial")}>{busy === "partial" ? "Sharing…" : "Share partial"}</button>
          <button type="submit" className="btn primary" disabled={!!busy || uploading}>{busy === "complete" ? "Submitting…" : "Submit complete brief"}</button>
        </div>
      )}
      {b.status === "accepted" && !b.amend_requested_at && <p className="small muted">This brief was accepted. Ask your agency to reopen it if something has changed.</p>}
    </form>
    {b.status === "accepted" && !b.amend_requested_at && <div className="card"><Ask open="Ask to change this brief" label="What needs to change?" send="Send to agency" path={`${mine}/amendment`} body={(reason) => ({ expectedRevision: revision, reason })} refresh={refresh} /></div>}
    {b.kind === "one_off" && !locked && <div className="card"><Ask open="Cancel this request" label="Why? (optional)" send="Cancel request" optional path={`${mine}/cancel`} body={(reason) => ({ expectedRevision: revision, reason })} refresh={refresh} /></div>}
    </>
  );
}
