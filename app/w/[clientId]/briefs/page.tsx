"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, errMsg, newRequestId } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { Empty, ErrorState, Loading, PageHead, When } from "@/components/ui";
import { BRIEF_STATUS_LABEL } from "@/lib/shared/brief";

type Brief = { id: string; title: string; kind: string; status: string; project_name: string; due_at: string | null; first_receipt_at: string | null; accepted_at: string | null };

export default function BriefsPage() {
  const acct = useAccount();
  const router = useRouter();
  const q = useQuery({
    queryKey: ["briefs", acct.accountId],
    queryFn: async () => {
      const data = await api<{ items: Brief[] }>(`/api/portal/clients/${acct.accountId}/briefs`);
      if (!Array.isArray(data?.items)) throw new Error("Could not read the brief list.");
      return data;
    },
  });
  const projects = useQuery({ queryKey: ["projects", acct.accountId], queryFn: () => api<{ items: { id: string; name: string }[] }>(`/api/portal/clients/${acct.accountId}/projects`) });
  const [showNew, setShowNew] = useState(false);
  const [title, setTitle] = useState("");
  const [projectId, setProjectId] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [requestId] = useState(newRequestId);
  const create = useMutation({
    mutationFn: () => api<{ id: string }>(`/api/portal/clients/${acct.accountId}/briefs`, { method: "POST", json: { requestId, projectId: projectId || undefined, kind: "one_off", title } }),
    onSuccess: (r) => router.push(`/w/${acct.accountId}/briefs/${r.id}`),
    onError: (e) => setErr(errMsg(e)),
  });
  return (
    <>
      <PageHead eyebrow="Approvals" title="Briefs & Requests">
        <Link className="btn" href={`/w/${acct.accountId}/inbox?tab=actions`}>View pending actions</Link>
        {!acct.isAgency && <button className="btn primary" onClick={() => setShowNew((s) => !s)} aria-expanded={showNew}>New one-off request</button>}
      </PageHead>
      {showNew && (
        <form className="card stack" style={{ marginBottom: 16 }} onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <div className="grid cols-2">
            <label className="field"><span className="label">Project</span>
              <select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">New work (the agency sets up the project)</option>
                {projects.data?.items.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="field"><span className="label">Title</span><input className="input" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          </div>
          {projects.isError && <ErrorState error={projects.error} onRetry={() => projects.refetch()} />}
          {err && <div className="err" role="alert">{err}</div>}
          <div><button className="btn primary" disabled={create.isPending}>Start request</button></div>
        </form>
      )}
      {q.isLoading && <Loading />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && q.data.items.length === 0 && <Empty>No briefs or requests yet.</Empty>}
      {q.data && q.data.items.length > 0 && (
        <div className="card table-wrap">
          <table className="table">
            <thead><tr><th>Brief</th><th>Project</th><th>Status</th><th>Due</th><th>First received</th><th>Accepted</th></tr></thead>
            <tbody>
              {q.data.items.map((b) => (
                <tr key={b.id}>
                  <td><Link href={`/w/${acct.accountId}/briefs/${b.id}`}><strong>{b.title}</strong></Link><div className="small muted">{b.kind === "monthly" ? "Monthly campaign" : "One-off request"}</div></td>
                  <td>{b.project_name ?? <span className="muted">Not yet assigned</span>}</td>
                  <td><span className={`badge ${b.status === "accepted" ? "green" : b.status === "clarification_requested" ? "warn" : ""}`}>{BRIEF_STATUS_LABEL[b.status]}</span></td>
                  <td><When at={b.due_at} tz={acct.timezone} /></td>
                  <td><When at={b.first_receipt_at} tz={acct.timezone} /></td>
                  <td><When at={b.accepted_at} tz={acct.timezone} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
