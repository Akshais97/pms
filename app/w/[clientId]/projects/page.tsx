"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { Empty, ErrorState, Loading, PageHead } from "@/components/ui";
import { NewProject } from "@/components/planning/NewProject";

export default function ProjectsPage() {
  const acct = useAccount();
  const q = useQuery({ queryKey: ["projects", acct.accountId], queryFn: () => api<{ items: { id: string; name: string; description: string; period: string | null; published: boolean; task_total: number; task_done: number; pending_reviews: number; open_blockers: number }[] }>(`/api/portal/clients/${acct.accountId}/projects`) });
  return (
    <>
      <PageHead eyebrow="Projects" title="My Projects & Tasks" />
      {acct.isPM && <div style={{ marginBottom: 16 }}><NewProject /></div>}
      {q.isLoading && <Loading />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data?.items.length === 0 && <Empty>No shared projects yet.</Empty>}
      <div className="grid cols-3">
        {q.data?.items.map((p) => (
          <Link key={p.id} href={`/w/${acct.accountId}/projects/${p.id}`} className="card" style={{ textDecoration: "none" }}>
            <div className="spread"><strong>{p.name}</strong>{acct.isAgency && !p.published && <span className="badge warn">Not shared</span>}</div>
            <p className="small muted">{p.description || (p.period ? `Period ${p.period}` : "")}</p>
            <div className="small muted" style={{ marginBottom: 8 }}>{p.task_done}/{p.task_total} tasks · {p.pending_reviews} in review · {p.open_blockers} blockers</div>
            <div className="pbar"><span style={{ width: `${p.task_total ? (p.task_done / p.task_total) * 100 : 0}%` }} /></div>
          </Link>
        ))}
      </div>
    </>
  );
}
