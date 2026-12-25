"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { ErrorState, Loading } from "@/components/ui";
import { reportNumber } from "@/lib/shared/social-report";
import type { Comparison, PublishedMetric } from "@/lib/shared/report-metrics";

type Perf = { from: string; to: string; months: { period: string; reportId: string | null; metrics: PublishedMetric[] }[]; missing: string[]; latest: string | null; comparedWith: string | null; comparison: Comparison[] };
const monthName = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

/** Published report figures only. Missing months are named, never filled with zero; reach is never summed across platforms. */
export function ChannelPerformance({ from, to }: { from: string; to: string }) {
  const acct = useAccount();
  const q = useQuery({ queryKey: ["performance", acct.accountId, from, to], queryFn: () => api<Perf>(`/api/portal/clients/${acct.accountId}/performance?from=${from}&to=${to}`) });
  const report = (id: string | null) => `/w/${acct.accountId}/social-report${id ? `?report=${id}` : ""}`;
  return (
    <section className="card stack" aria-labelledby="perf-h">
      <div className="spread"><h2 id="perf-h" style={{ margin: 0 }}>Channel performance</h2><Link className="btn sm" href={report(null)}>Social Media Report</Link></div>
      {q.isLoading && <Loading />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && !q.data.latest && <p className="muted" style={{ margin: 0 }}>No published performance report covers {from === to ? monthName(from) : `${monthName(from)} to ${monthName(to)}`}. Figures appear here once your agency publishes a reviewed report.</p>}
      {q.data?.latest && <>
        <p className="small muted" style={{ margin: 0 }}>
          From the published {monthName(q.data.latest)} report{q.data.comparedWith ? `, compared with ${monthName(q.data.comparedWith)}` : ". No earlier published month to compare with"}.
          {q.data.missing.length > 0 && ` No published report for ${q.data.missing.map(monthName).join(", ")}.`} The project filter doesn&apos;t apply to channel figures.
        </p>
        <div className="table-wrap"><table className="table" aria-label="Channel performance">
          <thead><tr><th>Platform</th><th>Metric</th><th>{monthName(q.data.latest)}</th><th>{q.data.comparedWith ? monthName(q.data.comparedWith) : "Previous"}</th><th>Change</th><th>Source</th></tr></thead>
          <tbody>{q.data.comparison.filter(m => !m.key.startsWith("format:")).map(m => <tr key={`${m.platform}:${m.key}`}>
            <td data-label="Platform">{m.platform}</td><td data-label="Metric">{m.label}</td>
            <td data-label="Value"><strong>{reportNumber(m.value, m.unit)}</strong></td>
            <td data-label="Previous">{m.previous == null ? <span className="muted">Not reported</span> : reportNumber(m.previous, m.unit)}</td>
            <td data-label="Change">{m.change == null ? <span className="muted">—</span> : m.unit === "percent" ? `${m.change > 0 ? "+" : ""}${reportNumber(Math.round(m.change * 10) / 10)} pts` : `${m.change > 0 ? "+" : ""}${reportNumber(Math.round(m.change * 1000) / 10, "percent")}`}</td>
            <td data-label="Source"><Link href={report(m.reportId)}>{m.page ? `p. ${m.page}` : "Report"}</Link></td>
          </tr>)}</tbody>
        </table></div>
      </>}
    </section>
  );
}
