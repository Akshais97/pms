"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Upload } from "lucide-react";
import { api, errMsg, uploadFile } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { Empty, ErrorState, Loading, PageHead, Success, When } from "@/components/ui";

type F = { id: string; filename: string; mime: string; bytes: number; purpose: string; created_at: string; owner: string };

export default function FilesPage() {
  const acct = useAccount();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["files", acct.accountId], queryFn: () => api<{ items: F[] }>(`/api/portal/clients/${acct.accountId}/files`) });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [purpose, setPurpose] = useState<"reference" | "brand">("reference");
  const [filter, setFilter] = useState("");
  const onFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    setMsg(null);
    try {
      for (const f of Array.from(list)) await uploadFile(acct.accountId, f, purpose);
      setMsg({ ok: true, text: "Uploaded and checked." });
      qc.invalidateQueries({ queryKey: ["files", acct.accountId] });
    } catch (e) {
      setMsg({ ok: false, text: `${errMsg(e)} Nothing was linked.` });
    } finally {
      setBusy(false);
    }
  };
  const rows = (q.data?.items ?? []).filter((f) => !filter || f.purpose === filter);
  return (
    <>
      <PageHead eyebrow="Resources" title="Files & Brand Hub" />
      <div className="card stack" style={{ marginBottom: 16 }}>
        <div className="row" style={{ alignItems: "end" }}>
          <label className="field"><span className="label">Type</span>
            <select className="input" value={purpose} onChange={(e) => setPurpose(e.target.value as "reference" | "brand")}>
              <option value="reference">Reference</option>
              <option value="brand">Brand guideline</option>
            </select>
          </label>
          <label className="btn primary" style={{ cursor: "pointer" }}>
            <Upload size={15} aria-hidden /> {busy ? "Uploading…" : "Upload files"}
            <input type="file" multiple className="sr-only" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" onChange={(e) => onFiles(e.target.files)} disabled={busy} />
          </label>
          <span className="hint">PNG, JPEG, WebP, GIF or PDF. Files are checked before anyone can use them.</span>
        </div>
        {msg && (msg.ok ? <Success>{msg.text}</Success> : <div className="alert error" role="alert">{msg.text}</div>)}
      </div>
      <div className="row" style={{ marginBottom: 12 }}>
        <label className="sr-only" htmlFor="ff">Filter</label>
        <select id="ff" className="input" style={{ width: 200 }} value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All files</option>
          <option value="version">Shared creative</option>
          <option value="brand">Brand guidelines</option>
          <option value="reference">References</option>
          <option value="brief">Brief attachments</option>
        </select>
      </div>
      {q.isLoading && <Loading />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && rows.length === 0 && <Empty>No files yet.</Empty>}
      {rows.length > 0 && (
        <div className="card table-wrap">
          <table className="table">
            <thead><tr><th>File</th><th>Type</th><th>Added</th><th /></tr></thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.id}>
                  <td><strong>{f.filename}</strong><div className="small muted">{f.owner} · {(f.bytes / 1024).toFixed(0)} KB</div></td>
                  <td><span className="badge">{f.purpose}</span></td>
                  <td><When at={f.created_at} tz={acct.timezone} /></td>
                  <td><a className="btn sm" href={`/api/portal/clients/${acct.accountId}/files/${f.id}/download`}><Download size={14} aria-hidden /> Download</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
