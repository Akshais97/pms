"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Download, Printer } from "lucide-react";
import { api } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { PublishedReports } from "@/components/PublishedReports";
import { ErrorState, Loading, PageHead, Ratio, When } from "@/components/ui";

import type { CollaborationReport } from "@/lib/server/services/collaboration";
import { delay, deliverySummary, percent, scorecard } from "@/lib/shared/scorecard";
import styles from "./reports.module.css";

function ReportSummary({ data, download, monthly, agency }: {
  data: CollaborationReport; download: string; monthly: boolean; agency: boolean;
}) {
  const rates = scorecard(data);
  const summary = deliverySummary(data);
  const available = rates.filter(({ rate }) => rate !== null).length;
  const mean = data.meanApprovalHours;
  return (
    <div className={styles.summary}>
      <div className={styles.stats}>
        <div className="card stat">
          <span>On-time milestones</span>
          <strong>{percent(data.onTimeMilestones)}</strong>
          <small>Original dates · {percent(data.originalAdherence)}</small>
        </div>
        <div className="card stat">
          <span>Average approval time</span>
          <strong>{mean ? mean.value.toFixed(1) + " h" : "No eligible items"}</strong>
          <small>{mean ? `${mean.sample} decided review${mean.sample === 1 ? "" : "s"}` : "No reviews decided"}</small>
        </div>
        {["client", "agency"].map(side => (
          <div className="card stat" key={side}>
            <span>{side === "client" ? "Client" : "Agency"}-side delay</span>
            <strong>{delay(data, side)}</strong>
            <small>Working hours in this period</small>
          </div>
        ))}
      </div>
      <div className={styles.columns}>
        <section className="card" aria-labelledby="scorecard">
          <div className="spread">
            <h2 id="scorecard">{agency ? "Delivery & collaboration scorecard" : "Collaboration scorecard"}</h2>
            <span className="small muted">{monthly ? "Monthly" : "Selected period"}</span>
          </div>
          <div className={styles.index}>
            <div className={styles.ring} style={{ backgroundImage: `conic-gradient(var(--action) ${available * 25}%, var(--line) 0)` }}>
              <span>{available}/4</span>
            </div>
            <div>
              <strong>Collaboration index</strong>
              <div className="small muted">{available} of 4 rates available. A combined score needs approved weights.</div>
            </div>
          </div>
          {rates.map(({ label, rate }) => (
            <div className={styles.rate} key={label}>
              <div className="spread">
                <span>{label}</span>
                <span>{rate && <small>{rate.numerator}/{rate.denominator} · </small>}{percent(rate)}</span>
              </div>
              <div className="pbar" aria-hidden><span style={{ width: rate ? percent(rate) : 0 }} /></div>
            </div>
          ))}
        </section>
        <section className={`card ${styles.delivery}`} aria-labelledby="delivery">
          <h2 id="delivery">Delivery summary</h2>
          <ul className="list">
            {summary.map(({ label, value, detail }) => (
              <li className="spread" key={label}>
                <div>{label}<div className="small muted">{detail}</div></div>
                <strong>{value}</strong>
              </li>
            ))}
          </ul>
          <a className="btn primary no-print" href={download} download>
            <Download size={17} aria-hidden />{monthly ? "Download monthly report" : "Download report"} (PDF)
          </a>
        </section>
      </div>
      <details className={styles.notes}>
        <summary>How the figures are calculated</summary>
        <p>Milestones are required tasks with a deadline in this period. An agreed date takes precedence over the original date. Forecasts do not change commitments. The overdue counts show tasks still outstanding at the end of the period or today, whichever is earlier.</p>
        <p>Inputs use the complete brief receipt. Approval turnaround uses the review decision. Feedback uses the first client comment or decision by the review deadline. Agency delivery uses recorded task completion. Missed deadlines count, future deadlines do not.</p>
        <p>Average approval time runs from publication to decision. Delays count working time on recorded blockers. Client reports include only shared work.</p>
      </details>
    </div>
  );
}

export default function ReportsPage() {
  const acct = useAccount();
  const sp = useSearchParams();
  const router = useRouter();
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: acct.timezone }).format(new Date());
  const start = today.slice(0, 7) + "-01";
  const from = sp.get("from") || start;
  const to = sp.get("to") || today;
  const project = sp.get("project") ?? "";
  const monthly = from === start && to === today;
  const valid = from <= to && from <= today;
  const qs = new URLSearchParams({ from, to, ...(project ? { project } : {}) }).toString();
  const url = `/api/portal/clients/${acct.accountId}/reports`;
  const projects = useQuery({ queryKey: ["projects", acct.accountId], queryFn: () => api<{ items: { id: string; name: string }[] }>(`/api/portal/clients/${acct.accountId}/projects`) });
  const q = useQuery({ queryKey: ["reports", acct.accountId, qs], queryFn: () => api<CollaborationReport>(`${url}?${qs}`), enabled: valid });
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(sp.toString());
    if (v) p.set(k, v);
    else p.delete(k);
    router.replace(`?${p.toString()}`, { scroll: false });
  };
  return (
    <>
      <PageHead eyebrow={acct.isAgency ? "Chlear internal workspace" : "Client workspace"} title="Reports & collaboration">
        <Link className="btn sm" href={`/w/${acct.accountId}/social-report`}>Social Media Report</Link>
        {valid && q.data && <>
          <a className="btn no-print" href={`${url}/export?${qs}`}><Download size={16} aria-hidden />Export CSV</a>
          <button className="btn no-print" onClick={() => window.print()}><Printer size={16} aria-hidden />Print / PDF</button>
        </>}
      </PageHead>
      <p className={styles.intro}>Track activity, ownership, decisions and delivery in one place.</p>
      <div className={`${styles.filters} report-filters no-print`}>
        <label className="field"><span className="label">From</span><input type="date" className="input" value={from} onChange={(e) => set("from", e.target.value)} /></label>
        <label className="field"><span className="label">To</span><input type="date" className="input" value={to} onChange={(e) => set("to", e.target.value)} /></label>
        <label className="field"><span className="label">Project</span>
          <select className="input" value={project} onChange={(e) => set("project", e.target.value)}>
            <option value="">All projects</option>
            {projects.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
      {!valid && <p className="alert warn" role="alert">Choose a start date on or before today and an end date on or after the start.</p>}
      {valid && q.isLoading && <Loading lines={5} />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {valid && q.data && (
        <>
          <ReportSummary data={q.data} download={`${url}/pdf?${qs}`} monthly={monthly} agency={acct.isAgency} />
          <h2 style={{ marginTop: 28 }}>Live delivery metrics</h2>
          <p className="small muted">Source · Portal records as of <When at={q.data.asOf} tz={acct.timezone} /> · {acct.timezone}</p>
          <div className="grid cols-4">
            <div className="card stat"><span className="eyebrow">Progress (required shared tasks)</span><Ratio r={q.data.progress} /></div>
            <div className="card stat"><span className="eyebrow">First-pass approval</span><Ratio r={q.data.firstPassApproval} /></div>
            <div className="card stat"><span className="eyebrow">Revision rounds</span><span className="value">{q.data.revisionRounds}</span></div>
            <div className="card stat"><span className="eyebrow">Pending reviews</span><span className="value">{q.data.pendingReviews}</span></div>
          </div>
          <div className="grid cols-2" style={{ marginTop: 16 }}>
            <section className="card">
              <h2>Delay by responsible side (working hours)</h2>
              {q.data.delayWorkingHoursBySide ? (
                <ul className="list">
                  {Object.entries(q.data.delayWorkingHoursBySide).map(([k, v]) => (
                    <li key={k} className="spread"><span style={{ textTransform: "capitalize" }}>{k}</span><strong>{v == null ? <span className="muted">None recorded</span> : `${v} h`}</strong></li>
                  ))}
                </ul>
              ) : <p className="muted">Working calendar not configured.</p>}
            </section>
            <section className="card">
              <h2>Channel performance</h2>
              <p className="muted">Not connected. Performance data appears here once your agency connects a reporting source.</p>
            </section>
          </div>
        </>
      )}
      <div style={{ marginTop: 16 }}><PublishedReports /></div>
    </>
  );
}
