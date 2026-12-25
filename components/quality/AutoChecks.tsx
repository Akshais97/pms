"use client";
import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, errMsg, newRequestId } from "@/lib/client/api";
import { useAccount } from "@/components/Shell";
import { When } from "@/components/ui";

type Req = { sizes: { width: number; height: number }[]; offerText: string[]; mandatoryText: string[]; source: { briefId: string | null; brandFile: string | null } };
type Finding = { check: string; result: "pass" | "fail" | "review_required"; detail: string; slide?: number };
type Run = { id: string; findings: Finding[]; extractor: string; created_at?: string; at?: string; run_by?: string; current?: boolean };
const BADGE = { pass: ["Pass", "green"], fail: ["Fail", "red"], review_required: ["Needs review", "warn"] } as const;
const LABEL: Record<string, string> = { dimensions: "Dimensions", aspect: "Aspect ratio", size: "File size", type: "File type", offer: "Offer text", mandatory_text: "Mandatory text" };

/** Deterministic checks from the linked brief. Results inform the PM's sign-off; they never approve anything. */
export function AutoChecks({ versionId }: { versionId: string }) {
  const acct = useAccount();
  const base = `/api/portal/clients/${acct.accountId}/versions/${versionId}/qa`;
  const req = useQuery({ queryKey: ["qa-req", acct.accountId, versionId], queryFn: () => api<Req>(`${base}/requirements`) });
  const hist = useQuery({ queryKey: ["qa-runs", acct.accountId, versionId], queryFn: () => api<{ runs: Run[] }>(`${base}/run`) });
  const [form, setForm] = useState({ sizes: "", mandatory: "", copy: "" });
  const rid = useRef(newRequestId());
  const run = useMutation({
    mutationFn: () => api<Run>(`${base}/run`, { method: "POST", json: { requestId: rid.current, artworkText: form.copy || undefined, add: {
      sizes: [...form.sizes.matchAll(/(\d{2,5})\s*[x×]\s*(\d{2,5})/gi)].map((m) => ({ width: Number(m[1]), height: Number(m[2]) })),
      mandatoryText: form.mandatory.split(/[\n;]/).map((s) => s.trim()).filter(Boolean),
    } } }),
    onSuccess: () => { rid.current = newRequestId(); hist.refetch(); },
  });
  const latest = run.data ?? hist.data?.runs[0];
  return (
    <details className="card flat" open>
      <summary>Automatic checks from the brief</summary>
      <div className="stack" style={{ marginTop: 10 }}>
        {req.data && <p className="small muted" style={{ margin: 0 }}>
          {req.data.source.briefId ? "Loaded from the project's brief" : "No brief is linked to this project"}{req.data.source.brandFile ? ` · brand file: ${req.data.source.brandFile}` : ""}.
          {" "}Sizes: {req.data.sizes.length ? req.data.sizes.map((s) => `${s.width} × ${s.height}`).join(", ") : "none stated"}. Offer text: {req.data.offerText.length ? req.data.offerText.join(", ") : "none stated"}.
        </p>}
        {req.isError && <p className="small" role="alert">{errMsg(req.error)}</p>}
        <div className="grid cols-3">
          <label className="field"><span className="label">Extra sizes</span><input className="input" placeholder="1080 × 1080" value={form.sizes} onChange={(e) => setForm({ ...form, sizes: e.target.value })} /></label>
          <label className="field"><span className="label">Mandatory text</span><input className="input" placeholder="T&C apply; Shop now" value={form.mandatory} onChange={(e) => setForm({ ...form, mandatory: e.target.value })} /></label>
          <label className="field"><span className="label">Artwork copy (for text checks)</span><textarea className="input" value={form.copy} onChange={(e) => setForm({ ...form, copy: e.target.value })} /></label>
        </div>
        <div><button className="btn sm" disabled={run.isPending} onClick={() => run.mutate()}>{run.isPending ? "Checking…" : "Run checks"}</button></div>
        {run.isError && <div className="alert error" role="alert">{errMsg(run.error)} Your entries are kept.</div>}
        {latest && <div className="stack" style={{ gap: 6 }}>
          <div className="small muted">{latest.extractor} · {latest.run_by ?? acct.user.displayName} · <When at={latest.at ?? latest.created_at} tz={acct.timezone} />{latest.current === false && " · for an earlier file set"}</div>
          <ul className="list small">{latest.findings.map((f, i) => <li key={i} className="spread"><span>{LABEL[f.check] ?? f.check}{f.slide ? ` · slide ${f.slide}` : ""}: {f.detail}</span><span className={`badge ${BADGE[f.result][1]}`}>{BADGE[f.result][0]}</span></li>)}</ul>
          <p className="small muted" style={{ margin: 0 }}>These results don&apos;t sign off or approve the creative. Record your decision in the Quality Check below.</p>
        </div>}
      </div>
    </details>
  );
}
