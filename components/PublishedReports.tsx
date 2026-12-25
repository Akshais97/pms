"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Plus, Trash2 } from "lucide-react";
import { api, errMsg, newRequestId, uploadFile, ApiClientError } from "@/lib/client/api";
import { useAccount } from "./Shell";
import { Empty, ErrorState, Loading, When } from "./ui";

type Report = { id: string; period: string; title: string; summary: string; highlights: { label: string; value: string }[]; file_id: string | null; filename: string | null; data_as_of: string; data_as_of_date: string | null; published_at: string; published_by: string; project: string | null };

const monthName = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** Reports the agency publishes for the client. Every figure here was entered and signed off by the agency; the portal never invents one. */
export function PublishedReports() {
  const acct = useAccount();
  const qc = useQueryClient();
  const key = ["published-reports", acct.accountId];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ reports: Report[] }>(`/api/portal/clients/${acct.accountId}/reports/published`) });
  const [open, setOpen] = useState(false);
  const [now] = useState(() => Date.now());
  // Dates are calendar days in the workspace's time zone, not the browser's and not UTC.
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: acct.timezone }).format(new Date());
  const [form, setForm] = useState(() => {
    const [y, m] = today.split("-").map(Number);
    const prev = new Date(Date.UTC(y, m - 2, 1));
    return { period: prev.toISOString().slice(0, 7), title: "", summary: "", highlights: [{ label: "", value: "" }], dataAsOf: today };
  });
  const [file, setFile] = useState<File | null>(null);
  const [rid, setRid] = useState(newRequestId);
  const publish = useMutation({
    mutationFn: async () => {
      const fileId = file ? await uploadFile(acct.accountId, file, "reference") : null;
      return api(`/api/portal/clients/${acct.accountId}/reports/published`, { method: "POST", json: { requestId: rid, period: form.period, title: form.title || `${monthName(form.period)} performance report`, summary: form.summary, highlights: form.highlights, fileId, dataAsOf: form.dataAsOf } });
    },
    onSuccess: () => { setRid(newRequestId()); setOpen(false); setFile(null); setForm((f) => ({ ...f, title: "", summary: "", highlights: [{ label: "", value: "" }] })); qc.invalidateQueries({ queryKey: key }); },
  });
  const fe = publish.error instanceof ApiClientError ? publish.error.fieldErrors ?? {} : {};
  const reports = q.data?.reports ?? [];
  const latest = reports[0];
  const ageDays = latest ? Math.floor((now - new Date(latest.data_as_of).getTime()) / 86400000) : null;
  return (
    <section className="card stack" aria-labelledby="pub" id="published">
      <div className="spread">
        <div>
          <h2 id="pub" style={{ margin: 0 }}>Published reports</h2>
          {latest && <p className="small muted" style={{ margin: "4px 0 0" }}>Latest data from <When at={latest.data_as_of} tz={acct.timezone} dateOnly />{ageDays != null && ageDays > 35 && <span className="badge warn" style={{ marginLeft: 6 }}>Over a month old</span>}</p>}
        </div>
        {acct.isPM && <button className="btn sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "Cancel" : "Publish a report"}</button>}
      </div>
      {open && (
        <form className="grid cols-2" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); publish.mutate(); }}>
          <label className="field"><span className="label">Month covered</span><input className="input" type="month" required value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} />{fe.period && <span className="err">{fe.period}</span>}</label>
          <label className="field"><span className="label">Data as of</span><input className="input" type="date" required max={today} value={form.dataAsOf} onChange={(e) => setForm({ ...form, dataAsOf: e.target.value })} />{fe.dataAsOf && <span className="err">{fe.dataAsOf}</span>}</label>
          <label className="field" style={{ gridColumn: "1/-1" }}><span className="label">Title</span><input className="input" maxLength={200} value={form.title} placeholder={`${monthName(form.period)} performance report`} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
          <label className="field" style={{ gridColumn: "1/-1" }}><span className="label">Summary for the client</span><textarea className="input" rows={4} maxLength={5000} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} /></label>
          <fieldset className="field" style={{ gridColumn: "1/-1", border: 0, padding: 0, margin: 0 }}>
            <legend className="label">Headline figures (from your reporting tools)</legend>
            <div className="stack" style={{ gap: 6 }}>
              {form.highlights.map((h, i) => (
                <div className="row" key={i}>
                  <input className="input" aria-label={`Figure ${i + 1} label`} placeholder="e.g. Online orders" maxLength={80} value={h.label} onChange={(e) => setForm({ ...form, highlights: form.highlights.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                  <input className="input" aria-label={`Figure ${i + 1} value`} placeholder="e.g. 486" maxLength={80} value={h.value} onChange={(e) => setForm({ ...form, highlights: form.highlights.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />
                  <button type="button" className="btn ghost sm icon" aria-label={`Remove figure ${i + 1}`} onClick={() => setForm({ ...form, highlights: form.highlights.filter((_, j) => j !== i) })}><Trash2 size={14} aria-hidden /></button>
                </div>
              ))}
              {form.highlights.length < 8 && <button type="button" className="btn ghost sm" style={{ alignSelf: "start" }} onClick={() => setForm({ ...form, highlights: [...form.highlights, { label: "", value: "" }] })}><Plus size={14} aria-hidden /> Add figure</button>}
            </div>
          </fieldset>
          <label className="field" style={{ gridColumn: "1/-1" }}><span className="label">Full report (PDF, optional)</span><input className="input" type="file" accept="application/pdf,image/png,image/jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          <div className="row"><button className="btn primary" disabled={publish.isPending}>{publish.isPending ? "Publishing…" : "Publish to client"}</button><span className="small muted">Clients are notified by email.</span></div>
          {publish.isError && !Object.keys(fe).length && <div className="err" role="alert">{errMsg(publish.error)}</div>}
        </form>
      )}
      {q.isLoading && <Loading />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (reports.length === 0 ? <Empty>No reports published yet. Your agency publishes each month&apos;s report here.</Empty> : (
        <ul className="list">
          {reports.map((r) => (
            <li key={r.id} className="stack" style={{ gap: 6 }}>
              <div className="spread">
                <div><strong>{r.title}</strong> <span className="small muted">· {monthName(r.period)}{r.project ? ` · ${r.project}` : ""}</span></div>
                {r.file_id && <a className="btn sm" href={`/api/portal/clients/${acct.accountId}/files/${r.file_id}/download`}><FileText size={14} aria-hidden /> {r.filename ?? "Download"}</a>}
              </div>
              {r.highlights.length > 0 && <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>{r.highlights.map((h, i) => <div key={i} className="hl"><span className="small muted">{h.label}</span><strong>{h.value}</strong></div>)}</div>}
              {r.summary && <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{r.summary}</p>}
              <div className="small muted">Published by {r.published_by} on <When at={r.published_at} tz={acct.timezone} /> · data as of {r.data_as_of_date ? <time dateTime={r.data_as_of_date}>{new Date(`${r.data_as_of_date}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</time> : <When at={r.data_as_of} tz={acct.timezone} dateOnly />}</div>
            </li>
          ))}
        </ul>
      ))}
      <style>{`.hl{display:flex;flex-direction:column;padding:8px 12px;border-radius:10px;background:var(--surface-2);min-width:120px}.hl strong{font-size:20px}`}</style>
    </section>
  );
}
