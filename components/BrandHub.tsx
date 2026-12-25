"use client";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { api, errMsg, newRequestId, uploadFile } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { Empty, ErrorState, Loading, Success, When } from "@/components/ui";

type Rev = { fileId: string; revision: number; filename: string; mime: string; bytes: number; sha256: string; owner: string; ownerSide: string; uploadedAt: string; visibility: "shared" | "agency_only" | "client_upload"; sharedAt: string | null; sharedBy: string | null; superseded: boolean; download: string };
type Hub = { canShare: boolean; folders: string[]; assets: { assetId: string; folder: string; title: string; current: Rev; revisions: Rev[] }[] };
const VIS = { shared: ["Shared with client", "green"], agency_only: ["Agency only", "warn"], client_upload: ["Client upload", ""] } as const;
const size = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Brand assets by folder with revision history. Agency revisions stay private until shared. */
export function BrandHub() {
  const acct = useAccount();
  const qc = useQueryClient();
  const key = ["brand-hub", acct.accountId];
  const q = useQuery({ queryKey: key, queryFn: () => api<Hub>(`/api/portal/clients/${acct.accountId}/brand-hub`) });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [form, setForm] = useState({ folder: "", title: "" });
  const [file, setFile] = useState<File | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  // An upload attempt keeps its file id and request id, so a retry doesn't add the asset twice.
  const attempt = useRef<{ file: File; fileId?: string; requestId: string; assetId?: string } | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ["files", acct.accountId] }); };
  const add = useMutation({
    mutationFn: async (v: { file: File; assetId?: string }) => {
      const a = attempt.current?.file === v.file && attempt.current.assetId === v.assetId ? attempt.current : { file: v.file, requestId: newRequestId(), assetId: v.assetId };
      attempt.current = a;
      a.fileId ??= await uploadFile(acct.accountId, v.file, "brand");
      return api(`/api/portal/clients/${acct.accountId}/brand-hub`, { method: "POST", json: { requestId: a.requestId, fileId: a.fileId, ...(v.assetId ? { assetId: v.assetId } : { folder: form.folder, title: form.title || undefined }) } });
    },
    onSuccess: (_r, v) => { attempt.current = null; setFile(null); if (picker.current) picker.current.value = ""; setMsg({ ok: true, text: v.assetId ? "New revision added." : "Added to the Brand Hub." }); refresh(); },
    onError: (e) => setMsg({ ok: false, text: `${errMsg(e)} Your selection is kept; try again.` }),
  });
  const share = useMutation({
    mutationFn: (v: { fileId: string; shared: boolean }) => api(`/api/portal/clients/${acct.accountId}/brand-hub/${v.fileId}/sharing`, { method: "POST", json: { requestId: newRequestId(), shared: v.shared } }),
    onSuccess: (_r, v) => { setMsg({ ok: true, text: v.shared ? "Shared with the client." : "No longer shared." }); refresh(); },
    onError: (e) => setMsg({ ok: false, text: errMsg(e) }),
  });
  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { assets, folders } = q.data;
  return (
    <section className="card stack" aria-labelledby="bh">
      <h2 id="bh" style={{ margin: 0 }}>Brand Hub</h2>
      <p className="small muted" style={{ margin: 0 }}>{acct.isAgency ? "Agency files stay private until you share a revision. PDFs with scripts, embedded files or forms are refused at upload." : "Brand files your agency shared, and the ones your team added."}</p>
      {msg && (msg.ok ? <Success>{msg.text}</Success> : <div className="alert error" role="alert">{msg.text}</div>)}
      <form className="row" style={{ alignItems: "end", flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); setMsg(null); if (file) add.mutate({ file }); }}>
        <label className="field"><span className="label">Folder</span><input className="input" list="bh-folders" required maxLength={60} value={form.folder} onChange={(e) => setForm({ ...form, folder: e.target.value })} /><datalist id="bh-folders">{folders.map((f) => <option key={f} value={f} />)}</datalist></label>
        <label className="field"><span className="label">Title (optional)</span><input className="input" maxLength={160} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
        <label className="field"><span className="label">File</span><input ref={picker} type="file" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <button className="btn primary" disabled={!file || add.isPending}>{add.isPending ? "Uploading…" : "Add asset"}</button>
      </form>
      {assets.length === 0 && <Empty>{acct.isAgency ? "No brand assets yet." : "Nothing has been shared in the Brand Hub yet."}</Empty>}
      {folders.map((folder) => (
        <div key={folder} className="stack" style={{ gap: 8 }}>
          <h3 style={{ margin: 0 }}>{folder}</h3>
          <ul className="list">{assets.filter((a) => a.folder === folder).map((a) => {
            const c = a.current;
            return (
              <li key={a.assetId} className="stack" style={{ gap: 6 }}>
                <div className="spread">
                  <div><strong>{a.title}</strong> <span className={`badge ${VIS[c.visibility][1]}`}>{VIS[c.visibility][0]}</span>
                    <div className="small muted">Revision {c.revision} · {c.mime} · {size(c.bytes)} · {c.owner} · <When at={c.uploadedAt} tz={acct.timezone} /> · SHA-256 {c.sha256.slice(0, 12)}…</div></div>
                  <div className="row">
                    <a className="btn sm" href={c.download}><Download size={14} aria-hidden /> Download</a>
                    {q.data.canShare && c.visibility !== "client_upload" && <button className="btn sm" disabled={share.isPending} onClick={() => share.mutate({ fileId: c.fileId, shared: c.visibility !== "shared" })}>{c.visibility === "shared" ? "Stop sharing" : "Share with client"}</button>}
                    {(acct.isAgency || c.ownerSide === "client") && <label className="btn sm ghost" style={{ cursor: "pointer" }}>New revision<input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" onChange={(e) => { const f = e.target.files?.[0]; if (f) add.mutate({ file: f, assetId: a.assetId }); e.target.value = ""; }} /></label>}
                  </div>
                </div>
                {a.revisions.length > 1 && <details><summary className="small">Revision history ({a.revisions.length})</summary>
                  <ol className="small" style={{ margin: "6px 0 0" }}>{a.revisions.map((r) => <li key={r.fileId}>Revision {r.revision} · {r.filename} · {size(r.bytes)} · {r.owner} · <When at={r.uploadedAt} tz={acct.timezone} /> · {VIS[r.visibility][0]} · <a href={r.download}>Download</a></li>)}</ol>
                </details>}
              </li>
            );
          })}</ul>
        </div>
      ))}
    </section>
  );
}
