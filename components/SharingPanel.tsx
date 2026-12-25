"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errMsg, newRequestId } from "@/lib/client/api";
import { useAccount } from "./Shell";
import { ErrorState, Loading } from "./ui";

type S = { projects: { id: string; name: string; published: boolean; period: string | null }[]; tasks: { id: string; project_id: string; title: string; shared: boolean; side: string }[]; canManage: boolean };

/** What the client can see. Projects must be shared before any of their tasks, versions or chats are visible. */
export function SharingPanel() {
  const acct = useAccount();
  const qc = useQueryClient();
  const key = ["sharing", acct.accountId];
  const q = useQuery({ queryKey: key, queryFn: () => api<S>(`/api/portal/clients/${acct.accountId}/sharing`) });
  const [openProject, setOpenProject] = useState<string | null>(null);
  const flip = useMutation({
    mutationFn: (v: { kind: "projects" | "tasks"; id: string; on: boolean }) =>
      api(`/api/portal/clients/${acct.accountId}/${v.kind}/${v.id}/sharing`, { method: "POST", json: { requestId: newRequestId(), ...(v.kind === "projects" ? { published: v.on } : { shared: v.on }) } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ["projects", acct.accountId] }); qc.invalidateQueries({ queryKey: ["agency"] }); },
  });
  return (
    <section className="card stack" aria-labelledby="sh">
      <h2 id="sh" style={{ margin: 0 }}>Sharing with {acct.accountName}</h2>
      <p className="small muted" style={{ margin: 0 }}>Clients only see shared projects, and only the shared tasks inside them. Private history stays private when you share a task.</p>
      {q.isLoading && <Loading />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (
        <ul className="list">
          {q.data.projects.map((p) => {
            const tasks = q.data.tasks.filter((t) => t.project_id === p.id);
            return (
              <li key={p.id} className="stack" style={{ gap: 8 }}>
                <div className="spread">
                  <button className="btn ghost sm" aria-expanded={openProject === p.id} onClick={() => setOpenProject(openProject === p.id ? null : p.id)}><strong>{p.name}</strong> <span className="small muted">· {tasks.filter((t) => t.shared).length}/{tasks.length} tasks shared</span></button>
                  <label className="row small"><input type="checkbox" disabled={!q.data.canManage || flip.isPending} checked={p.published} onChange={(e) => flip.mutate({ kind: "projects", id: p.id, on: e.target.checked })} /> Shared with client</label>
                </div>
                {openProject === p.id && (
                  <ul className="list" style={{ marginLeft: 16 }}>
                    {tasks.map((t) => (
                      <li key={t.id} className="spread small">
                        <span>{t.title} <span className="muted">· {t.side}</span></span>
                        <label className="row"><input type="checkbox" disabled={!q.data.canManage || flip.isPending} checked={t.shared} onChange={(e) => flip.mutate({ kind: "tasks", id: t.id, on: e.target.checked })} /> Visible to client</label>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {flip.isError && <div className="err" role="alert">{errMsg(flip.error)}</div>}
    </section>
  );
}
