"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileUp } from "lucide-react";
import { api, ApiClientError, errMsg, newRequestId, uploadFile } from "@/lib/client/api";
import { reportNumber, socialInsights, type SocialEntry } from "@/lib/shared/social-report";
import { useAccount } from "@/components/Shell";
import { Empty, ErrorState, Loading, PageHead } from "@/components/ui";
import { SocialCharts } from "./SocialCharts";
import "./social-report.css";

type Entry = Omit<SocialEntry, "createdAt">;
type Library = { items: SocialEntry[]; demo: Entry | null; canUpload: boolean };

export default function SocialReportPage() {
  const { accountId } = useAccount();
  const router = useRouter();
  const sp = useSearchParams();
  const qc = useQueryClient();
  const base = `/api/portal/clients/${accountId}/social-reports`;
  const page = `/w/${accountId}/social-report`;
  const key = ["social-reports", accountId];
  const query = useQuery({ queryKey: key, queryFn: () => api<Library>(base) });
  const [file, setFile] = useState<File | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const attempt = useRef<{ file: File; fileId?: string; requestId: string } | null>(null);
  const upload = useMutation({
    mutationFn: async (selected: File) => {
      if (!/\.pdf$/i.test(selected.name) || selected.size > 20 * 1024 * 1024) {
        throw new ApiClientError(400, "bad_report", "Choose a PDF under 20 MB.");
      }
      const intent = attempt.current?.file === selected ? attempt.current : { file: selected, requestId: newRequestId() };
      attempt.current = intent;
      const pdf = selected.type ? selected : new File([selected], selected.name, { type: "application/pdf" });
      intent.fileId ??= await uploadFile(accountId, pdf, "reference");
      return api<{ id: string }>(base, { method: "POST", json: { fileId: intent.fileId, requestId: intent.requestId } });
    },
    onSuccess: async ({ id }) => {
      setFile(null);
      attempt.current = null;
      if (picker.current) picker.current.value = "";
      await qc.invalidateQueries({ queryKey: key });
      router.replace(`${page}?report=${id}`, { scroll: false });
    },
  });
  const entries = [...(query.data?.items ?? []), ...(query.data?.demo ? [query.data.demo] : [])];
  const selected = entries.find(entry => entry.id === sp.get("report")) ?? (sp.has("report") ? undefined : entries[0]);
  return <>
    <PageHead eyebrow="Insights" title="Social Media Report" />
    {query.data?.canUpload && <form className="card social-upload" onSubmit={e => { e.preventDefault(); if (file && !upload.isPending) upload.mutate(file); }}>
      <label className="field"><span className="label">Upload a social media report</span><input ref={picker} type="file" accept="application/pdf,.pdf" disabled={upload.isPending}
        onChange={e => { setFile(e.target.files?.[0] ?? null); upload.reset(); }} /></label>
      <button className="btn primary" disabled={!file || upload.isPending}><FileUp size={17} aria-hidden /> {upload.isPending ? "Analysing PDF…" : "Analyse and share"}</button>
      {upload.isError && <p className="alert error" role="alert">{errMsg(upload.error)}</p>}
    </form>}
    {query.isLoading && <Loading />}
    {query.isError && <ErrorState error={query.error} onRetry={() => query.refetch()} />}
    {query.data && !entries.length && <Empty>{query.data.canUpload ? "Upload a PDF to see its social media insights here." : "No reports have been shared with this workspace yet."}</Empty>}
    {entries.length > 0 && <div className="stack social-library">
      <div className="spread">
        <label className="field"><span className="label">Report</span>
          <select className="input" value={selected?.id ?? ""} onChange={e => router.push(`${page}?report=${e.target.value}`, { scroll: false })}>
            {!selected && <option value="" disabled>Choose a report</option>}
            {entries.map(item => <option key={item.id} value={item.id}>{item.id === "sample" ? "September 2026 · Sample report" : item.filename}</option>)}
          </select>
        </label>
        {selected && <Source href={`${base}/${selected.id}/source`} />}
      </div>
      {selected ? <Dashboard key={selected.id} entry={selected} source={`${base}/${selected.id}/source`} /> : <Empty>Choose a report from this workspace.</Empty>}
    </div>}
  </>;
}

function Source({ href, pages }: { href: string; pages?: number[] }) {
  const unique = [...new Set(pages)].sort((a, b) => a - b);
  if (!unique.length) return <Link className="btn sm" href={href} target="_blank" rel="noreferrer">Source PDF <ExternalLink size={14} aria-hidden /></Link>;
  return <span className="social-sources">{unique.map(page => <a key={page} href={`${href}#page=${page}`} target="_blank" rel="noreferrer" aria-label={`Source PDF page ${page}`}>p. {page}</a>)}</span>;
}
function Dashboard({ entry, source }: { entry: Entry; source: string }) {
  const report = entry.report;
  const insights = socialInsights(report);
  return <div className="stack social-dashboard">
    {report.period && <h2 className="social-period">{report.period}</h2>}
    <SocialCharts channels={report.channels} source={source} />
    {report.layout.map(block => {
      if (block === "insights") return <section key={block} className="card social-findings" aria-label="Key findings">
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
      return <section key={block} className="card social-creative">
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
