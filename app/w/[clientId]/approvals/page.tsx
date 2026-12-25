"use client";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { inPage } from "@/lib/client/in-page";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { Empty, ErrorState, Loading, PageHead, VERSION_LABEL, When } from "@/components/ui";

type Row = { id: string; title: string; category: string; project_name: string; version_id: string; seq: number; status: string; published_at: string | null; review_due_at: string | null; reviewer_name: string | null; rounds: number; cover_file_id: string | null };

export default function ApprovalsPage() {
  const acct = useAccount();
  const sp = useSearchParams();
  const tab = sp.get("tab") === "history" ? "history" : "pending";
  const q = useQuery({ queryKey: ["reviews", acct.accountId], queryFn: () => api<{ pending: Row[]; history: Row[] }>(`/api/portal/clients/${acct.accountId}/reviews`), refetchInterval: 30_000 });
  const rows = q.data ? q.data[tab] : [];
  const base = `/w/${acct.accountId}`;
  return (
    <>
      <PageHead eyebrow="Approvals" title="Approval Studio" />
      <div className="tabs" role="tablist" aria-label="Reviews">
        <button role="tab" className="tab" aria-selected={tab === "pending"} onClick={() => inPage.replace(`${base}/approvals`)}>Pending review{q.data?.pending.length ? <span className="count">{q.data.pending.length}</span> : null}</button>
        <button role="tab" className="tab" aria-selected={tab === "history"} onClick={() => inPage.replace(`${base}/approvals?tab=history`)}>Approved & history</button>
      </div>
      <div style={{ marginTop: 16 }}>
        {q.isLoading && <Loading />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data && rows.length === 0 && <Empty>{tab === "pending" ? "No versions are waiting for review." : "No decided versions yet."}</Empty>}
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 280px), 1fr))" }}>
          {rows.map((r) => (
            <Link key={r.version_id} href={`${base}/approvals/${r.id}?version=${r.version_id}`} className="card" style={{ textDecoration: "none", display: "flex", flexDirection: "column", gap: 10, overflowWrap: "anywhere" }}>
              <div className="creative" style={{ height: "clamp(140px, 21svh, 184px)", borderRadius: 8, overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", border: "1px solid var(--line)" }}>
                {r.cover_file_id ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/api/portal/clients/${acct.accountId}/files/${r.cover_file_id}/download?inline=1`} alt="" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
                ) : <span className="muted small">No preview</span>}
              </div>
              <div className="spread"><strong>{r.title}</strong><span className="badge">V{r.seq}</span></div>
              <div className="small muted">{r.project_name} · {r.category}</div>
              <div className="row small">
                <span className={`badge ${r.status === "approved" ? "green" : r.status === "changes_requested" ? "warn" : r.status === "in_review" ? "pink" : ""}`}>{VERSION_LABEL[r.status] ?? r.status}</span>
                {r.review_due_at && r.status === "in_review" && <span className="muted">Due <When at={r.review_due_at} tz={acct.timezone} /></span>}
                <span className="muted">{r.rounds} revision round{r.rounds === 1 ? "" : "s"}</span>
              </div>
              <span className="spread small" style={{ marginTop: "auto", paddingTop: 10, borderTop: "1px solid var(--line)", color: "var(--action)" }}>
                Open Version Viewer <ArrowUpRight size={16} aria-hidden />
              </span>
            </Link>
          ))}
        </div>
      </div>
    </>
  );
}
