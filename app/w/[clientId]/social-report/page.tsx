"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { inPage } from "@/lib/client/in-page";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileUp, Plus } from "lucide-react";
import { api, ApiClientError, errMsg, newRequestId, uploadFile } from "@/lib/client/api";
import { reportNumber, socialInsights, type SocialReport } from "@/lib/shared/social-report";
import { METRIC_LABELS, PLATFORMS, needsReview, type MetricRow } from "@/lib/shared/report-metrics";
import { useAccount } from "@/components/Shell";
import { Empty, ErrorState, Loading, PageHead, Success, When } from "@/components/ui";
import { SocialCharts } from "./SocialCharts";
import "./social-report.css";

type Entry = {
  id: string; filename: string; createdAt: string; status: string; period: string | null; revision: number; creator: string;
  publishedAt: string | null; publisher: string | null; replacesId: string | null; extractor: string | null; problem: string | null;
  mine: boolean; pendingReview: number; report: SocialReport; metrics: MetricRow[];
};
type Library = { items: Entry[]; canUpload: boolean; canEdit: boolean; canPublish: boolean; aiExtraction: boolean };

const STATUS: Record<string, [string, string]> = {
  processing: ["Extracting", "warn"], draft: ["Draft · in review", "pink"], published: ["Published", "green"],
  failed: ["Extraction failed", "red"], unpublished: ["Withdrawn", ""], replaced: ["Replaced", ""],
};
const PROBLEM: Record<string, string> = {
  no_metrics_found: "No labelled figures were found in the text of this PDF. It may be scanned or use an unfamiliar layout. Enter the figures from the source pages below.",
  ai_unavailable: "Some figures couldn't be read automatically. Check the source pages and enter what's missing.",
  unreadable_pdf: "This PDF couldn't be read. Export an unlocked PDF and upload it again, or retry.",
  too_many_pages: "This PDF has more than 60 pages. Upload a shorter report.",
  file_unavailable: "The uploaded PDF couldn't be opened. Try again.",
  retries_exhausted: "Extraction stopped after several attempts. Retry, or enter the figures manually.",
};
const monthName = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

export default function SocialReportPage() {
  const acct = useAccount();
  const sp = useSearchParams();
  const qc = useQueryClient();
  const base = `/api/portal/clients/${acct.accountId}/social-reports`;
  const page = `/w/${acct.accountId}/social-report`;
  const key = ["social-reports", acct.accountId];
  const query = useQuery({ queryKey: key, queryFn: () => api<Library>(base) });
  const [file, setFile] = useState<File | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const attempt = useRef<{ file: File; fileId?: string; requestId: string } | null>(null);
  const upload = useMutation({
    mutationFn: async (selected: File) => {
      if (!/\.pdf$/i.test(selected.name) || selected.size > 20 * 1024 * 1024) throw new ApiClientError(400, "bad_report", "Choose a PDF under 20 MB.");
      // A retry reuses the uploaded file and the same request, so nothing is created twice.
      const intent = attempt.current?.file === selected ? attempt.current : { file: selected, requestId: newRequestId() };
      attempt.current = intent;
      const pdf = selected.type ? selected : new File([selected], selected.name, { type: "application/pdf" });
      intent.fileId ??= await uploadFile(acct.accountId, pdf, "reference");
      return api<{ id: string }>(base, { method: "POST", json: { fileId: intent.fileId, requestId: intent.requestId } });
    },
    onSuccess: async ({ id }) => {
      setFile(null);
      attempt.current = null;
      if (picker.current) picker.current.value = "";
      await qc.invalidateQueries({ queryKey: key });
      inPage.replace(`${page}?report=${id}`);
    },
  });
  const entries = query.data?.items ?? [];
  const selected = entries.find(entry => entry.id === sp.get("report")) ?? (sp.has("report") ? undefined : entries.find(e => e.status === "published") ?? entries[0]);
  return <>
    <PageHead eyebrow="Insights" title="Social Media Report">
      <Link className="btn sm" href={`/w/${acct.accountId}/reports`}>Reports & Analytics</Link>
    </PageHead>
    {query.data?.canUpload && <form className="card social-upload" onSubmit={e => { e.preventDefault(); if (file && !upload.isPending) upload.mutate(file); }}>
      <label className="field"><span className="label">Upload a social media report (PDF, up to 20 MB and 60 pages)</span><input ref={picker} type="file" accept="application/pdf,.pdf" disabled={upload.isPending}
        onChange={e => { setFile(e.target.files?.[0] ?? null); upload.reset(); }} /></label>
      <button className="btn primary" disabled={!file || upload.isPending}><FileUp size={17} aria-hidden /> {upload.isPending ? "Extracting figures…" : acct.isAgency ? "Upload for review" : "Send to agency for review"}</button>
      <p className="small muted" style={{ margin: 0 }}>{acct.isAgency ? "Figures are extracted into a draft. Check them against the source pages, then the PM publishes." : "Your agency checks the figures before the report is published to your team."}</p>
      {upload.isError && <p className="alert error" role="alert">{errMsg(upload.error)} Your file is kept; press the button again to retry.</p>}
    </form>}
    {query.isLoading && <Loading />}
    {query.isError && <ErrorState error={query.error} onRetry={() => query.refetch()} />}
    {query.data && !entries.length && <Empty>{acct.isAgency ? "Upload a PDF to start a performance report." : "No performance reports have been published for this workspace yet."}</Empty>}
    {entries.length > 0 && <div className="stack social-library">
      <div className="spread">
        <label className="field"><span className="label">Report</span>
          <select className="input" value={selected?.id ?? ""} onChange={e => inPage.push(`${page}?report=${e.target.value}`)}>
            {!selected && <option value="" disabled>Choose a report</option>}
            {entries.map(item => <option key={item.id} value={item.id}>{item.period ? monthName(item.period) : item.filename} · {STATUS[item.status]?.[0] ?? item.status}</option>)}
          </select>
        </label>
        {selected && <Source href={`${base}/${selected.id}/source`} />}
      </div>
      {selected ? <Report key={selected.id} entry={selected} lib={query.data!} source={`${base}/${selected.id}/source`} /> : <Empty>Choose a report from this workspace.</Empty>}
    </div>}
  </>;
}

function Source({ href, pages }: { href: string; pages?: (number | null)[] }) {
  const unique = [...new Set(pages?.filter((p): p is number => p != null))].sort((a, b) => a - b);
  if (!unique.length) return <Link className="btn sm" href={href} target="_blank" rel="noreferrer">Source PDF <ExternalLink size={14} aria-hidden /></Link>;
  return <span className="social-sources">{unique.map(page => <a key={page} href={`${href}#page=${page}`} target="_blank" rel="noreferrer" aria-label={`Source PDF page ${page}`}>p. {page}</a>)}</span>;
}

function Report({ entry, lib, source }: { entry: Entry; lib: Library; source: string }) {
  const acct = useAccount();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const rid = useRef(newRequestId());
  const action = useMutation({
    mutationFn: (a: "publish" | "unpublish" | "revise" | "retry") => api<{ id: string }>(`/api/portal/clients/${acct.accountId}/social-reports/${entry.id}/actions`, { method: "POST", json: { requestId: rid.current, action: a, expectedRevision: entry.revision } }),
    onSuccess: (r, a) => {
      rid.current = newRequestId();
      setMsg({ ok: true, text: a === "publish" ? "Published. Your client can see these figures now." : a === "unpublish" ? "Withdrawn from the client workspace." : a === "revise" ? "Replacement draft created. The published figures stay visible until you publish it." : "Extraction finished." });
      qc.invalidateQueries({ queryKey: ["social-reports", acct.accountId] });
      if (a === "revise" && r.id !== entry.id) inPage.replace(`/w/${acct.accountId}/social-report?report=${r.id}`);
    },
    onError: e => setMsg({ ok: false, text: errMsg(e) }),
  });
  const [label, badge] = STATUS[entry.status] ?? [entry.status, ""];
  const editable = lib.canEdit && entry.status === "draft";
  return <div className="stack social-dashboard">
    <div className="spread">
      <div>
        <h2 className="social-period" style={{ margin: 0 }}>{entry.period ? monthName(entry.period) : "Reporting month not set"}</h2>
        <div className="small muted"><span className={`badge ${badge}`}>{label}</span> · {entry.filename} · uploaded by {entry.creator} <When at={entry.createdAt} tz={acct.timezone} />
          {entry.publishedAt && <> · published by {entry.publisher} <When at={entry.publishedAt} tz={acct.timezone} /></>}
          {entry.extractor && <> · extractor {entry.extractor}</>}</div>
      </div>
      <div className="row">
        {lib.canPublish && entry.status === "draft" && <button className="btn primary" disabled={action.isPending || entry.pendingReview > 0 || !entry.period} onClick={() => action.mutate("publish")}>{entry.replacesId ? "Publish replacement" : "Publish to client"}</button>}
        {lib.canEdit && ["published", "unpublished"].includes(entry.status) && <button className="btn" disabled={action.isPending} onClick={() => action.mutate("revise")}>Correct figures</button>}
        {lib.canPublish && entry.status === "published" && <button className="btn ghost" disabled={action.isPending} onClick={() => action.mutate("unpublish")}>Withdraw</button>}
        {entry.status === "failed" && (lib.canEdit || entry.mine) && <button className="btn" disabled={action.isPending} onClick={() => action.mutate("retry")}>Retry extraction</button>}
      </div>
    </div>
    {msg && (msg.ok ? <Success>{msg.text}</Success> : <div className="alert error" role="alert">{msg.text}</div>)}
    {entry.problem && <div className="alert warn" role="status">{PROBLEM[entry.problem] ?? "Extraction needs attention."}</div>}
    {entry.status === "draft" && !lib.canEdit && <div className="alert" role="status">Your agency is checking these figures. They aren&apos;t final until the report is published.</div>}
    {editable && <Review key={entry.revision} entry={entry} source={source} />}
    {editable && entry.pendingReview > 0 && <p className="small muted">{entry.pendingReview} figure{entry.pendingReview === 1 ? "" : "s"} still need checking before this can be published.</p>}
    {entry.status !== "processing" && entry.status !== "failed" && <Dashboard report={entry.report} source={source} />}
  </div>;
}

function Review({ entry, source }: { entry: Entry; source: string }) {
  const acct = useAccount();
  const qc = useQueryClient();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [period, setPeriod] = useState(entry.period ?? "");
  const [add, setAdd] = useState({ platform: "Instagram", key: "views", value: "", page: "" });
  const [err, setErr] = useState<string | null>(null);
  const rid = useRef(newRequestId());
  const id = (m: { platform: string; key: string }) => `${m.platform}:${m.key}`;
  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api(`/api/portal/clients/${acct.accountId}/social-reports/${entry.id}`, { method: "PATCH", json: { requestId: rid.current, expectedRevision: entry.revision, ...patch } }),
    onSuccess: () => { rid.current = newRequestId(); setEdits({}); setErr(null); qc.invalidateQueries({ queryKey: ["social-reports", acct.accountId] }); },
    onError: e => { setErr(errMsg(e)); if (e instanceof ApiClientError && e.status === 409) qc.invalidateQueries({ queryKey: ["social-reports", acct.accountId] }); },
  });
  const value = (m: MetricRow) => edits[id(m)] ?? (m.value == null ? "" : String(m.value));
  const set = (m: MetricRow) => {
    const raw = value(m).trim();
    const n = raw === "" ? null : Number(raw.replace(/,/g, ""));
    if (n != null && !Number.isFinite(n)) return setErr("Enter numbers only, without units.");
    save.mutate({ set: [{ platform: m.platform, key: m.key, label: m.label, value: n, unit: m.unit, page: m.page }] });
  };
  return <section className="card stack" aria-labelledby="review-h">
    <div className="spread">
      <h2 id="review-h" style={{ margin: 0 }}>Check figures against the source</h2>
      <form className="row" onSubmit={e => { e.preventDefault(); save.mutate({ period }); }}>
        <label className="field"><span className="label">Reporting month</span><input className="input" type="month" required value={period} onChange={e => setPeriod(e.target.value)} /></label>
        <button className="btn sm" disabled={save.isPending || period === entry.period}>Save month</button>
      </form>
    </div>
    {err && <div className="alert error" role="alert">{err} Your typed values are kept.</div>}
    <div className="table-wrap"><table className="table" aria-label="Extracted figures">
      <thead><tr><th>Platform</th><th>Metric</th><th>Value</th><th>Source</th><th>Status</th><th /></tr></thead>
      <tbody>{entry.metrics.map(m => <tr key={id(m)} className={needsReview(m) ? "needs-review" : undefined}>
        <td data-label="Platform">{m.platform}</td>
        <td data-label="Metric">{m.label}{m.unit === "percent" ? " (%)" : ""}</td>
        <td data-label="Value"><input className="input" aria-label={`${m.platform} ${m.label} value`} inputMode="decimal" style={{ maxWidth: 140 }} value={value(m)} onChange={e => setEdits({ ...edits, [id(m)]: e.target.value })} />
          {m.extractedValue != null && m.value !== m.extractedValue && <div className="small muted">Extracted {reportNumber(m.extractedValue, m.unit)}</div>}</td>
        <td data-label="Source"><Source href={source} pages={[m.page]} /><div className="small muted">{m.source === "ai" ? "Read by AI" : m.source === "manual" ? "Entered" : "PDF text"}</div></td>
        <td data-label="Status"><span className={`badge ${needsReview(m) ? "warn" : "green"}`}>{needsReview(m) ? "Check" : m.status === "extracted" ? "Extracted" : m.status}</span></td>
        <td className="row">
          {edits[id(m)] !== undefined ? <button className="btn sm primary" disabled={save.isPending} onClick={() => set(m)}>Save</button>
            : m.value != null && ["extracted", "uncertain"].includes(m.status) && <button className="btn sm" disabled={save.isPending} onClick={() => save.mutate({ confirm: [{ platform: m.platform, key: m.key }] })}>Confirm</button>}
          <button className="btn sm ghost" disabled={save.isPending} onClick={() => save.mutate({ remove: [{ platform: m.platform, key: m.key }] })}>Remove</button>
        </td>
      </tr>)}</tbody>
    </table></div>
    {!entry.metrics.length && <Empty>No figures yet. Add them from the source pages below.</Empty>}
    <form className="row" style={{ alignItems: "end", flexWrap: "wrap" }} onSubmit={e => {
      e.preventDefault();
      const n = Number(add.value.replace(/,/g, ""));
      if (!add.value.trim() || !Number.isFinite(n)) return setErr("Enter the figure as a number.");
      const unit = ["engagementRate", "nonFollowers", "viewsGrowth"].includes(add.key) ? "percent" : "count";
      save.mutate({ set: [{ platform: add.platform, key: add.key, label: METRIC_LABELS[add.key], value: n, unit, page: add.page ? Number(add.page) : null }] }, { onSuccess: () => setAdd({ ...add, value: "", page: "" }) });
    }}>
      <label className="field"><span className="label">Platform</span><select className="input" value={add.platform} onChange={e => setAdd({ ...add, platform: e.target.value })}>{PLATFORMS.map(p => <option key={p}>{p}</option>)}</select></label>
      <label className="field"><span className="label">Metric</span><select className="input" value={add.key} onChange={e => setAdd({ ...add, key: e.target.value })}>{Object.entries(METRIC_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label className="field"><span className="label">Value</span><input className="input" inputMode="decimal" style={{ maxWidth: 140 }} value={add.value} onChange={e => setAdd({ ...add, value: e.target.value })} /></label>
      <label className="field"><span className="label">Source page</span><input className="input" type="number" min={1} max={60} style={{ maxWidth: 90 }} value={add.page} onChange={e => setAdd({ ...add, page: e.target.value })} /></label>
      <button className="btn sm" disabled={save.isPending}><Plus size={14} aria-hidden /> Add figure</button>
    </form>
  </section>;
}

function Dashboard({ report, source }: { report: SocialReport; source: string }) {
  const insights = socialInsights(report);
  if (!report.channels.length && !report.creative.length) return null;
  const blocks = [...new Set([...(insights.length ? ["insights" as const] : []), ...report.layout])];
  return <div className="stack">
    <SocialCharts channels={report.channels} source={source} />
    {blocks.map(block => {
      if (block === "insights") return insights.length > 0 && <section key={block} className="card social-findings" aria-label="Key findings">
        <h2>Key findings</h2>
        <ul>{insights.map(insight => <li key={insight.title}><div><strong>{insight.title}</strong><p>{insight.text}</p></div><Source href={source} pages={insight.pages} /></li>)}</ul>
      </section>;
      if (block === "channels") return <div key={block} className="grid cols-2">{report.channels.map(channel => {
        const metrics = channel.metrics.filter(metric => !metric.key.startsWith("format:"));
        return metrics.length > 0 && <section className="card" key={channel.name} aria-label={channel.name}>
          <h2>{channel.name}</h2>
          <dl className="social-metrics">{metrics.map(metric => <div key={metric.key}>
            <dt>{metric.label}</dt><dd>{reportNumber(metric.value, metric.unit)}</dd><Source href={source} pages={[metric.page]} />
          </div>)}</dl>
        </section>;
      })}</div>;
      if (block === "formats") return <div key={block} className="grid cols-2">{report.channels.map(channel => {
        const metrics = channel.metrics.filter(metric => metric.key.startsWith("format:")).sort((a, b) => b.value - a.value);
        const max = Math.max(1, ...metrics.map(metric => metric.value));
        return metrics.length > 0 && <section key={channel.name} className="card social-formats">
          <div className="spread"><h2>{channel.name} interactions by format</h2><Source href={source} pages={metrics.map(m => m.page)} /></div>
          <ul>{metrics.map(metric => <li key={metric.key}><span>{metric.label}</span><div className="social-bar" aria-hidden><span style={{ width: `${metric.value / max * 100}%` }} /></div><strong>{reportNumber(metric.value)}</strong></li>)}</ul>
        </section>;
      })}</div>;
      return report.creative.length > 0 && <section key={block} className="card social-creative">
        <h2>Featured content</h2>
        {[...new Set(report.creative.map(item => item.channel))].map(channel => <div key={channel}>
          <h3>{channel}</h3>
          <ul className="list">{report.creative.filter(item => item.channel === channel).map(item => <li key={item.page} className="spread">
            <div><strong>{item.title}</strong><p className="small muted">{item.metrics.map(m => `${reportNumber(m.value, m.unit)} ${m.label.toLowerCase()}`).join(" · ")}{item.asOf && ` · As of ${item.asOf}`}</p></div>
            <Source href={source} pages={[item.page]} />
          </li>)}</ul>
        </div>)}
      </section>;
    })}
  </div>;
}
